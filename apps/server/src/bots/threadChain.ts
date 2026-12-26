import { BotId, type OrchestrationV2ThreadShell, type ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BotMail from "./BotMail.ts";

// More threads than any chain of bots asking bots; past it, the origin counts as lost.
const MAX_CHAIN = 64;

/**
 * Who asked a thread to act: the bot that opened it (`originBot`), the bots of the threads that
 * opened it (`spawnedBy`), and the bots of the threads that wrote to it since a person last did,
 * each with its own chain. `copies` also goes from a fork or a delegated task to its parent.
 */
export const threadChain = Effect.fn("bots.threadChain")(function* (
  own: OrchestrationV2ThreadShell,
  { copies = false }: { readonly copies?: boolean } = {},
) {
  const service = yield* ThreadManagementService.ThreadManagementService;
  const mail = yield* BotMail.BotMail;
  const askers = new Set<BotId>();
  const threads = [own];
  const seen = new Set<ThreadId>([own.id]);
  let lost = false;
  let isSenderGone = false;
  for (const current of threads) {
    if (current.originBot !== undefined) askers.add(current.originBot.botId);
    const senders = yield* mail.sendersInto(current.id);
    for (const { botId } of senders) if (botId !== null) askers.add(BotId.make(botId));
    const copiedFrom = copies ? current.lineage.parentThreadId : null;
    const parents: Array<{ readonly id: ThreadId; readonly required: boolean }> = [
      ...(current.spawnedBy === undefined
        ? []
        : [{ id: current.spawnedBy.threadId, required: true }]),
      ...(copiedFrom === null ? [] : [{ id: copiedFrom, required: true }]),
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
        else isSenderGone = true;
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
    /** The thread itself, then those up the chain that were found. */
    threads,
    /** Some thread up the chain cannot be found: its origin is unknown. */
    lost,
    /** The thread of a bot's mail is gone: its bot is known, not what started it. */
    isSenderGone,
  };
});

/**
 * Whether a scheduled task or a step of a workflow last set a thread to work, as of `until`: one
 * wrote in it, and no person has since. A message counts from the turn that took it, not from when
 * it was queued, and one no turn took does not count.
 */
export const isWokenAlone = Effect.fn("bots.isWokenAlone")(function* (
  threadId: ThreadId,
  until?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly alone: number | null }>`
    WITH taken AS (
      SELECT
        MAX(message.created_at,
          COALESCE(json_extract(run.payload_json, '$.startedAt'), message.created_at)) AS at,
        json_extract(message.payload_json, '$.scheduledTaskId') IS NOT NULL
          OR json_extract(message.payload_json, '$.fromWorkflow') IS NOT NULL AS automatic,
        COALESCE(json_extract(message.payload_json, '$.createdBy'), 'user') = 'user'
          AND json_extract(message.payload_json, '$.creationSource') IN ('web', 'mobile') AS person
      FROM orchestration_v2_projection_messages AS message
      LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
      WHERE message.thread_id = ${threadId}
        AND message.role = 'user'
        AND json_valid(message.payload_json)
        AND NOT (COALESCE(run.status, '') IN ('queued', 'cancelled')
          AND json_extract(run.payload_json, '$.startedAt') IS NULL)
    )
    SELECT MAX(at) FILTER (WHERE automatic)
      >= COALESCE(MAX(at) FILTER (WHERE person AND NOT automatic), '') AS alone
    FROM taken
    ${until === undefined ? sql`` : sql`WHERE at <= ${until}`}
  `;
  return row?.alone === 1;
});
