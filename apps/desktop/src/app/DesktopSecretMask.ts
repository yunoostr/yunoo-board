// @effect-diagnostics nodeBuiltinImport:off -- A log line is masked as it is written, with no fiber to wait in.
import * as NodeFS from "node:fs";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import {
  isStoredSecret,
  maskOfSecrets,
  SECRET_COLUMNS,
  storedSecretsOf,
} from "@yunoo/shared/heldSecrets";
import { maskedCause } from "@yunoo/shared/maskedCause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";

export type OutputStream = "stdout" | "stderr";

export interface OutputText {
  readonly streamName: OutputStream;
  readonly text: string;
}

/**
 * Withholds the secrets of the server on this computer in what the app itself logs and shows. They
 * are only read, from where the server keeps them. Those of a server in WSL or on another computer
 * are out of reach.
 */
export class DesktopSecretMask extends Context.Service<
  DesktopSecretMask,
  {
    readonly text: (text: string) => string;
    /** Says that some of them could not be read, once there are logs to say it in. */
    readonly warn: Effect.Effect<void>;
    /**
     * What a server wrote, in the order it did, with the secrets it holds by now withheld, also one
     * written in several times. `trimmed` are the streams whose first texts were let go.
     */
    readonly output: (
      texts: ReadonlyArray<OutputText>,
      trimmed: ReadonlySet<OutputStream>,
    ) => Effect.Effect<ReadonlyArray<string>>;
  }
>()("@yunoo/desktop/app/DesktopSecretMask") {}

/** How long a secret stored since can go unseen by the app's own logs. */
const LOOK_AGAIN_MS = 1_000;
/** Nobody waits for a database another process keeps to itself. */
const DATABASE_BUSY_MS = 100;

const isMissing = (cause: unknown) =>
  cause instanceof Error && "code" in cause && cause.code === "ENOENT";

const sizeOf = (file: string) => NodeFS.statSync(file, { throwIfNoEntry: false })?.size ?? 0;

/** With no index beside it, a WAL cannot be read without making one. */
const isWalAlone = (file: string) => sizeOf(`${file}-wal`) > 0 && sizeOf(`${file}-shm`) === 0;

/**
 * Opened to read, a database in WAL mode gets the two files that go with it when it lacks them. As
 * one that does not change it gets none, and has all there is when no WAL is beside it.
 */
const openToRead = (file: string) => {
  const address = NodeURL.pathToFileURL(file);
  if (sizeOf(`${file}-wal`) === 0 || isWalAlone(file)) {
    address.searchParams.set("immutable", "1");
  }
  return new NodeSqlite.DatabaseSync(address, { readOnly: true, timeout: DATABASE_BUSY_MS });
};

/** Null when it could not be read. */
const databaseSecrets = (file: string): ReadonlyArray<string> | null => {
  if (sizeOf(file) === 0) return [];
  try {
    const database = openToRead(file);
    try {
      return Object.entries(SECRET_COLUMNS).flatMap(([table, columns]) => {
        const present = database.prepare("SELECT name FROM pragma_table_info(?)").all(table);
        return columns
          .filter((column) => present.some((each) => each["name"] === column))
          .flatMap((column) =>
            database.prepare(`SELECT "${column}" AS secret FROM "${table}"`).all(),
          )
          .flatMap(({ secret }) => (typeof secret === "string" ? [secret] : []));
      });
    } finally {
      database.close();
    }
  } catch {
    return null;
  }
};

/** Null when some of them could not be read. */
const folderSecrets = (
  directory: string,
  join: (...parts: ReadonlyArray<string>) => string,
): ReadonlyArray<string> | null => {
  try {
    return NodeFS.readdirSync(directory)
      .filter(isStoredSecret)
      .flatMap((name) => {
        try {
          return storedSecretsOf(NodeFS.readFileSync(join(directory, name)), name);
        } catch (cause) {
          // Removed since it was listed.
          if (isMissing(cause)) return [];
          throw cause;
        }
      });
  } catch (cause) {
    return isMissing(cause) ? [] : null;
  }
};

const make = Effect.gen(function* () {
  const { stateDir, path } = yield* DesktopEnvironment.DesktopEnvironment;
  const directory = path.join(stateDir, "secrets");
  const database = path.join(stateDir, "statev2.sqlite");

  let inFolder: ReadonlyArray<string> = [];
  let inDatabase: ReadonlyArray<string> = [];
  let mask = maskOfSecrets([]);
  let changedAt: number | undefined;
  let lookedAt = Number.NEGATIVE_INFINITY;
  const lastChange = () => {
    try {
      return NodeFS.statSync(directory, { throwIfNoEntry: false })?.mtimeMs;
    } catch {
      return undefined;
    }
  };
  /** What cannot be read now leaves what was known before. */
  const readFolder = () => {
    changedAt = lastChange();
    const secrets = folderSecrets(directory, path.join);
    inFolder = secrets ?? inFolder;
    return secrets !== null;
  };
  const read = Effect.sync(() => {
    const isFolderRead = readFolder();
    const addresses = databaseSecrets(database);
    inDatabase = addresses ?? inDatabase;
    mask = maskOfSecrets([...inFolder, ...inDatabase]);
    return isFolderRead && addresses !== null && !isWalAlone(database);
  });
  const warnUnless = (isWhole: boolean) =>
    isWhole
      ? Effect.void
      : Effect.logWarning(
          "Some of the server's secrets could not be read to mask them. One of them can show in these logs.",
          // The app's file holds only what is logged in a span.
        ).pipe(Effect.withSpan("DesktopSecretMask.warn"));
  const isWholeAtStart = yield* read;

  return DesktopSecretMask.of({
    text: (text) => {
      const now = performance.now();
      if (now - lookedAt >= LOOK_AGAIN_MS) {
        lookedAt = now;
        if (lastChange() !== changedAt) {
          readFolder();
          mask = maskOfSecrets([...inFolder, ...inDatabase]);
        }
      }
      return mask.text(text);
    },
    warn: warnUnless(isWholeAtStart),
    output: Effect.fnUntraced(function* (texts, trimmed) {
      yield* Effect.flatMap(read, warnUnless);
      const shown = {
        stdout: [] as ReadonlyArray<string>,
        stderr: [] as ReadonlyArray<string>,
      };
      for (const streamName of ["stdout", "stderr"] as const) {
        shown[streamName] = mask.parts(
          texts.flatMap((each) => (each.streamName === streamName ? [each.text] : [])),
          trimmed.has(streamName),
        );
      }
      const next = { stdout: 0, stderr: 0 };
      return texts.map(({ streamName }) => shown[streamName][next[streamName]++] ?? "");
    }),
  });
});

export const layer = Layer.effect(DesktopSecretMask, make);

/** Withholds them from what ends `app`, by `masks`: the app's own mask and logs are gone by then. */
export const withheldFrom =
  <E2, R2>(masks: Layer.Layer<DesktopSecretMask, E2, R2>) =>
  <A, E, R>(app: Effect.Effect<A, E, R>) =>
    Effect.uninterruptibleMask((restore) =>
      restore(app).pipe(
        Effect.catchCause((cause) =>
          Effect.flatMap(DesktopSecretMask, (mask) =>
            Effect.as(mask.warn, maskedCause(mask.text, cause)),
          ).pipe(
            Effect.provide(masks),
            // Without a mask the app still says why it stopped.
            Effect.catchCause(() => Effect.succeed(cause)),
            Effect.flatMap(Effect.failCause),
          ),
        ),
      ),
    );
