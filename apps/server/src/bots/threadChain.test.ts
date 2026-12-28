// Whose rights on apps a bot's thread is held to: every bot up the chain that asked it to act.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotId, type OrchestrationV2ThreadShell, ThreadId } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as Inbox from "../inbox/Inbox.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadQueue from "../orchestration-v2/ThreadQueue.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as BotMail from "./BotMail.ts";
import * as Bots from "./Bots.ts";
import { threadChain, unattended } from "./threadChain.ts";

const at = (id: string) => ThreadId.make(id);
/** A thread whose bot has its name, opened by `opener`. */
const threadOf = (
  id: string,
  opener?: string,
  more: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell => ({
  ...liveThreadShell(at(id)),
  botId: BotId.make(id),
  ...(opener === undefined ? {} : { spawnedBy: { threadId: at(opener) } }),
  ...more,
});
const line = (length: number) =>
  Array.from({ length }, (_, index) =>
    threadOf(`bot-${index}`, index + 1 < length ? `bot-${index + 1}` : undefined),
  );
const names = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => `bot-${from + index}`);

interface Mail {
  readonly from: string;
  readonly to: string;
  /** Whether the message in the thread names the thread that sent it. */
  readonly signed?: boolean;
}

it.effect.each<{
  readonly what: string;
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly mails?: ReadonlyArray<Mail>;
  readonly askers: ReadonlyArray<string>;
  readonly lost: boolean;
}>([
  { what: "a thread alone", threads: [threadOf("own")], askers: [], lost: false },
  {
    what: "openers and senders, each with its own",
    threads: [
      threadOf("own", "opener"),
      threadOf("opener"),
      threadOf("sender", "boss"),
      threadOf("boss"),
    ],
    mails: [{ from: "sender", to: "own" }],
    askers: ["boss", "opener", "sender"],
    lost: false,
  },
  {
    what: "an opener that is gone",
    threads: [threadOf("own", "opener"), threadOf("opener", "gone")],
    askers: ["opener"],
    lost: true,
  },
  {
    what: "a mail whose thread is gone",
    threads: [threadOf("own")],
    mails: [{ from: "gone", to: "own" }],
    askers: ["gone"],
    lost: false,
  },
  {
    what: "a message whose thread is gone",
    threads: [threadOf("own")],
    mails: [{ from: "gone", to: "own", signed: true }],
    askers: ["gone"],
    lost: true,
  },
  {
    what: "bots that write to each other",
    threads: [threadOf("own"), threadOf("other")],
    mails: [
      { from: "own", to: "other" },
      { from: "other", to: "own" },
    ],
    askers: ["other", "own"],
    lost: false,
  },
  {
    what: "a copy, which its parent did not ask",
    threads: [
      threadOf("own", undefined, {
        lineage: {
          parentThreadId: at("parent"),
          relationshipToParent: "fork",
          rootThreadId: at("parent"),
        },
      }),
      threadOf("parent"),
    ],
    askers: [],
    lost: false,
  },
  { what: "64 threads", threads: line(64), askers: names(1, 64), lost: false },
  { what: "65 threads", threads: line(65), askers: names(1, 64), lost: true },
])("$what", ({ threads, mails = [], askers, lost }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const { from, to, signed = false } of mails) {
      const id = `${from}-${to}`;
      const written = "2026-12-26T09:00:00.000Z";
      const payload = JSON.stringify({
        createdBy: "agent",
        creationSource: "server",
        ...(signed ? { senderThreadId: from } : {}),
      });
      yield* sql`
        INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
          to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
        VALUES (${id}, ${id}, 'ask', ${from}, ${from}, ${to}, ${to}, 'Look', '', '[]',
          'delivered', ${written})
      `;
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, role, streaming,
          created_at, updated_at, payload_json)
        VALUES (${`bot-mail:${id}`}, ${to}, 'user', 0, ${written}, ${written}, ${payload})
      `;
    }
    const chain = yield* threadChain(threads[0]!);
    assert.deepStrictEqual([...chain.askers].toSorted(), askers.toSorted());
    assert.strictEqual(chain.lost, lost);
  }).pipe(
    Effect.provide(
      BotMail.layer.pipe(
        Layer.provideMerge(Bots.layer),
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-chain-" })),
        Layer.provideMerge(SqlitePersistence.layerMemory),
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
            Layer.mock(ThreadQueue.ThreadQueue)({}),
            Layer.mock(ProviderRegistry.ProviderRegistry)({}),
            Layer.mock(Inbox.Inbox)({}),
          ),
        ),
        Layer.provideMerge(
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: (id) =>
              Effect.succeed(threads.find((thread) => thread.id === id) ?? null),
          }),
        ),
        Layer.provideMerge(SecureRandom.layerWebCrypto),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    Effect.scoped,
  ),
);

/**
 * Who writes the turns of a thread a merge came back to, each given it: `added` is a person's
 * message in the turn before, `next` a person's turn that is not given it, and `unstarted` a bot's
 * turn that was cancelled before it started.
 */
const READERS = ["person", "next", "added", "bot", "Yunoo", "unstarted"] as const;
/** Every order of three. A message is only ever added to a turn that started. */
const ORDERS = READERS.flatMap((first) =>
  READERS.flatMap((second) => READERS.map((third) => [first, second, third])),
).filter((order) =>
  order.every(
    (reader, index) => reader !== "added" || (index > 0 && order[index - 1] !== "unstarted"),
  ),
);
it.effect("a merge counts for a bot's turn, and for Yunoo's when no turn had it before", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const minute = (at: number) => `2026-12-26T09:0${at}:00.000Z`;
    const PERSON = { createdBy: "user", creationSource: "web" };
    const write = (id: string, thread: string, run: string | null, at: string, by: object) => sql`
      INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id, role,
        streaming, created_at, updated_at, payload_json)
      VALUES (${id}, ${thread}, ${run}, 'user', 0, ${at}, ${at}, ${JSON.stringify(by)})
    `;
    yield* write("asked", "asking", null, minute(0), PERSON);
    yield* write("scheduled", "copy", null, minute(0), { ...PERSON, scheduledTaskId: "task" });
    const wrong: Array<string> = [];
    for (const order of ORDERS) {
      const thread = order.join(", ");
      const given: Array<string> = [];
      let turn = "";
      let hadIt = false;
      let counts = false;
      yield* sql`
        INSERT INTO orchestration_v2_projection_context_transfers (context_transfer_id,
          source_thread_id, target_thread_id, type, status, updated_at, payload_json)
        VALUES (${thread}, 'copy', ${thread}, 'merge_back', 'ready', ${minute(1)}, '{}')
      `;
      for (const [index, reader] of order.entries()) {
        const at = minute(index + 2);
        const message = `${reader === "Yunoo" ? OWN_MESSAGE.limitResume : ""}${thread}:${index}`;
        const started = reader !== "unstarted";
        if (reader !== "added") {
          turn = `${thread}:${index}`;
          const payload = { userMessageId: message, startedAt: started ? at : null };
          yield* sql`
            INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider,
              status, requested_at, payload_json)
            VALUES (${turn}, ${thread}, ${index}, 'codex', ${started ? "running" : "cancelled"},
              ${at}, ${JSON.stringify(payload)})
          `;
          if (reader !== "next") given.push(turn);
        }
        yield* write(
          message,
          thread,
          turn,
          at,
          reader === "bot" || reader === "unstarted"
            ? { createdBy: "agent", creationSource: "mcp", senderThreadId: "asking" }
            : reader === "Yunoo"
              ? { createdBy: "agent", creationSource: "server" }
              : PERSON,
        );
        const merge = {
          createdBy: "user",
          createdAt: minute(1),
          ...(given.length === 0 ? {} : { givenToRunIds: given }),
        };
        yield* sql`
          UPDATE orchestration_v2_projection_context_transfers
          SET payload_json = ${JSON.stringify(merge)} WHERE context_transfer_id = ${thread}
        `;
        if (reader === "bot" || (reader === "Yunoo" && !hadIt)) counts = true;
        else if (reader !== "Yunoo" && started) counts = false;
        hadIt ||= started && reader !== "next" && reader !== "added";
        const why = (yield* unattended(liveThreadShell(ThreadId.make(thread))))?.why ?? null;
        if (why !== (counts ? "automatic" : null)) {
          wrong.push(`${order.slice(0, index + 1).join(", ")}: ${why}`);
        }
      }
    }
    assert.deepStrictEqual([...new Set(wrong)], []);
  }).pipe(
    Effect.provide(
      SqlitePersistence.layerMemory.pipe(
        Layer.provideMerge(
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
          }),
        ),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);
