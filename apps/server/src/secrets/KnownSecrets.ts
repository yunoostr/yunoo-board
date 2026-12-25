// The secrets this server holds, to withhold them wherever a run is shown. One it does not hold,
// such as a key someone pasted in an issue, cannot be told from other text.
import {
  type AutomationEventAbout,
  AutomationGraph,
  type AutomationStepValues,
  type AutomationTryItem,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { secretMask } from "../automations/secretMask.ts";
import * as LogMask from "../observability/LogMask.ts";
import { isCredentialName } from "../scheduledTasks/webhookTemplate.ts";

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
});

/** What a step writes, to be read: the address and the settings too. */
export const maskedValues = (mask: Mask, values: AutomationStepValues): AutomationStepValues =>
  mask.json(values);

export const maskedItem = (mask: Mask, item: AutomationTryItem): AutomationTryItem =>
  mask.json(item);

export const maskedAbout = <About extends AutomationEventAbout>(mask: Mask, about: About) => ({
  ...about,
  ...(about.name === undefined ? {} : { name: mask.text(about.name) }),
  ...(about.item === undefined ? {} : { item: maskedItem(mask, about.item) }),
  ...(about.busiest === undefined
    ? {}
    : { busiest: about.busiest.map((each) => ({ ...each, name: mask.text(each.name) })) }),
});

/** What a graph is held together by: names the app looks up, never text a person reads. */
const GRAPH_NAMES: ReadonlySet<string> = new Set(["id", "type", "ref", "key"]);

const graphWith = (text: (value: string) => string, graph: AutomationGraph): AutomationGraph => {
  const masked = (value: Schema.Json): Schema.Json => {
    if (typeof value === "string") return text(value);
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
 * `graph` to be read, its links and names as they are. Where a secret shorter than what stands for
 * it makes a text more than its field may hold, that text ends early.
 */
export const maskedGraph = (mask: Mask, graph: AutomationGraph): AutomationGraph => {
  const whole = graphWith(mask.text, graph);
  return isGraph(whole)
    ? whole
    : graphWith((value) => mask.text(value).slice(0, value.length), graph);
};

/** Shorter, a value is as likely a word of the text as the secret. */
const SHORTEST = 8;
/** A long secret, such as a private key, is looked for by pieces: a part of it is one too. */
const PIECE = 64;

const piecesOf = (secret: string): ReadonlyArray<string> =>
  secret.split(/[\r\n\t]+/).flatMap((line) => {
    const pieces: Array<string> = [];
    for (let at = 0; at < line.length; at += PIECE) pieces.push(line.slice(at, at + PIECE));
    const last = pieces.at(-1);
    if (pieces.length > 1 && last !== undefined && last.length < SHORTEST) {
      pieces.splice(-2, 2, `${pieces.at(-2)}${last}`);
    }
    return pieces.map((piece) => piece.trim()).filter((piece) => piece.length >= SHORTEST);
  });

const textOf = (bytes: Uint8Array) => {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // Random bytes that happen to decode: a signing key, which no text holds as such.
    return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text) ? null : text;
  } catch {
    return null;
  }
};

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/** The last word of the names that say whose a credential is, or where it is used. */
const PUBLIC_WORDS: ReadonlySet<string> = new Set(
  (
    "account at audience client domain email endpoint environment expires host hostname id ids " +
    "issuer kind label login mode name org organization project provider region resource scope " +
    "scopes site subject team tenant type uri url user username version workspace"
  ).split(" "),
);
const isPublicName = (name: string) =>
  PUBLIC_WORDS.has(
    name
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .at(-1) ?? "",
  );

/** Where a credential is exchanged, such as `tokenEndpoint`: an address with none in it. */
const isPlainEndpoint = (name: string, value: unknown) =>
  /endpoint$/i.test(name) && typeof value === "string" && /^https?:\/\/[^\s@?#]+$/i.test(value);

/** Words, a date, an email or the address of a site: what a text can hold without a secret. */
const ORDINARY = [
  /^(?:\p{Lu}?\p{Ll}{1,20}|\p{Lu}{1,20})(?:[\s_.,:/-]+(?:\p{Lu}?\p{Ll}{1,20}|\p{Lu}{1,20}))*$/u,
  /^\d{4}-\d\d-\d\d(?:T[\d:.]+Z?)?$/,
  /^[^\s@:/]+@[^\s@:/]+$/,
  /^(?:[a-z]+:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?\/?$/,
];

/** `certain`: a name says it is one. `unsure`: no name says what it is. */
type Named = "certain" | "unsure" | "public";

/** The secrets in a stored credential, however deep: not its account or its address. */
const credentialsOf = (value: Schema.Json, named: Named): ReadonlyArray<string> => {
  if (typeof value === "string") {
    if (/^\s*["[{]/.test(value)) {
      const inner = decodeJson(value);
      if (Option.isSome(inner)) return credentialsOf(inner.value, named);
    }
    const secret =
      named === "certain" ||
      (named === "unsure" && !ORDINARY.some((ordinary) => ordinary.test(value)));
    return secret ? [value] : [];
  }
  if (Array.isArray(value)) return value.flatMap((each) => credentialsOf(each, named));
  if (!Predicate.isObject(value)) return [];
  return Object.entries(value).flatMap(([name, each]) => {
    const own = isPlainEndpoint(name, each)
      ? "public"
      : isCredentialName(name)
        ? "certain"
        : isPublicName(name)
          ? "public"
          : named;
    return credentialsOf(each as Schema.Json, own);
  });
};

/** `Bearer`, `Basic` or `token`, as a header puts it before the secret. */
const SCHEME = /^(?:bearer|basic|token)\s+/i;

/** What a header or a variable holds, without the scheme: a text can hold the rest alone. */
const withoutScheme = (secret: string): ReadonlyArray<string> => {
  const scheme = SCHEME.exec(secret.trim())?.[0];
  if (scheme === undefined) return [secret];
  const rest = secret.trim().slice(scheme.length);
  if (!/^basic/i.test(scheme)) return [rest];
  // The password in it is one by itself too.
  const pair = Result.getOrElse(Base64.decodeString(rest), () => "");
  return [rest, pair.slice(pair.indexOf(":") + 1)];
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
  const readStored = Effect.fnUntraced(
    function* (turn: number) {
      if (directory === undefined) return [];
      const { mtime } = yield* files.stat(directory);
      const at = Option.match(mtime, { onNone: () => -1, onSome: (date) => date.getTime() });
      if (stored !== undefined && stored.at === at && stored.turn > staleUpTo)
        return stored.secrets;
      const names = (yield* files.readDirectory(directory)).filter((name) => name.endsWith(".bin"));
      const secrets = yield* Effect.forEach(names, (name) =>
        files.readFile(path.join(directory, name)).pipe(
          Effect.map((bytes) => {
            const text = textOf(bytes);
            if (text === null) return [];
            const json = decodeJson(text);
            const held = Option.isNone(json)
              ? [text]
              : typeof json.value === "string"
                ? credentialsOf(json.value, "certain")
                : typeof json.value === "object" && json.value !== null
                  ? credentialsOf(json.value, "unsure")
                  : [text];
            return held.flatMap(withoutScheme);
          }),
          // Removed since it was listed.
          Effect.orElseSucceed((): ReadonlyArray<string> => []),
        ),
      );
      const found = { at, turn, secrets: secrets.flat() };
      if (stored === undefined || stored.turn < turn) stored = found;
      return found.secrets;
    },
    Effect.catch((cause) =>
      Effect.as(
        Effect.logWarning("The stored secrets could not be read to mask them", cause),
        stored?.secrets ?? [],
      ),
    ),
  );
  let addressed: ReadonlyArray<string> = [];
  const hooks = sql<{ readonly token: string | null; readonly key: string | null }>`
    SELECT token, signing_key AS "key" FROM automation_hooks
    UNION ALL SELECT token, NULL FROM workflow_hooks
    UNION ALL SELECT webhook_token, webhook_secret FROM scheduled_tasks
  `.pipe(
    Effect.map((rows) => {
      addressed = rows.flatMap((row) => [row.token, row.key]).filter((each) => each !== null);
      return addressed;
    }),
    Effect.catch((cause) =>
      Effect.as(
        Effect.logWarning("The addresses that start runs could not be read to mask them", cause),
        addressed,
      ),
    ),
  );

  let last: { readonly key: string; readonly turn: number; readonly mask: Mask } | undefined;
  const mask = Effect.gen(function* () {
    const turn = ++turns;
    const pieces = [
      ...new Set([...(yield* hooks), ...(yield* readStored(turn))].flatMap(piecesOf)),
      // The longest first, so one that holds another is withheld whole.
    ].toSorted((a, b) => b.length - a.length || (a < b ? -1 : 1));
    if (last !== undefined && last.turn > turn) return last.mask;
    const key = pieces.join("\n");
    if (last?.key === key) last = { ...last, turn };
    else {
      last = { key, turn, mask: maskOf(secretMask(pieces)) };
      if (Option.isSome(logs)) logs.value.set(last.mask.text);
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
