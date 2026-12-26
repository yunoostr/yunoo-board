// Which threads may prepare a change to an automation: a bot's own, and none that an automation's
// run is behind, however far.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2WorkflowOrigin,
  ThreadId,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as BotMail from "../bots/BotMail.ts";
import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as Inbox from "../inbox/Inbox.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as AutomationProposals from "./AutomationProposals.ts";

const RUN: OrchestrationV2WorkflowOrigin = {
  environmentId: EnvironmentId.make("here"),
  runId: "run-1",
  workflow: "automation:one",
  step: "work",
};
const at = (id: string) => ThreadId.make(id);
const threadOf = (
  id: string,
  more: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell => ({
  ...liveThreadShell(at(id)),
  botId: BotId.make("hugo"),
  ...more,
});
const childOf = (parent: string, relationshipToParent: "fork" | "subagent") => ({
  lineage: { parentThreadId: at(parent), relationshipToParent, rootThreadId: at(parent) },
});

/** Whether the first thread may, among these; `asks` are mails, and `person` writes at that time. */
const mayPropose = (
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  asks: ReadonlyArray<{ readonly from: string; readonly to: string }> = [],
  person?: string,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const { from, to } of asks) {
      yield* sql`
        INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
          to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
        VALUES (${from}, ${from}, 'ask', 'megumi', ${from}, 'hugo', ${to}, 'Change it', '', '[]',
          'delivered', '2026-12-26T09:00:00.000Z')
      `;
      const delivered = JSON.stringify({ createdBy: "agent", creationSource: "server" });
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, role, streaming,
          created_at, updated_at, payload_json)
        VALUES (${`bot-mail:${from}`}, ${to}, 'user', 0,
          '2026-12-26T09:00:00.000Z', '2026-12-26T09:00:00.000Z', ${delivered})
      `;
    }
    if (person !== undefined) {
      const written = JSON.stringify({ createdBy: "user", creationSource: "web" });
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, role, streaming,
          created_at, updated_at, payload_json)
        VALUES ('person', ${threads[0]!.id}, 'user', 0, ${person}, ${person}, ${written})
      `;
    }
    const { id } = threads[0]!;
    return yield* AutomationProposals.proposerOf(id).pipe(
      Effect.map((proposer) => {
        assert.deepStrictEqual({ ...proposer }, { botId: BotId.make("hugo"), threadId: id });
        return "allowed";
      }),
      Effect.catchTags({ AutomationProposalError: ({ code }) => Effect.succeed(code) }),
    );
  }).pipe(
    Effect.provide(
      BotMail.layer.pipe(
        Layer.provideMerge(Bots.layer),
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-proposer-" })),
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
  );

const launched = threadOf("launched", { workflowRun: RUN });
const spawnedBy = (id: string) => ({ spawnedBy: { threadId: at(id) } });

it.effect.each([
  { what: "a bot's own task", threads: [threadOf("own")], may: "allowed" },
  {
    what: "a task another bot's task opened",
    threads: [threadOf("own", spawnedBy("other")), threadOf("other")],
    may: "allowed",
  },
  { what: "a thread with no bot", threads: [liveThreadShell(at("own"))], may: "denied" },
  { what: "a bot an automation started", threads: [launched], may: "denied" },
  {
    what: "a task that bot opened",
    threads: [threadOf("own", spawnedBy("launched")), launched],
    may: "denied",
  },
  {
    what: "a copy of its thread",
    threads: [threadOf("own", childOf("launched", "fork")), launched],
    may: "denied",
  },
  {
    what: "a task it delegated",
    threads: [threadOf("own", childOf("launched", "subagent")), launched],
    may: "denied",
  },
  {
    what: "a task opened by a copy of a task it opened",
    threads: [
      threadOf("own", spawnedBy("copy")),
      threadOf("copy", childOf("opened", "fork")),
      threadOf("opened", spawnedBy("launched")),
      launched,
    ],
    may: "denied",
  },
  {
    what: "a task whose opener is gone",
    threads: [threadOf("own", spawnedBy("gone"))],
    may: "denied",
  },
])("$what: $may", ({ threads, may }) =>
  Effect.gen(function* () {
    assert.strictEqual(yield* mayPropose(threads), may);
  }),
);

it.effect("a bot asked by one an automation started is refused until a person writes to it", () =>
  Effect.gen(function* () {
    const own = threadOf("own");
    const asks = [{ from: "launched", to: "own" }];
    assert.strictEqual(yield* mayPropose([own, launched], asks), "denied");
    assert.strictEqual(
      yield* mayPropose([own, launched], asks, "2026-12-26T08:00:00.000Z"),
      "denied",
    );
    assert.strictEqual(
      yield* mayPropose([own, launched], asks, "2026-12-26T10:00:00.000Z"),
      "allowed",
    );
    // Its thread deleted, nothing says what started it.
    assert.strictEqual(yield* mayPropose([own], asks), "denied");
    assert.strictEqual(yield* mayPropose([own, threadOf("launched")], asks), "allowed");
  }),
);
