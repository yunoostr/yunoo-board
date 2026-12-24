// The secrets this server holds, to withhold them wherever a run is shown. One it does not hold,
// such as a key someone pasted in an issue, cannot be told from other text.
import type {
  AutomationEventAbout,
  AutomationTryItem,
  WorkflowStepFailure,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { secretMask } from "../automations/secretMask.ts";
import { isCredentialName } from "../scheduledTasks/webhookTemplate.ts";

export interface Mask {
  readonly text: (text: string) => string;
  /** Every text in it, and the names of its fields. */
  readonly json: (value: Schema.Json) => Schema.Json;
}

const maskOf = (text: (text: string) => string): Mask => {
  const json = (value: Schema.Json): Schema.Json => {
    if (typeof value === "string") return text(value);
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return value.map(json);
    return Object.fromEntries(
      Object.entries(value).map(([name, each]) => [text(name), json(each)]),
    );
  };
  return { text, json };
};

const NO_MASK = maskOf((text) => text);

/** `failure` with the texts it holds masked. */
export const maskedFailure = (mask: Mask, failure: WorkflowStepFailure): WorkflowStepFailure => ({
  ...failure,
  ...(failure.account === undefined ? {} : { account: mask.text(failure.account) }),
  ...(failure.name === undefined ? {} : { name: mask.text(failure.name) }),
  ...(failure.writes === undefined ? {} : { writes: mask.text(failure.writes) }),
});

export const maskedItem = (mask: Mask, item: AutomationTryItem): AutomationTryItem => ({
  ...item,
  title: mask.text(item.title),
});

export const maskedAbout = <About extends AutomationEventAbout>(mask: Mask, about: About) => ({
  ...about,
  ...(about.name === undefined ? {} : { name: mask.text(about.name) }),
  ...(about.item === undefined ? {} : { item: maskedItem(mask, about.item) }),
});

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

/** The secrets in a stored credential: the fields that name one, not its account or address. */
const credentialsOf = (value: Schema.Json, named: boolean): ReadonlyArray<string> => {
  if (typeof value === "string") return named ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((each) => credentialsOf(each, named));
  if (!Predicate.isObject(value)) return [];
  return Object.entries(value).flatMap(([name, each]) =>
    credentialsOf(each as Schema.Json, isCredentialName(name)),
  );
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

  let stored: { readonly at: number; readonly secrets: ReadonlyArray<string> } | undefined;
  /** A secret is written beside its place and renamed, so a change to any changes the folder. */
  const readStored = Effect.gen(function* () {
    if (directory === undefined) return [];
    const { mtime } = yield* files.stat(directory);
    const at = Option.match(mtime, { onNone: () => -1, onSome: (date) => date.getTime() });
    if (stored !== undefined && stored.at === at) return stored.secrets;
    const names = (yield* files.readDirectory(directory)).filter((name) => name.endsWith(".bin"));
    const secrets = yield* Effect.forEach(names, (name) =>
      files.readFile(path.join(directory, name)).pipe(
        Effect.map((bytes) => {
          const text = textOf(bytes);
          if (text === null) return [];
          const json = decodeJson(text);
          return Option.isSome(json) && Predicate.isObject(json.value)
            ? credentialsOf(json.value, false)
            : [text];
        }),
        // Removed since it was listed.
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
      ),
    );
    stored = { at, secrets: secrets.flat() };
    return stored.secrets;
  }).pipe(
    Effect.catch((cause) =>
      Effect.as(
        Effect.logWarning("The stored secrets could not be read to mask them", cause),
        stored?.secrets ?? [],
      ),
    ),
  );
  const hooks = sql<{ readonly token: string; readonly key: string | null }>`
    SELECT token, signing_key AS "key" FROM automation_hooks
  `.pipe(
    Effect.map((rows) =>
      rows.flatMap((row) => (row.key === null ? [row.token] : [row.token, row.key])),
    ),
    Effect.catch((cause) =>
      Effect.as(
        Effect.logWarning("The addresses of automations could not be read to mask them", cause),
        [] as ReadonlyArray<string>,
      ),
    ),
  );

  let last: { readonly key: string; readonly mask: Mask } | undefined;
  return KnownSecrets.of({
    mask: Effect.gen(function* () {
      const pieces = [
        ...new Set([...(yield* hooks), ...(yield* readStored)].flatMap(piecesOf)),
        // The longest first, so one that holds another is withheld whole.
      ].toSorted((a, b) => b.length - a.length || (a < b ? -1 : 1));
      const key = pieces.join("\n");
      if (last?.key !== key) last = { key, mask: maskOf(secretMask(pieces)) };
      return last.mask;
    }).pipe(Effect.withSpan("KnownSecrets.mask")),
  });
});

export const layer = Layer.effect(KnownSecrets, make);
