// The secrets this server holds, to withhold them wherever a run is shown. One it does not hold,
// such as a key someone pasted in an issue, cannot be told from other text.
import {
  type AutomationEventAbout,
  AutomationGraph,
  type AutomationStepValues,
  type AutomationTryItem,
  WITHHELD,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import { secretPieces } from "@yunoo/shared/heldSecrets";
import { secretMask } from "@yunoo/shared/secretMask";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as LogMask from "../observability/LogMask.ts";
import { storedSecrets } from "./heldAtStart.ts";

export interface Mask {
  readonly text: (text: string) => string;
  /** Every text in it, and the names of its fields. */
  readonly json: <Value extends Schema.Json>(value: Value) => Value;
  /**
   * The last place, `at` or before, that cuts a text through no secret. For a text cut before it
   * is masked: a part of a secret is no longer known as one.
   */
  readonly cut: (text: string, at: number) => number;
}

/** @public */
export const maskOf = ({ text, cut }: Pick<Mask, "text" | "cut">): Mask => {
  const masked = (value: Schema.Json): Schema.Json => {
    if (typeof value === "string") return text(value);
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return value.map(masked);
    return Object.fromEntries(
      Object.entries(value).map(([name, each]) => [text(name), masked(each)]),
    );
  };
  return { text, cut, json: (value) => masked(value) as typeof value };
};

const NO_MASK = maskOf({
  text: (text) => text,
  cut: (text, at) => Math.min(text.length, at),
});

/** `failure` with the texts it holds masked. */
export const maskedFailure = (mask: Mask, failure: WorkflowStepFailure): WorkflowStepFailure => ({
  ...failure,
  ...(failure.account === undefined ? {} : { account: mask.text(failure.account) }),
  ...(failure.name === undefined ? {} : { name: mask.text(failure.name) }),
  ...(failure.writes === undefined ? {} : { writes: mask.text(failure.writes) }),
  ...(failure.said === undefined ? {} : { said: mask.text(failure.said) }),
  ...(failure.misfit === undefined
    ? {}
    : {
        misfit: {
          missing: failure.misfit.missing.map(mask.text),
          wrong: failure.misfit.wrong.map(mask.text),
          takes: failure.misfit.takes.map(mask.text),
        },
      }),
});

/** What a step writes, to be read: the address and the settings too. */
export const maskedValues = (mask: Mask, values: AutomationStepValues): AutomationStepValues =>
  mask.json(values);

export const maskedItem = (mask: Mask, item: AutomationTryItem): AutomationTryItem =>
  mask.json(item);

const maskedSource =
  (mask: Mask) =>
  ({ name, scope }: NonNullable<AutomationEventAbout["sources"]>[number]) => ({
    name: mask.text(name),
    ...(scope === undefined ? {} : { scope: mask.text(scope) }),
  });

export const maskedAbout = <About extends AutomationEventAbout>(mask: Mask, about: About) => ({
  ...about,
  ...(about.name === undefined ? {} : { name: mask.text(about.name) }),
  ...(about.scope === undefined ? {} : { scope: mask.text(about.scope) }),
  ...(about.sources === undefined ? {} : { sources: about.sources.map(maskedSource(mask)) }),
  ...(about.others === undefined ? {} : { others: about.others.map(maskedSource(mask)) }),
  ...(about.item === undefined ? {} : { item: maskedItem(mask, about.item) }),
  ...(about.busiest === undefined
    ? {}
    : { busiest: about.busiest.map((each) => ({ ...each, name: mask.text(each.name) })) }),
});

/** What a graph is held together by: names the app looks up, never text a person reads. */
const GRAPH_NAMES: ReadonlySet<string> = new Set(["id", "type", "ref", "key"]);

/** `graph` with each of its texts, the `index`-th of them, as `text` gives it. */
const graphWith = (
  text: (value: string, index: number) => string,
  graph: AutomationGraph,
): AutomationGraph => {
  let index = 0;
  const masked = (value: Schema.Json): Schema.Json => {
    if (typeof value === "string") return text(value, index++);
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return value.map(masked);
    return Object.fromEntries(
      Object.entries(value).map(([name, each]) => [
        name,
        GRAPH_NAMES.has(name) ? each : masked(each),
      ]),
    );
  };
  const part = <Value extends Schema.Json>(value: Value) => masked(value) as typeof value;
  return { ...graph, trigger: part(graph.trigger), steps: part(graph.steps) };
};

const isGraph = Schema.is(AutomationGraph);

/**
 * `text` in `room` characters. Each mark stays whole: cut, one no longer says that a secret is
 * there, and what is left of it would be saved in the secret's place.
 */
const endedEarly = (text: string, room: number) => {
  if (text.length <= room) return text;
  const marks = Math.min(
    text.split(WITHHELD).length - 1,
    Math.max(1, Math.floor(room / WITHHELD.length)),
  );
  let spare = Math.max(0, room - marks * WITHHELD.length);
  return text
    .split(WITHHELD, marks + 1)
    .map((part) => {
      const kept = part.slice(0, spare);
      spare -= kept.length;
      return kept;
    })
    .join(WITHHELD);
};

/**
 * `graph` to be read, its links and names as they are. Where a secret shorter than what stands for
 * it makes a text more than its field may hold, that text ends early.
 */
export const maskedGraph = (mask: Mask, graph: AutomationGraph): AutomationGraph => {
  const texts: Array<{ readonly written: string; readonly masked: string }> = [];
  const whole = graphWith((written) => {
    const masked = mask.text(written);
    texts.push({ written, masked });
    return masked;
  }, graph);
  if (isGraph(whole)) return whole;
  // One text too long says nothing of the others: each is tried in turn, the ones after it as
  // written, and only one that does not fit ends early.
  const shown = texts.map(({ written }) => written);
  for (const [at, { written, masked }] of texts.entries()) {
    shown[at] = masked;
    if (masked.length > written.length && !isGraph(graphWith((_, index) => shown[index]!, graph))) {
      shown[at] = endedEarly(masked, written.length);
    }
  }
  return graphWith((_, index) => shown[index]!, graph);
};

export class KnownSecrets extends Context.Service<
  KnownSecrets,
  {
    /** Withholds the secrets held now. Read at each use: one can be added at any time. */
    readonly mask: Effect.Effect<Mask>;
  }
>()("yunoo/secrets/KnownSecrets") {}

/** The mask of the server, or one that withholds nothing where no secret is held. */
export const mask: Effect.Effect<Effect.Effect<Mask>> = Effect.map(
  Effect.serviceOption(KnownSecrets),
  Option.match({ onNone: () => Effect.succeed(NO_MASK), onSome: (service) => service.mask }),
);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { directory } = yield* ServerSecretStore.ServerSecretStore;
  const logs = yield* Effect.serviceOption(LogMask.LogMask);

  // Reads overlap, and one begun before a secret was stored can end last: each has its turn, and
  // what an older one found never takes the place of what a newer one did.
  let turns = 0;
  /** What the reads up to this turn found of the folder is no longer trusted. */
  let staleUpTo = 0;
  let stored:
    | { readonly at: number; readonly turn: number; readonly secrets: ReadonlyArray<string> }
    | undefined;
  /** A secret is written beside its place and renamed, so a change to any changes the folder. */
  let isFolderRead = directory === undefined;
  const readStored = Effect.fnUntraced(
    function* (turn: number) {
      if (directory === undefined) return [];
      const { mtime } = yield* files.stat(directory);
      const at = Option.match(mtime, { onNone: () => -1, onSome: (date) => date.getTime() });
      if (stored !== undefined && stored.at === at && stored.turn > staleUpTo)
        return stored.secrets;
      const { secrets, isWhole } = yield* storedSecrets(directory).pipe(
        Effect.provideService(FileSystem.FileSystem, files),
        Effect.provideService(Path.Path, path),
      );
      isFolderRead = isWhole;
      // What could not be read now leaves what was known before.
      const found = {
        at,
        turn,
        secrets: isWhole ? secrets : [...secrets, ...(stored?.secrets ?? [])],
      };
      if (stored === undefined || stored.turn < turn) stored = found;
      return found.secrets;
    },
    Effect.catch((error) => {
      isFolderRead = false;
      return Effect.as(
        // Without what the error says: with no mask, it would be logged as it is.
        Effect.logWarning("The stored secrets could not be read to mask them", {
          reason: error.reason._tag,
        }),
        stored?.secrets ?? [],
      );
    }),
  );
  let addressed: ReadonlyArray<string> | undefined;
  const hooks = sql<{ readonly token: string | null; readonly key: string | null }>`
    SELECT token, signing_key AS "key" FROM automation_hooks
    UNION ALL SELECT token, NULL FROM workflow_hooks
    UNION ALL SELECT webhook_token, webhook_secret FROM automation_tasks
    UNION ALL SELECT webhook_token, webhook_secret FROM scheduled_tasks
  `.pipe(
    Effect.map((rows) => {
      addressed = rows.flatMap((row) => [row.token, row.key]).filter((each) => each !== null);
      return addressed;
    }),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning("The addresses that start runs could not be read to mask them", {
          reason: error.reason._tag,
        }),
        addressed ?? [],
      ),
    ),
  );

  let last: { readonly key: string; readonly turn: number; readonly mask: Mask } | undefined;
  const mask = Effect.gen(function* () {
    const turn = ++turns;
    const pieces = secretPieces([...(yield* hooks), ...(yield* readStored(turn))]);
    if (last !== undefined && last.turn > turn) return last.mask;
    const key = pieces.join("\n");
    if (last?.key === key) last = { ...last, turn };
    else {
      last = { key, turn, mask: maskOf(secretMask(pieces)) };
    }
    if (Option.isSome(logs)) {
      logs.value.set(last.mask.text, isFolderRead && addressed !== undefined);
    }
    return last.mask;
  }).pipe(Effect.withSpan("KnownSecrets.mask"));
  if (Option.isSome(logs)) {
    // The folder changes twice in one tick of its clock when two secrets are stored at once.
    const again = Effect.suspend(() => {
      staleUpTo = turns;
      return Effect.asVoid(mask);
    });
    yield* logs.value.follow(again);
  }
  return KnownSecrets.of({ mask });
});

export const layer = Layer.effect(KnownSecrets, make);
