// What a run does while the database refuses to store: it waits until it can, with every other run
// that has something to store in one line, so a repair is not met by all of them at once.
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { identity } from "effect/Function";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";

const FIRST_REST_MS = 500;
const LONGEST_REST_MS = 10_000;
const OUTAGES_KEPT = 20;

/**
 * SQLite's primary codes for a database that takes no write for now, whatever the write: busy,
 * locked, read-only, disk error, disk full, cannot open. https://sqlite.org/rescode.html
 */
const OUTAGE_CODES = new Set([5, 6, 8, 10, 13, 14]);

/** Whether an error is the database taking no write, and not this write being one it never takes. */
export const isOutage = (error: unknown): boolean => {
  let at = error;
  for (let depth = 0; depth < 10; depth++) {
    if (Predicate.hasProperty(at, "errcode") && typeof at.errcode === "number") {
      return OUTAGE_CODES.has(at.errcode & 0xff);
    }
    // An SQL error keeps SQLite's own under its reason, and what wraps one under its cause.
    if (Predicate.hasProperty(at, "reason") && typeof at.reason === "object") at = at.reason;
    else if (Predicate.hasProperty(at, "cause")) at = at.cause;
    else return false;
  }
  return false;
};
/** What whoever asked for a change reads when it could not be stored. */
export const UNSAVED = "Yunoo could not save this, so nothing changed. Try again in a moment.";
export const isOutageCause = <E>(cause: Cause.Cause<E>) =>
  !Cause.hasInterruptsOnly(cause) && isOutage(Cause.squash(cause));

/** A stretch during which nothing could be stored, in epoch milliseconds. */
export interface Outage {
  readonly id: number;
  readonly from: number;
  readonly until: number;
}

/** A deadline with the time of `outage` given back, for what was opened at `openedAt`. */
export const deadlinePast = (outage: Outage, deadline: string, openedAt: string) => {
  const at = Date.parse(deadline);
  const lost = outage.until - Math.max(outage.from, Date.parse(openedAt));
  return at < outage.from || lost <= 0
    ? deadline
    : DateTime.formatIso(DateTime.makeUnsafe(at + lost));
};

const now = Effect.map(DateTime.now, DateTime.toEpochMillis);

/** Whether the database takes writes, as those who write see it. Logged once as it stops and once as it is back. */
export const makeStorageHealth = () => {
  let takenAt: number | undefined;
  let since: number | undefined;
  let ids = 0;
  let outages: ReadonlyArray<Outage> = [];
  return {
    /** Since when nothing can be stored, in epoch milliseconds; undefined while it can. */
    since: () => since,
    /** The last outage, for who has only to hear of later ones. */
    last: () => ids,
    after: (id: number) => outages.filter((outage) => outage.id > id),
    refused: Effect.gen(function* () {
      if (since !== undefined) return;
      const at = yield* now;
      since = Math.min(takenAt ?? at, at);
      yield* Effect.logWarning(
        "The database takes no writes: runs keep what they did, and store it once it does",
      );
    }),
    taken: Effect.gen(function* () {
      const at = yield* now;
      takenAt = at;
      if (since === undefined) return;
      const outage = { id: ++ids, from: since, until: at };
      since = undefined;
      outages = [...outages, outage].slice(-OUTAGES_KEPT);
      yield* Effect.logInfo("The database takes writes again: runs go on", {
        after: Duration.format(Duration.millis(outage.until - outage.from)),
      });
    }),
  };
};

/** One for the process, as is its database: what one part finds out spares the others. */
export const StorageHealth = Context.Reference("yunoo/workflows/StorageHealth", {
  defaultValue: makeStorageHealth,
});

/**
 * Gives the open deadlines `moved` knows of back the time nothing could be stored. When it last did
 * is stored with them, for the next server: from then until its own first time here, no answer
 * could count, whether the database took no write or no server ran.
 */
export const makeTimeBack = <E>(
  sql: SqlClient.SqlClient,
  health: ReturnType<typeof makeStorageHealth>,
  deadlines: "approvals" | "waits",
  moved: (outage: Outage) => Effect.Effect<void, E>,
) => {
  const mark = `time back:${deadlines}`;
  let seen = health.last();
  let isFirst = true;
  return Effect.gen(function* () {
    const at = yield* now;
    const last = health.last();
    let lost = health.after(seen);
    if (isFirst) {
      const [kept] = yield* sql<{ readonly at: number | bigint }>`
        SELECT count AS "at" FROM workflow_marks WHERE run_id = '' AND name = ${mark}
      `;
      if (kept !== undefined) lost = [{ id: last, from: Number(kept.at), until: at }];
    }
    for (const outage of lost) yield* moved(outage);
    yield* sql`
      INSERT INTO workflow_marks (run_id, name, count) VALUES ('', ${mark}, ${at})
      ON CONFLICT (run_id, name) DO UPDATE SET count = excluded.count
    `;
    return last;
  }).pipe(
    sql.withTransaction,
    Effect.map((last) => {
      seen = last;
      isFirst = false;
    }),
  );
};

export type Through = <A, E, R>(save: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** What `stored` does with a write: nothing outside of a run, whose caller hears of it at once. */
export const StorageWait = Context.Reference<Through>("yunoo/workflows/StorageWait", {
  defaultValue: () => identity,
});

/**
 * A write that waits out an outage in a run, and fails at once for whoever is there to be told. It
 * is made again from the start, so it stores all or nothing. Never inside a transaction: the
 * transaction is what goes through this.
 */
export const stored: Through = (save) => Effect.flatMap(StorageWait, (through) => through(save));

/** One line for all who wait. `stopping` ends their waits: a step cannot be interrupted. */
export class StorageWaits extends Context.Service<
  StorageWaits,
  { readonly through: Through; readonly stopping: Effect.Effect<void> }
>()("yunoo/workflows/storageWait/StorageWaits") {}

export const layerStorageWaits = Layer.effect(
  StorageWaits,
  Effect.gen(function* () {
    const health = yield* StorageHealth;
    const stopping = Latch.makeUnsafe();
    const turn = Semaphore.makeUnsafe(1);
    let rest = 0;
    const isRefused = <A, E>(exit: Exit.Exit<A, E>) =>
      Exit.isFailure(exit) && isOutageCause(exit.cause);
    const through: Through = <A, E, R>(save: Effect.Effect<A, E, R>) => {
      const attempt = Effect.exit(Effect.provideService(save, StorageWait, identity));
      // The turn is given up after each try: a write that stays refused holds up no other.
      const again: Effect.Effect<Exit.Exit<A, E>, never, R> = turn
        .withPermit(
          Effect.gen(function* () {
            if (rest > 0) yield* Effect.sleep(Duration.millis(rest));
            const exit = yield* attempt;
            const refused = isRefused(exit);
            rest = refused ? Math.min(Math.max(rest * 1.5, FIRST_REST_MS), LONGEST_REST_MS) : 0;
            if (!refused) yield* health.taken;
            return { exit, refused };
          }),
        )
        .pipe(Effect.flatMap(({ exit, refused }) => (refused ? again : Effect.succeed(exit))));
      return Effect.flatMap(attempt, (exit) =>
        isRefused(exit)
          ? health.refused.pipe(
              Effect.andThen(Effect.raceFirst(again, Effect.as(stopping.await, exit))),
              Effect.flatten,
            )
          : exit,
      );
    };
    return StorageWaits.of({ through, stopping: Effect.asVoid(stopping.open) });
  }),
);
