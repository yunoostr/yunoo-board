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
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as BotMail from "./BotMail.ts";
import * as Bots from "./Bots.ts";
import { threadChain } from "./threadChain.ts";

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
