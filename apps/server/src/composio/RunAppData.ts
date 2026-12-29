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
import * as ServerSettings from "../serverSettings.ts";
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
/** More runs than what others give one; past it, where its data comes from counts as unknown. */
const MAX_RUNS = 200;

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
  readonly bot: string | null;
}

interface RunRow {
  readonly runId: string;
  readonly parent: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
  /** Nothing tells all that fed it, whatever its steps and its sources say. */
  readonly unsure: number;
}

/** Who looks at the runs. */
interface Viewer {
  /** The accounts it may use. */
  readonly readable: ReadonlySet<string>;
  /** Its thread, which knows already what it gave a run. */
  readonly threadId: string | null;
  /** Its bot when no other asked it to act: what this bot knows in another thread, it may read. */
  readonly bot: BotId | undefined;
}

/** The runs invoked by one another, which share what they read, and those that fed them. */
interface Family {
  readonly runs: ReadonlySet<string>;
  readonly seen: Set<string>;
  next: Array<string>;
  /** When its last run ended; what an app gave after that is not in it. */
  end: string;
  why: string | undefined;
}

/** For `json_each`: these can be more than a statement takes as values of their own. */
const idsText = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const NOBODY: Viewer = { readable: new Set(), threadId: null, bot: undefined };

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
  const settings = yield* ServerSettings.ServerSettingsService;
  const failed = <E>(cause: E) => new RunAppDataError({ cause });

  const appsUsed = sql`SELECT 1 FROM app_calls WHERE result <> 'refused' LIMIT 1`.pipe(
    Effect.map((rows) => rows.length > 0),
  );

  /** The family of each run, by run, with the other runs and the threads that gave it something. */
  const feedersOf = Effect.fnUntraced(function* (runIds: ReadonlyArray<string>, traced: string) {
    const rows = yield* sql<RunRow>`
      WITH RECURSIVE reached (run_id) AS (
        SELECT run_id FROM workflow_runs WHERE ${sql.in("run_id", runIds)}
        UNION
        SELECT parent.run_id FROM reached
          JOIN workflow_runs AS run ON run.run_id = reached.run_id
          JOIN workflow_runs AS parent ON parent.run_id = run.parent_run_id
        UNION
        SELECT child.run_id FROM reached
          JOIN workflow_runs AS child ON child.parent_run_id = reached.run_id
        UNION
        SELECT starter.run_id FROM reached
          JOIN workflow_runs AS run ON run.run_id = reached.run_id AND run.started_at >= ${traced}
          JOIN workflow_runs AS starter
            ON run.started_by GLOB 'run:*' AND starter.run_id = substr(run.started_by, 5)
        UNION
        SELECT feeder.run_id FROM reached
          JOIN workflow_run_feeds AS feed ON feed.run_id = reached.run_id
          JOIN workflow_runs AS feeder
            ON feed.source GLOB 'run:*' AND feeder.run_id = substr(feed.source, 5)
      )
      SELECT run.run_id AS "runId", run.parent_run_id AS "parent", run.started_at AS "startedAt",
        run.ended_at AS "endedAt",
        run.started_at < ${traced}
          -- An outside service sent what it was started with.
          OR run.idempotency_key GLOB 'hook:*'
          OR (json_valid(run.input_json) AND (
            json_type(run.input_json, '$.headers') IS NOT NULL
            OR json_type(run.input_json, '$.trigger.headers') IS NOT NULL
            OR json_type(run.input_json, '$.trigger.prompt') IS NOT NULL
          )) IS TRUE AS "unsure"
      FROM reached JOIN workflow_runs AS run ON run.run_id = reached.run_id
    `;
    const byId = new Map(rows.map((row) => [row.runId, row]));
    const children = grouped(rows, ({ parent }) => parent);
    const sources = grouped(
      yield* sql<{
        readonly runId: string;
        readonly source: string | null;
        /** Names a thread that is not kept here. */
        readonly lost: number;
      }>`
        WITH judged AS (SELECT value AS run_id FROM json_each(${idsText([...byId.keys()])})),
        given (run_id, source) AS (
          SELECT run_id, started_by FROM workflow_runs WHERE run_id IN judged
          UNION ALL
          SELECT run_id, source FROM workflow_run_feeds WHERE run_id IN judged
        )
        SELECT run_id AS "runId", source,
          source GLOB 'thread:*' AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_threads
            WHERE thread_id = substr(source, 8)
          ) AS "lost"
        FROM given
      `,
      ({ runId }) => runId,
    );
    const familyOf = new Map<string, { readonly family: Family; readonly unsure: boolean }>();
    for (const start of runIds) {
      if (familyOf.has(start) || !byId.has(start)) continue;
      // The run that invoked it, and all below: these read the same, and are judged once.
      const own = new Set([start]);
      for (const id of own) {
        const { parent } = byId.get(id)!;
        for (const each of [parent, ...(children.get(id) ?? []).map(({ runId }) => runId)]) {
          if (each !== null && byId.has(each)) own.add(each);
        }
      }
      const runs = new Set(own);
      const from = new Set<string>();
      let unsure = false;
      for (const id of runs) {
        const row = byId.get(id);
        // Past the limit, or fed by a run that is gone.
        if (row === undefined || runs.size > own.size + MAX_RUNS) {
          unsure = true;
          break;
        }
        if (row.unsure === 1) unsure = true;
        if (row.parent !== null) runs.add(row.parent);
        for (const { runId } of children.get(id) ?? []) runs.add(runId);
        for (const { source, lost } of sources.get(id) ?? []) {
          if (source === "own") continue;
          if (source?.startsWith("run:")) runs.add(source.slice(4));
          else if (source?.startsWith("thread:") && lost === 0) from.add(source.slice(7));
          else unsure = true;
        }
      }
      const ends = [...own].map((id) => byId.get(id)!.endedAt);
      const family: Family = {
        runs,
        seen: new Set(),
        next: [...from],
        end: ends.includes(null) ? "" : ends.reduce<string>((a, b) => (a > b! ? a : b!), ""),
        why: undefined,
      };
      for (const id of own) familyOf.set(id, { family, unsure });
    }
    return familyOf;
  });

  const withheld = Effect.fn("RunAppData.withheld")(function* (
    runIds: ReadonlyArray<string>,
    { readable, threadId: caller, bot }: Viewer,
  ) {
    const reasons = new Map<string, string>();
    if (runIds.length === 0) return reasons;
    const now = yield* Clock.currentTimeMillis;
    const traced = DateTime.formatIso(DateTime.makeUnsafe(now - Duration.toMillis(TRACED)));
    const used = yield* appsUsed;
    const found = yield* feedersOf(runIds, traced);
    const families = new Set<Family>();
    for (const { family, unsure } of found.values()) {
      if (families.has(family)) continue;
      families.add(family);
      if (family.end === "") family.end = DateTime.formatIso(DateTime.makeUnsafe(now));
      if (used && unsure) family.why = WITHHELD_UNSURE;
    }

    const steps = grouped(
      yield* sql<{
        readonly runId: string;
        readonly threadId: string | null;
        readonly away: number;
      }>`
        SELECT run_id AS "runId", thread_id AS "threadId", environment_id IS NOT NULL AS "away"
        FROM workflow_steps
        WHERE run_id IN (SELECT value FROM json_each(${idsText([
          ...new Set([...families].flatMap(({ runs }) => [...runs])),
        ])}))
          AND (thread_id IS NOT NULL OR environment_id IS NOT NULL)
      `,
      ({ runId }) => runId,
    );
    // The trace of what an agent did on another machine is there. It counts where bots have or had
    // apps here; an app used on that machine alone is not known of here.
    const isAwayUnsure = used || (yield* settings.getSettings).appsEnabled;
    /** The threads that worked for each family itself, whose own bot does not make them known. */
    const working = new Map<Family, Set<string>>();
    for (const family of families) {
      const own = [...family.runs].flatMap((runId) => steps.get(runId) ?? []);
      if (isAwayUnsure && own.some(({ away }) => away === 1)) family.why ??= WITHHELD_UNSURE;
      const ids = own.flatMap(({ threadId, away }) =>
        away === 1 || threadId === null ? [] : [threadId],
      );
      working.set(family, new Set(ids));
      family.next.push(...ids);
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
    const judged = [...families].filter(
      (family) => family.why === undefined && first <= family.end,
    );
    if (judged.length > 0) {
      const rows = yield* sql<ThreadRow>`
          SELECT thread_id AS "id", deleted_at IS NOT NULL AS "deleted",
            json_extract(payload_json, '$.lineage.parentThreadId') AS "parent",
            json_extract(payload_json, '$.spawnedBy.threadId') AS "opener",
            json_extract(payload_json, '$.workflowRun.runId') AS "runId",
            json_extract(payload_json, '$.botId') AS "bot"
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
          for (const { id } of ofRun.get(runId) ?? []) {
            family.next.push(id);
            working.get(family)!.add(id);
          }
        }
      }
      // What the caller was told in a thread of its own, it knows: who told it is not asked.
      const isKnown = (family: Family, id: string) =>
        bot !== undefined && byId.get(id)?.bot === bot && !working.get(family)!.has(id);
      // Outwards from the steps, and from who gave the run something, to every thread that may
      // have told one something.
      let going = judged;
      while (going.length > 0) {
        for (const family of going) {
          family.next = [...new Set(family.next)].filter(
            (id) => !family.seen.has(id) && (id !== caller || working.get(family)!.has(id)),
          );
          for (const id of family.next) family.seen.add(id);
          if (family.next.some((id) => (calls.get(id) ?? "9999") <= family.end)) {
            family.why = WITHHELD_APP;
          } else if (
            family.seen.size > MAX_THREADS ||
            // The messages of a deleted thread are gone, and with them who wrote there.
            family.next.some((id) => byId.get(id)?.deleted !== 0 && !isKnown(family, id))
          ) {
            family.why = WITHHELD_UNSURE;
          }
        }
        going = going.filter((family) => family.why === undefined && family.next.length > 0);
        for (const family of going) {
          family.next = family.next.filter((id) => !isKnown(family, id));
        }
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
      const family = found.get(runId)?.family;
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

  const readerOf = (viewer: Viewer): RunReader => ({
    withheld: (runIds) => withheld(runIds, viewer).pipe(Effect.mapError(failed)),
    storeWithheld: appsUsed.pipe(
      Effect.map((used) => (used ? WITHHELD_UNSURE : null)),
      Effect.mapError(failed),
    ),
  });

  return RunAppData.of({
    readerFor: Effect.fn("RunAppData.readerFor")(function* (threadId) {
      const own = threadId === null ? null : yield* threads.getThreadShell(threadId);
      if (own === null) return readerOf(NOBODY);
      const { askers, lost } = yield* threadChain(own).pipe(
        Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
        Effect.provideService(BotMail.BotMail, mail),
      );
      const bots = new Set<BotId>(askers);
      if (own.botId !== undefined) bots.add(own.botId);
      if (lost) return readerOf({ ...NOBODY, threadId });
      if (bots.size === 0) return undefined;
      // What every one of them may use, as for a call.
      const rights = yield* Effect.forEach([...bots], (bot) => access.of(bot));
      return readerOf({
        readable: new Set(
          [...rights[0]!.keys()].filter((account) => rights.every((each) => each.has(account))),
        ),
        threadId,
        bot: bots.size === 1 ? own.botId : undefined,
      });
    }, Effect.mapError(failed)),
  });
});

export const layer = Layer.effect(RunAppData, make);
