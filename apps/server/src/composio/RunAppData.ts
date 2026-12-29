// What a bot may read of workflow runs. An agent step may use the owner's apps, so what a run
// received or wrote can hold data of an account that the bot who looks at the run has no access to.
import { type BotId, ThreadId } from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as BotMail from "../bots/BotMail.ts";
import { threadChain } from "../bots/threadChain.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BotAppAccess from "./BotAppAccess.ts";

/** Said in place of the data, without naming the app or the account. */
export const WITHHELD_APP =
  "Withheld: it comes from an app account that you, or a bot that asked you to act, have no access to.";
export const WITHHELD_UNSURE =
  "Withheld: it may come from an app account that you, or a bot that asked you to act, have no access to.";

/** Shorter than the trace of app calls is kept: a run from before it may have used any app. */
const TRACED = Duration.days(31);
/** More threads than what feeds one step; past it, where its data comes from counts as unknown. */
const MAX_THREADS = 64;

export class RunAppDataError extends Schema.TaggedError<RunAppDataError>()("RunAppDataError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "What this bot may read of the runs could not be checked. Try again.";
  }
}

export interface RunReader {
  /** Which of these runs it may not read, each with the reason to give in its place. */
  readonly withheld: (
    runIds: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyMap<string, string>, RunAppDataError>;
  /**
   * Why it may not read what workflows keep, or null. Nothing records where a kept value comes
   * from, so none is read once bots have used an app here.
   */
  readonly storeWithheld: Effect.Effect<string | null, RunAppDataError>;
}

export class RunAppData extends Context.Service<
  RunAppData,
  {
    /**
     * What the bots behind a thread may read: its own, and those that asked it to act. Undefined
     * when there is none, for a person's own work reads everything. Null is a caller that may be a
     * bot and cannot be told.
     */
    readonly readerFor: (
      threadId: ThreadId | null,
    ) => Effect.Effect<RunReader | undefined, RunAppDataError>;
  }
>()("yunoo/composio/RunAppData") {}

interface ThreadRow {
  readonly id: string;
  readonly deleted: number;
  readonly parent: string | null;
  readonly opener: string | null;
  readonly runId: string | null;
}

/** The runs invoked by one another, which share what they read: judged as one. */
interface Family {
  readonly runs: Set<string>;
  readonly seen: Set<string>;
  next: Array<string>;
  /** When its last run ended; what an app gave after that is not in it. */
  end: string;
  why: string | undefined;
}

const grouped = <Row>(rows: ReadonlyArray<Row>, key: (row: Row) => string | null) => {
  const groups = new Map<string, Array<Row>>();
  for (const row of rows) {
    const name = key(row);
    if (name === null) continue;
    const group = groups.get(name);
    if (group === undefined) groups.set(name, [row]);
    else group.push(row);
  }
  return groups;
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const access = yield* BotAppAccess.BotAppAccess;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const mail = yield* BotMail.BotMail;
  const failed = <E>(cause: E) => new RunAppDataError({ cause });

  const appsUsed = sql`SELECT 1 FROM app_calls WHERE result <> 'refused' LIMIT 1`.pipe(
    Effect.map((rows) => rows.length > 0),
  );

  /** The whole family of each run, by run: what invoked it, and all that was invoked with it. */
  const familiesOf = Effect.fnUntraced(function* (runIds: ReadonlyArray<string>) {
    const rows = yield* sql<{
      readonly root: string;
      readonly runId: string;
      readonly startedAt: string;
      readonly endedAt: string | null;
      /** An outside service sent what it was started with. */
      readonly called: number;
      readonly orphan: number;
    }>`
      WITH RECURSIVE up (run_id) AS (
        SELECT run_id FROM workflow_runs WHERE run_id IN ${sql.in(runIds)}
        UNION
        SELECT run.parent_run_id FROM up JOIN workflow_runs AS run ON run.run_id = up.run_id
        WHERE run.parent_run_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM workflow_runs WHERE run_id = run.parent_run_id)
      ),
      family (root, run_id) AS (
        SELECT run.run_id, run.run_id FROM up JOIN workflow_runs AS run ON run.run_id = up.run_id
        WHERE run.parent_run_id IS NULL
          OR NOT EXISTS (SELECT 1 FROM workflow_runs WHERE run_id = run.parent_run_id)
        UNION
        SELECT family.root, child.run_id
        FROM family JOIN workflow_runs AS child ON child.parent_run_id = family.run_id
      )
      SELECT family.root AS "root", run.run_id AS "runId", run.started_at AS "startedAt",
        run.ended_at AS "endedAt",
        run.idempotency_key GLOB 'hook:*'
          OR (json_valid(run.input_json) AND (
            json_type(run.input_json, '$.headers') IS NOT NULL
            OR json_type(run.input_json, '$.trigger.headers') IS NOT NULL
            OR json_type(run.input_json, '$.trigger.prompt') IS NOT NULL
          )) IS TRUE AS "called",
        family.root = run.run_id AND run.parent_run_id IS NOT NULL AS "orphan"
      FROM family JOIN workflow_runs AS run ON run.run_id = family.run_id
    `;
    return grouped(rows, ({ root }) => root);
  });

  const withheld = Effect.fn("RunAppData.withheld")(function* (
    runIds: ReadonlyArray<string>,
    readable: ReadonlySet<string>,
  ) {
    const reasons = new Map<string, string>();
    if (runIds.length === 0) return reasons;
    const now = yield* Clock.currentTimeMillis;
    const traced = DateTime.formatIso(DateTime.makeUnsafe(now - Duration.toMillis(TRACED)));
    const used = yield* appsUsed;
    const families: Array<Family> = [];
    for (const rows of (yield* familiesOf(runIds)).values()) {
      const family: Family = {
        runs: new Set(rows.map(({ runId }) => runId)),
        seen: new Set(),
        next: [],
        end: rows.some(({ endedAt }) => endedAt === null)
          ? DateTime.formatIso(DateTime.makeUnsafe(now))
          : rows.reduce((last, { endedAt }) => (last > endedAt! ? last : endedAt!), ""),
        why: undefined,
      };
      if (
        used &&
        rows.some((row) => row.called === 1 || row.orphan === 1 || row.startedAt < traced)
      ) {
        family.why = WITHHELD_UNSURE;
      }
      families.push(family);
    }
    const familyOf = new Map(
      families.flatMap((family) => [...family.runs].map((runId) => [runId, family] as const)),
    );

    const steps = yield* sql<{
      readonly runId: string;
      readonly threadId: string | null;
      readonly away: number;
    }>`
        SELECT run_id AS "runId", thread_id AS "threadId", environment_id IS NOT NULL AS "away"
        FROM workflow_steps
        WHERE run_id IN ${sql.in([...familyOf.keys()])}
          AND (thread_id IS NOT NULL OR environment_id IS NOT NULL)
      `;
    for (const { runId, threadId, away } of steps) {
      const family = familyOf.get(runId)!;
      // The trace of what an agent did on another machine is there.
      if (away === 1) family.why ??= WITHHELD_UNSURE;
      else if (threadId !== null) family.next.push(threadId);
    }

    /** The first call each thread made to an account this caller may not use. */
    const calls = new Map(
      (yield* sql<{ readonly threadId: string; readonly at: string }>`
          SELECT thread_id AS "threadId", MIN(started_at) AS at FROM app_calls
          WHERE result <> 'refused'
            ${readable.size === 0 ? sql`` : sql`AND account_id NOT IN ${sql.in([...readable])}`}
          GROUP BY thread_id
        `).map(({ threadId, at }) => [threadId, at] as const),
    );
    const first = [...calls.values()].reduce((a, b) => (a < b ? a : b), "9999");
    const judged = families.filter((family) => family.why === undefined && first <= family.end);
    if (judged.length > 0) {
      const rows = yield* sql<ThreadRow>`
          SELECT thread_id AS "id", deleted_at IS NOT NULL AS "deleted",
            json_extract(payload_json, '$.lineage.parentThreadId') AS "parent",
            json_extract(payload_json, '$.spawnedBy.threadId') AS "opener",
            json_extract(payload_json, '$.workflowRun.runId') AS "runId"
          FROM orchestration_v2_projection_threads
          WHERE json_valid(payload_json)
        `;
      const byId = new Map(rows.map((row) => [row.id, row]));
      const children = grouped(rows, ({ parent }) => parent);
      const opened = grouped(rows, ({ opener }) => opener);
      // Also the threads of a step's earlier tries, which the step no longer names.
      const ofRun = grouped(rows, ({ runId }) => runId);
      for (const family of judged) {
        for (const runId of family.runs) {
          family.next.push(...(ofRun.get(runId) ?? []).map(({ id }) => id));
        }
      }
      // Outwards from the steps, to every thread that may have told one something.
      let going = judged;
      while (going.length > 0) {
        for (const family of going) {
          family.next = [...new Set(family.next)].filter((id) => !family.seen.has(id));
          for (const id of family.next) family.seen.add(id);
          if (family.next.some((id) => (calls.get(id) ?? "9999") <= family.end)) {
            family.why = WITHHELD_APP;
          } else if (
            family.seen.size > MAX_THREADS ||
            // The messages of a deleted thread are gone, and with them who wrote there.
            family.next.some((id) => byId.get(id)?.deleted !== 0)
          ) {
            family.why = WITHHELD_UNSURE;
          }
        }
        going = going.filter((family) => family.why === undefined && family.next.length > 0);
        const senders = yield* sendersTo(going.flatMap((family) => family.next));
        for (const family of going) {
          family.next = family.next.flatMap((id) => [
            ...[byId.get(id)?.parent, byId.get(id)?.opener].filter((each) => each != null),
            ...[...(children.get(id) ?? []), ...(opened.get(id) ?? [])].map((each) => each.id),
            ...(senders.get(id) ?? []).map(({ from }) => from),
          ]);
        }
      }
    }
    for (const runId of runIds) {
      const family = familyOf.get(runId);
      // A run that is gone meanwhile cannot be judged.
      const why = family === undefined ? WITHHELD_UNSURE : family.why;
      if (why !== undefined) reasons.set(runId, why);
    }
    return reasons as ReadonlyMap<string, string>;
  });

  /** The threads that wrote to each of these, by mail or by message. */
  const sendersTo = Effect.fnUntraced(function* (threadIds: ReadonlyArray<string>) {
    if (threadIds.length === 0) return new Map<string, Array<{ readonly from: string }>>();
    const to = sql.in([...new Set(threadIds)]);
    const rows = yield* sql<{ readonly to: string; readonly from: string }>`
      SELECT to_thread_id AS "to", from_thread_id AS "from" FROM bot_messages
      WHERE to_thread_id IN ${to}
      UNION
      SELECT thread_id, COALESCE(
        json_extract(payload_json, '$.senderThreadId'),
        json_extract(payload_json, '$.linkedSender.threadId')
      ) AS sender
      FROM orchestration_v2_projection_messages
      WHERE thread_id IN ${to} AND role = 'user' AND json_valid(payload_json)
        AND sender IS NOT NULL
    `;
    return grouped(rows, (row) => row.to);
  });

  const readerOf = (readable: ReadonlySet<string>): RunReader => ({
    withheld: (runIds) => withheld(runIds, readable).pipe(Effect.mapError(failed)),
    storeWithheld: appsUsed.pipe(
      Effect.map((used) => (used ? WITHHELD_UNSURE : null)),
      Effect.mapError(failed),
    ),
  });

  return RunAppData.of({
    readerFor: Effect.fn("RunAppData.readerFor")(function* (threadId) {
      const own = threadId === null ? null : yield* threads.getThreadShell(threadId);
      if (own === null) return readerOf(new Set());
      const { askers, lost } = yield* threadChain(own).pipe(
        Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
        Effect.provideService(BotMail.BotMail, mail),
      );
      const bots = new Set<BotId>(askers);
      if (own.botId !== undefined) bots.add(own.botId);
      if (lost) return readerOf(new Set());
      if (bots.size === 0) return undefined;
      // What every one of them may use, as for a call.
      const rights = yield* Effect.forEach([...bots], (bot) => access.of(bot));
      return readerOf(
        new Set(
          [...rights[0]!.keys()].filter((account) => rights.every((each) => each.has(account))),
        ),
      );
    }, Effect.mapError(failed)),
  });
});

export const layer = Layer.effect(RunAppData, make);
