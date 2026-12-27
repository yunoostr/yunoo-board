import { WITHHELD } from "@yunoo/contracts";
import { maskOfSecrets } from "@yunoo/shared/heldSecrets";
import { maskedCause } from "@yunoo/shared/maskedCause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { withoutHookAddresses } from "../scheduledTasks/webhookUrlToken.ts";
import { databaseSecrets, storedSecrets } from "../secrets/heldAtStart.ts";

/**
 * Withholds the secrets of the server in what it logs and traces. Those are written at once and
 * from below the database, so the secrets come to them each time they are read.
 */
export class LogMask extends Context.Service<
  LogMask,
  {
    readonly text: (text: string) => string;
    /** `isWhole` once every secret held is in it. */
    readonly set: (text: (text: string) => string, isWhole: boolean) => void;
    /** What reads the secrets again and gives them to `set`. Runs now too. */
    readonly follow: (read: Effect.Effect<void>) => Effect.Effect<void>;
    /** After a secret is stored: nothing logs it before the next read. */
    readonly refresh: Effect.Effect<void>;
    /** What SQLite said of a failure. It can quote anything: withheld while a secret is unread. */
    readonly databaseSaid: (said: string, code?: number) => void;
    /** Adds the secrets of a database just opened, before anything else is asked of it. */
    readonly readDatabase: (sql: SqlClient.SqlClient) => Effect.Effect<void>;
    /** Says that a database which does not open could not be asked for its secrets. */
    readonly databaseUnopened: Effect.Effect<void>;
    /** Says in the logs what of the secrets could not be read before they began. */
    readonly warn: Effect.Effect<void>;
  }
>()("yunoo/observability/LogMask") {}

/** A start waits no longer for secrets that are slow to read. */
const READ_WITHIN = "1 second";
/** Sentences of SQLite kept to be withheld: a failure met again and again says the same. */
const SENTENCES_KEPT = 100;

/** What tells a person where to look, and quotes nothing. https://sqlite.org/rescode.html */
const CODE_NAMES = new Map([
  [5, "SQLITE_BUSY"],
  [6, "SQLITE_LOCKED"],
  [8, "SQLITE_READONLY"],
  [10, "SQLITE_IOERR"],
  [11, "SQLITE_CORRUPT"],
  [13, "SQLITE_FULL"],
  [14, "SQLITE_CANTOPEN"],
  [26, "SQLITE_NOTADB"],
]);

const make = Effect.fn("LogMask.make")(function* (
  stored: Effect.Effect<{ readonly secrets: ReadonlyArray<string>; readonly isWhole: boolean }>,
) {
  let current = (text: string) => text;
  let isWhole = false;
  let inFolder: ReadonlyArray<string> = [];
  let isFolderRead = false;
  let inDatabase: ReadonlyArray<string> = [];
  let atStart = maskOfSecrets([]);
  let isDatabaseAsked = false;
  let isDatabaseRead = false;
  /** Once `set` is called, it says what is known. */
  let isAtStart = true;
  /** The longest first: one can hold another. */
  let said: ReadonlyArray<string> = [];
  let saidInPieces: ReturnType<typeof maskOfSecrets> | undefined;
  let lastCode: number | undefined;
  const known = () => {
    atStart = maskOfSecrets([...inFolder, ...inDatabase]);
    saidInPieces = undefined;
  };
  /** Also what is left of a sentence once its known secrets were withheld, or its lines escaped. */
  const withoutSaid = (text: string) => {
    if (said.length === 0 || (isAtStart && isFolderRead && isDatabaseRead)) return text;
    saidInPieces ??= maskOfSecrets(
      said.flatMap((sentence) => [sentence, ...atStart.text(current(sentence)).split(WITHHELD)]),
    );
    return saidInPieces.text(
      said.reduce((rest, sentence) => rest.replaceAll(sentence, () => WITHHELD), text),
    );
  };
  const readFolder = Effect.map(stored, (read) => {
    // What could not be read now leaves what was known before.
    inFolder = read.isWhole ? read.secrets : [...new Set([...read.secrets, ...inFolder])];
    isFolderRead = read.isWhole;
    known();
  });
  const databaseUnread = (reason: string) => {
    const sqlite =
      lastCode === undefined ? undefined : (CODE_NAMES.get(lastCode & 0xff) ?? lastCode);
    return Effect.logWarning(
      "The addresses that start runs could not be read yet to mask them. Until they are, what the database says of a failure is withheld.",
      { reason, ...(sqlite === undefined ? {} : { sqlite }) },
    );
  };
  yield* readFolder;
  let read: Effect.Effect<void> = readFolder;
  return LogMask.of({
    text: (text) =>
      withoutHookAddresses(
        isWhole
          ? current(text)
          : // The sentences first: with a secret in it withheld, one would no longer be found.
            atStart.text(current(withoutSaid(text))),
      ),
    set: (text, isAll) => {
      current = text;
      isAtStart = false;
      isWhole ||= isAll;
      saidInPieces = undefined;
      if (isWhole) said = [];
    },
    follow: Effect.fn("LogMask.follow")(function* (next) {
      read = next;
      yield* next;
    }),
    refresh: Effect.suspend(() => read),
    databaseSaid: (sentence, code) => {
      lastCode = code;
      if (isWhole || sentence === "" || said.length >= SENTENCES_KEPT) return;
      if (said.includes(sentence)) return;
      said = [...said, sentence].toSorted((a, b) => b.length - a.length);
      saidInPieces = undefined;
    },
    databaseUnopened: Effect.suspend(() =>
      isDatabaseAsked ? Effect.void : databaseUnread("NotOpened"),
    ),
    readDatabase: Effect.fn("LogMask.readDatabase")((sql) => {
      isDatabaseAsked = true;
      isDatabaseRead = false;
      lastCode = undefined;
      return databaseSecrets(sql).pipe(
        Effect.timeout(READ_WITHIN),
        Effect.matchEffect({
          onFailure: (error) =>
            databaseUnread(error._tag === "SqlError" ? error.reason._tag : error._tag),
          onSuccess: (secrets) =>
            Effect.sync(() => {
              inDatabase = secrets;
              isDatabaseRead = true;
              known();
            }),
        }),
      );
    }),
    warn: Effect.suspend(() =>
      isFolderRead
        ? Effect.void
        : Effect.logWarning(
            "Some of the stored secrets could not be read to mask them. One of them can show in the logs until they are.",
          ),
    ),
  });
});

/** Knows no secret until it is given some. */
export const layer = Layer.effect(LogMask, make(Effect.succeed({ secrets: [], isWhole: true })));

/** Knows the stored secrets from the start. */
export const makeServer = Effect.gen(function* () {
  const { secretsDir } = yield* ServerConfig.ServerConfig;
  const context = yield* Effect.context<Effect.Services<ReturnType<typeof storedSecrets>>>();
  return yield* make(
    storedSecrets(secretsDir).pipe(
      Effect.timeout(READ_WITHIN),
      Effect.orElseSucceed(() => ({ secrets: [], isWhole: false })),
      Effect.provideContext(context),
    ),
  );
});

/** Withholds them from what ends `effect`. */
export const withheldFrom =
  (text: (text: string) => string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.uninterruptibleMask((restore) =>
      restore(effect).pipe(
        Effect.catchCause((cause) => Effect.failCause(maskedCause(text, cause))),
      ),
    );

/** `refresh` of the server, or nothing where no log is masked. */
export const refresh: Effect.Effect<Effect.Effect<void>> = Effect.map(
  Effect.serviceOption(LogMask),
  Option.match({ onNone: () => Effect.void, onSome: (mask) => mask.refresh }),
);
