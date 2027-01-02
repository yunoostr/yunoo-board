import {
  BOT_MAIL_THREAD_MESSAGE_PREFIX,
  BotId,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BotMail from "./BotMail.ts";
import {
  AUTOMATION_DRAFT_THREAD_PREFIX,
  SKILL_DRAFT_THREAD_PREFIX,
  SKILL_TRIAL_THREAD_PREFIX,
} from "./botTask.ts";

// More threads than any chain of bots asking bots; past it, the origin counts as lost.
const MAX_CHAIN = 64;

/**
 * Who asked a thread to act, for the rights its bot may use on an app: the bot that opened it
 * (`originBot`), the bots of the threads that opened it (`spawnedBy`) or delegated it, and the bots
 * of the threads that wrote to it since a person last did, each with its own chain. A copy has its
 * original's.
 */
export const threadChain = Effect.fn("bots.threadChain")(function* (
  own: OrchestrationV2ThreadShell,
) {
  const service = yield* ThreadManagementService.ThreadManagementService;
  const mail = yield* BotMail.BotMail;
  const askers = new Set<BotId>();
  const threads = [own];
  const seen = new Set<ThreadId>([own.id]);
  let lost = false;
  for (const current of threads) {
    if (current.originBot !== undefined) askers.add(current.originBot.botId);
    const senders = yield* mail.sendersInto(current.id);
    for (const { botId } of senders) if (botId !== null) askers.add(BotId.make(botId));
    const parents: Array<{ readonly id: ThreadId; readonly required: boolean }> = [
      ...(current.spawnedBy === undefined
        ? []
        : [{ id: current.spawnedBy.threadId, required: true }]),
      // A delegated task keeps no opener: it answers to its parent, and to whoever opened that.
      ...(current.lineage.relationshipToParent !== "subagent" ||
      current.lineage.parentThreadId === null
        ? []
        : [{ id: current.lineage.parentThreadId, required: true }]),
      // A mail's thread may be gone, its bot still counts; any other sender must be found.
      ...senders.map((sender) => ({ id: sender.threadId, required: sender.botId === null })),
    ];
    for (const parent of parents) {
      if (seen.has(parent.id)) continue;
      seen.add(parent.id);
      if (seen.size > MAX_CHAIN) {
        lost = true;
        break;
      }
      const found = yield* service.getThreadShell(parent.id);
      if (found === null) {
        if (parent.required) lost = true;
        continue;
      }
      if (found.botId !== undefined) askers.add(found.botId);
      threads.push(found);
    }
    if (lost) break;
  }
  return {
    /** Every bot up the chain, the thread's own aside unless it is up there too. */
    askers,
    /** Some thread up the chain cannot be found: its origin is unknown. */
    lost,
  };
});

/** Where the threads behind a thread's work are read. */
export type Threads = Pick<
  ThreadManagementService.ThreadManagementService["Service"],
  "getThreadShell"
>;

// Sorts after any date.
const NOW = "9999";

/** A thread as it was at `until`, when it handed work on. */
interface Moment {
  readonly id: ThreadId;
  readonly until: string;
}

const { worktreeContinuation, ...SERVER_WRITTEN } = OWN_MESSAGE;
/** How the ids of the messages the server writes without a notification start. */
export const SERVER_WRITTEN_IDS = [
  ...Object.values(SERVER_WRITTEN),
  SKILL_DRAFT_THREAD_PREFIX,
  SKILL_TRIAL_THREAD_PREFIX,
  AUTOMATION_DRAFT_THREAD_PREFIX,
];
/** Notifications of the bot's own work, or of the server's. A thread they name is judged besides. */
export const OWN_NOTIFICATIONS: ReadonlyArray<string> = [
  "system",
  "command",
  "background_command",
  "subagent",
  "background_task",
];

/**
 * What set a thread to work as of `until`, since a person's last message there, taken at `led`. A
 * message counts once a turn takes it. What Yunoo or a provider writes is no one's work and changes
 * nothing; any other message whose sender is not known is of an unknown origin.
 */
const workOf = Effect.fnUntraced(function* ({ id, until }: Moment) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    /** Empty when no person wrote. */
    readonly led: string;
    /** One row of `none` when nothing else wrote. */
    readonly kind: "none" | "automatic" | "thread";
    /** Null for a thread that is not known. */
    readonly threadId: ThreadId | null;
    readonly at: string | null;
  }>`
    WITH taken AS (
      SELECT message.message_id, message.run_id, message.payload_json AS payload,
        COALESCE(json_extract(message.payload_json, '$.firstSentAt'), message.created_at) AS sent,
        MAX(message.created_at,
          COALESCE(json_extract(run.payload_json, '$.startedAt'), message.created_at)) AS at,
        json_extract(message.payload_json, '$.scheduledTaskId') IS NOT NULL
          OR json_extract(message.payload_json, '$.fromWorkflow') IS NOT NULL
          OR COALESCE(json_extract(message.payload_json, '$.notification.source.kind'), '')
            = 'monitor'
          OR json_extract(message.payload_json, '$.notification.source.monitored') IS NOT NULL
          AS automatic,
        COALESCE(json_extract(message.payload_json, '$.createdBy'), 'user') = 'user'
          AND COALESCE(json_extract(message.payload_json, '$.creationSource'), '')
            IN ('web', 'mobile') AS typed,
        json_type(message.payload_json, '$.editedFrom') IS NOT NULL AS edited,
        CASE COALESCE(json_extract(message.payload_json, '$.creationSource'), '')
          WHEN 'provider' THEN TRUE
          WHEN 'mcp' THEN message.message_id GLOB ${`${worktreeContinuation}*`}
          WHEN 'server' THEN ${sql.or(
            SERVER_WRITTEN_IDS.map((start) => sql`message.message_id GLOB ${`${start}*`}`),
          )}
            OR json_type(message.payload_json, '$.delegatedCompletion') IS NOT NULL
            OR COALESCE(json_extract(message.payload_json, '$.notification.source.kind'), '')
              IN ${sql.in(OWN_NOTIFICATIONS)}
            OR json_extract(message.payload_json, '$.notification.source.childThreadId')
              IS NOT NULL
          ELSE FALSE
        END AS own
      FROM orchestration_v2_projection_messages AS message
      LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
      WHERE message.thread_id = ${id}
        AND message.role = 'user'
        AND json_valid(message.payload_json)
        AND NOT (COALESCE(run.status, '') IN ('queued', 'cancelled')
          AND json_extract(run.payload_json, '$.startedAt') IS NULL)
    ),
    led AS (
      SELECT COALESCE(MAX(at), '') AS at FROM taken
      WHERE typed AND NOT edited AND NOT automatic AND at <= ${until}
    ),
    since AS (SELECT * FROM taken WHERE at <= ${until} AND at >= (SELECT at FROM led)),
    reported AS (
      SELECT json_extract(payload, '$.notification.source.childThreadId') AS thread_id, sent, at
      FROM since
      WHERE json_extract(payload, '$.notification.source.childThreadId') IS NOT NULL
      UNION
      SELECT task.child_thread_id,
        -- A later end is not the one this report tells.
        CASE WHEN task.completed_at <= since.at THEN task.completed_at ELSE since.sent END,
        CASE WHEN task.completed_at <= since.at THEN task.completed_at ELSE since.at END
      FROM since, json_each(since.payload, '$.delegatedCompletion.taskIds') AS ended
      LEFT JOIN orchestration_v2_projection_subagents AS task
        ON task.thread_id = ${id} AND task.subagent_id = ended.value
      WHERE task.subagent_id IS NULL OR task.child_thread_id IS NOT NULL
    ),
    -- The turns that were given what came back from a copy, in that order; until one was, and for a
    -- merge from before that was kept, the one it was meant for.
    given AS (
      SELECT transfer.context_transfer_id AS merge_id, transfer.source_thread_id AS copy,
        transfer.payload_json AS payload, turn.key AS place, taken.message_id, typed, edited, own
      FROM orchestration_v2_projection_context_transfers AS transfer
      JOIN json_each(COALESCE(json_extract(transfer.payload_json, '$.givenToRunIds'),
        json_array(transfer.target_run_id))) AS turn
      JOIN orchestration_v2_projection_runs AS run ON run.run_id = turn.value
      JOIN taken ON taken.run_id = run.run_id
        AND taken.message_id = json_extract(run.payload_json, '$.userMessageId')
      WHERE transfer.target_thread_id = ${id} AND transfer.type = 'merge_back'
    ),
    -- It counts as of the turn it comes from and of the merge, with who asked for the merge, unless
    -- a person's own message brought it. Yunoo's own message brings nothing a turn before it had.
    merged AS (
      SELECT given.copy, given.payload,
        json_extract(given.payload, '$.createdAt') AS asked,
        json_extract(source.payload_json, '$.completedAt') AS ended
      FROM given
      LEFT JOIN orchestration_v2_projection_runs AS source
        ON source.run_id = json_extract(given.payload, '$.sourcePoint.runId')
      WHERE given.message_id IN (SELECT message_id FROM since)
        AND (edited OR NOT typed)
        AND (edited OR NOT own OR NOT EXISTS (
          SELECT 1 FROM given AS earlier
          WHERE earlier.merge_id = given.merge_id AND earlier.place < given.place
        ))
    ),
    -- What an agent answered: it counts at once in the turn that waits for it, or once a turn takes
    -- the message that carries it.
    answered AS (
      SELECT json_extract(payload_json, '$.answeredFrom.threadId') AS thread_id,
        json_extract(payload_json, '$.answeredFrom.at') AS at
      FROM orchestration_v2_projection_runtime_requests
      WHERE thread_id = ${id}
        AND json_type(payload_json, '$.answeredFrom') = 'object'
        AND CASE json_extract(payload_json, '$.responseCapability.type')
          WHEN 'message' THEN ${OWN_MESSAGE.answer} || runtime_request_id IN
            (SELECT message_id FROM since)
          ELSE json_extract(payload_json, '$.answeredFrom.at')
            BETWEEN (SELECT at FROM led) AND ${until}
        END
    ),
    -- A message dates from when it was first sent, a change to it from that change, a delegated task
    -- from its end; any other report also from when it was taken, as it may change.
    source AS (
      SELECT 'automatic' AS kind, NULL AS thread_id, MAX(at) AS at FROM since
      WHERE automatic HAVING COUNT(*) > 0
      UNION
      SELECT 'thread', COALESCE(
        json_extract(since.payload, '$.senderThreadId'),
        json_extract(since.payload, '$.linkedSender.threadId'),
        mail.from_thread_id
      ), COALESCE(mail.created_at, since.sent)
      FROM since
      LEFT JOIN bot_messages AS mail
        ON since.message_id = ${BOT_MAIL_THREAD_MESSAGE_PREFIX} || mail.message_id
      WHERE mail.message_id IS NOT NULL
        OR json_extract(since.payload, '$.senderThreadId') IS NOT NULL
        OR json_extract(since.payload, '$.linkedSender') IS NOT NULL
        OR NOT (typed OR automatic OR own)
      UNION SELECT 'thread', thread_id, sent FROM reported
      UNION SELECT 'thread', thread_id, at FROM reported
      UNION SELECT 'thread', thread_id, at FROM answered
      UNION SELECT 'thread', copy, asked FROM merged
      UNION SELECT 'thread', copy, ended FROM merged WHERE ended IS NOT NULL
      UNION SELECT 'thread', json_extract(payload, '$.requestedFromThreadId'), asked FROM merged
      WHERE json_extract(payload, '$.createdBy') <> 'user'
        OR json_type(payload, '$.requestedFromThreadId') IS NOT NULL
      UNION SELECT 'thread', json_extract(edit.value, '$.threadId'), json_extract(edit.value, '$.at')
      FROM since, json_each(since.payload, '$.editedFrom') AS edit
    )
    SELECT led.at AS "led", COALESCE(source.kind, 'none') AS "kind",
      source.thread_id AS "threadId", source.at AS "at"
    FROM led LEFT JOIN source ON TRUE
    ORDER BY source.at DESC
  `;
});

/** The threads a thread was opened from, copied from or delegated by, as they were then. */
const openersOf = (thread: OrchestrationV2ThreadShell): ReadonlyArray<Moment> => {
  const until = DateTime.formatIso(thread.createdAt);
  return [thread.spawnedBy?.threadId, thread.lineage.parentThreadId].flatMap((id) =>
    id == null ? [] : [{ id, until }],
  );
};

export interface Unattended {
  /** Its origin cannot be traced, a workflow's run opened it, or no person asked for the work. */
  readonly why: "lost" | "workflow" | "automatic";
  /** It holds for what opened the thread, so a person who writes in it changes nothing. */
  readonly forGood: boolean;
}

/**
 * Why no person is behind what a thread works on, or null when one is. Each thread behind it is
 * judged as it was when it handed the work on, whoever writes there later. `handed` adds threads
 * whose report the thread has not taken yet, to know what taking it would change.
 */
export const unattended = Effect.fn("bots.unattended")(function* (
  threads: Threads,
  own: OrchestrationV2ThreadShell,
  handed: ReadonlyArray<Moment> = [],
) {
  // From a person's message to the moment judged, a thread's work only grows: any moment between
  // the two is judged already. This is also what ends a loop of threads that write to each other.
  const judged = new Map<ThreadId, Array<{ readonly from: string; readonly to: string }>>();
  let reads = 0;
  const judge = Effect.fnUntraced(function* (start: ReadonlyArray<Moment>) {
    const moments = [...start];
    for (const moment of moments) {
      const { id, until } = moment;
      const spans = judged.get(id) ?? [];
      if (spans.some(({ from, to }) => from <= until && until <= to)) continue;
      reads += 1;
      if (reads > MAX_CHAIN) return "lost";
      const thread = id === own.id ? own : yield* threads.getThreadShell(id);
      if (thread === null) return "lost";
      if (thread.workflowRun !== undefined) return "workflow";
      const work = yield* workOf(moment);
      judged.set(id, [...spans, { from: work[0]?.led ?? "", to: until }]);
      if (work.some(({ kind }) => kind === "automatic")) return "automatic";
      moments.push(...openersOf(thread));
      for (const { kind, threadId, at } of work) {
        if (kind === "none") continue;
        if (threadId === null || at === null) return "lost";
        moments.push({ id: threadId, until: at });
      }
    }
    return null;
  });
  // What opened it first: a person must not be sent to write where it changes nothing.
  const opened = own.workflowRun === undefined ? yield* judge(openersOf(own)) : "workflow";
  if (opened !== null) return { why: opened, forGood: true } satisfies Unattended;
  const since = yield* judge([{ id: own.id, until: NOW }, ...handed]);
  return since === null ? null : ({ why: since, forGood: false } satisfies Unattended);
});
