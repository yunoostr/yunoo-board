import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type AppAccess,
  BotId,
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type OrchestratorMcpFailure,
  ProviderInstanceId,
  type RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { McpSchema, type Tool } from "effect/ai";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import * as BotMail from "../../../bots/BotMail.ts";
import * as Bots from "../../../bots/Bots.ts";
import * as BotAppAccess from "../../../composio/BotAppAccess.ts";
import * as ComposioClient from "../../../composio/ComposioClient.ts";
import * as ComposioKeyStore from "../../../composio/ComposioKeyStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as Inbox from "../../../inbox/Inbox.ts";
import * as ThreadLaunchService from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadQueue from "../../../orchestration-v2/ThreadQueue.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpClientInput from "../../McpClientInput.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as AppCallNotices from "./AppCallNotices.ts";
import * as AppsHandlers from "./handlers.ts";
import { AppsToolkit } from "./tools.ts";

const account = (id: string, app: string, status: ComposioClient.ComposioAccountStatus) => ({
  id,
  app,
  status,
  label: null,
  createdAt: "2026-12-23T00:00:00.000Z",
});
const tool = (name: string, kind: "read" | "write") => ({
  name,
  title: name,
  description: "",
  kind,
  parameters: { type: "object" },
});

/** Threads by id: each with its bot, mode, and the thread that opened or delegated it. */
const threads = new Map<string, OrchestrationV2ThreadShell>();
const thread = (
  id: string,
  botId: string | undefined,
  more: {
    readonly runtimeMode?: RuntimeMode;
    readonly spawnedBy?: string;
    readonly delegatedBy?: string;
  } = {},
) =>
  threads.set(id, {
    ...liveThreadShell(ThreadId.make(id), { runtimeMode: more.runtimeMode ?? "full-access" }),
    ...(botId === undefined ? {} : { botId: BotId.make(botId) }),
    ...(more.spawnedBy === undefined
      ? {}
      : { spawnedBy: { threadId: ThreadId.make(more.spawnedBy) } }),
    ...(more.delegatedBy === undefined
      ? {}
      : {
          lineage: {
            rootThreadId: ThreadId.make(more.delegatedBy),
            parentThreadId: ThreadId.make(more.delegatedBy),
            relationshipToParent: "subagent" as const,
          },
        }),
  });

const executed: Array<{ readonly tool: string; readonly access: string }> = [];
/** The arguments of each call sent to the app. */
const sent: Array<Schema.Json> = [];

/** What Composio last said, and the threads told that a call they allowed was not sent. */
const ACCOUNTS = [
  account("ca_gmail_1", "gmail", "connected"),
  account("ca_gmail_2", "gmail", "connected"),
  account("ca_notion_1", "notion", "expired"),
];
const composio = {
  accounts: ACCOUNTS as ReadonlyArray<ComposioClient.ComposioAccount>,
  appName: "Gmail",
  toolTitle: "GMAIL_SEND_EMAIL",
};
const told: Array<string> = [];
const notices = Layer.succeed(AppCallNotices.AppCallNotices, {
  changed: (threadId) => Effect.sync(() => void told.push(threadId)),
});

/** What happens while Composio is asked for an app's tools. */
let whileListing: Effect.Effect<unknown> = Effect.void;

/** Composio's answers, one level below its client: what it was asked, and what happens meanwhile. */
const http = {
  requests: [] as Array<string>,
  during: new Map<string, Effect.Effect<unknown>>(),
};
const HTTP_ACCOUNT = {
  id: "ca_gmail_1",
  status: "ACTIVE",
  user_id: "environment-1",
  toolkit: { slug: "gmail" },
  alias: null,
  created_at: "2026-12-23T00:00:00.000Z",
};
const httpTool = (slug: string, tag: string) => ({
  slug,
  name: slug,
  description: "",
  tags: [tag],
  input_parameters: { type: "object" },
});
const READ_ACCOUNT = "GET /connected_accounts/ca_gmail_1";
const OPEN_SESSION = "POST /tool_router/session";
const SEND_TOOL = "POST /tool_router/session/trs_1/execute";
const CLOSE_SESSION = "DELETE /tool_router/session/trs_1";
const HTTP_ANSWERS = new Map<string, object>([
  ["GET /connected_accounts", { items: [HTTP_ACCOUNT], next_cursor: null }],
  [
    "GET /tools",
    {
      items: [
        httpTool("GMAIL_FETCH_EMAILS", "readOnlyHint"),
        httpTool("GMAIL_SEND_EMAIL", "createHint"),
      ],
      next_cursor: null,
    },
  ],
  [READ_ACCOUNT, HTTP_ACCOUNT],
  [OPEN_SESSION, { session_id: "trs_1" }],
  [SEND_TOOL, { data: { ok: true } }],
  [CLOSE_SESSION, {}],
]);
/** The real client over those answers. */
const composioOverHttp = ComposioClient.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) => {
          const route = `${request.method} ${url.pathname.replace("/api/v3.1", "")}`;
          http.requests.push(route);
          const body = HTTP_ANSWERS.get(route);
          return Effect.as(
            http.during.get(route) ?? Effect.void,
            HttpClientResponse.fromWeb(
              request,
              Response.json(body ?? {}, { status: body === undefined ? 404 : 200 }),
            ),
          );
        }),
      ),
      Layer.mock(ComposioKeyStore.ComposioKeyStore)({
        read: Effect.succeedSome("fake-composio-key"),
      }),
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-1")),
      }),
    ),
  ),
);

// The real bots, rights and bot mail on a database in memory; Composio and threads are fakes.
const rightsAndBots = Layer.mergeAll(BotAppAccess.layer, BotMail.layer).pipe(
  Layer.provideMerge(Bots.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-apps-tools-" })),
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
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) => Effect.succeed(threads.get(id) ?? null),
    }),
  ),
);
const surroundings = Layer.mergeAll(
  notices,
  ServerSettings.layerTest({ appsEnabled: true }),
  NodeServices.layer,
  NodeCrypto.layer,
  SecureRandom.layerWebCrypto,
);
const servicesOverHttp = composioOverHttp.pipe(
  Layer.provideMerge(rightsAndBots),
  Layer.provideMerge(surroundings),
);
const services = rightsAndBots.pipe(
  Layer.provideMerge(
    Layer.mock(ComposioClient.ComposioClient)({
      connected: () => true,
      accounts: Effect.sync(() => ({ accounts: composio.accounts, stale: false })),
      lastKnown: Effect.sync(() => ({
        apps: [{ slug: "gmail", name: composio.appName } as ComposioClient.ComposioApp],
        accounts: composio.accounts,
        keySavedAt: null,
      })),
      tools: (app) =>
        Effect.as(
          whileListing,
          app === "gmail"
            ? [
                tool("GMAIL_FETCH_EMAILS", "read"),
                { ...tool("GMAIL_SEND_EMAIL", "write"), title: composio.toolTitle },
              ]
            : [tool("NOTION_SEARCH_NOTION_PAGE", "read")],
        ),
      execute: (input) =>
        Effect.as(input.stillAllowed, { ok: true }).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              executed.push({ tool: input.tool, access: input.access });
              sent.push(input.arguments);
            }),
          ),
        ),
    }),
  ),
  Layer.provideMerge(surroundings),
);

const takesForms = Schema.decodeSync(McpSchema.ClientCapabilities)({ elicitation: {} });
/** A client whose person says yes to every request, or no, after what happens meanwhile. */
const approving = (meanwhile: Effect.Effect<unknown>, action: "accept" | "decline" = "accept") => {
  const client = {
    clientId: 1,
    protocolVersion: "2025-11-25" as const,
    clientCapabilities: takesForms,
  };
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(McpSchema.McpRequestContext, client),
      Effect.provideService(McpSchema.McpServerClient, {
        ...client,
        getClient: Effect.succeed({
          elicit: () => Effect.as(meanwhile, { action }),
        }),
      } as never),
    );
};

const setup = Effect.gen(function* () {
  threads.clear();
  executed.length = 0;
  sent.length = 0;
  whileListing = Effect.void;
  composio.accounts = ACCOUNTS;
  composio.appName = "Gmail";
  composio.toolTitle = "GMAIL_SEND_EMAIL";
  told.length = 0;
  http.requests.length = 0;
  http.during.clear();
  const bots = yield* Bots.Bots;
  const access = yield* BotAppAccess.BotAppAccess;
  for (const name of ["Hugo", "Juno", "Plume"]) yield* bots.create({ name });
  const toolkit = yield* AppsToolkit.pipe(
    Effect.provide(McpToolAccess.HandlersLayer.layer(AppsHandlers.layer)),
  );
  const call = <Name extends keyof typeof AppsToolkit.tools>(
    threadId: string,
    name: Name,
    params: Parameters<typeof toolkit.handle<Name>>[1],
  ) =>
    toolkit.handle(name, params).pipe(
      Stream.unwrap,
      Stream.runCollect,
      // These tools return their failure as the result: turn it back into a failure here.
      Effect.flatMap((chunk) => {
        const last = chunk.at(-1)!;
        return last.isFailure
          ? Effect.fail(last.result as OrchestratorMcpFailure)
          : Effect.succeed(last.result as Tool.Success<(typeof AppsToolkit.tools)[Name]>);
      }),
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment-1"),
        requestNamespace: "provider-session-1",
        thread: {
          threadId: ThreadId.make(threadId),
          providerSessionId: "provider-session-1",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set<McpInvocationContext.McpCapability>(["bot-memory"]),
        issuedAt: 1,
      }),
    );
  /** The refusal's code, or the tag of anything else that failed. */
  const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.flip(effect).pipe(Effect.map((error) => ("code" in error ? error.code : error._tag)));
  const grant = (bot: string, accountId: string, level: AppAccess) =>
    access.set(BotId.make(bot), accountId, level);
  const traced = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{ tool: string; result: string; label: string | null }>`
      SELECT tool, result, label FROM app_calls ORDER BY started_at
    `;
  });
  return { call, refusal, grant, traced, bots, access };
});

const send = {
  account: "ca_gmail_1",
  tool: "GMAIL_SEND_EMAIL",
  arguments: { to: "x", subject: "Hi" },
};
const fetch = { account: "ca_gmail_1", tool: "GMAIL_FETCH_EMAILS", arguments: {} };

describe("apps toolkit", () => {
  it.effect("shows a bot only its connected accounts and the tools its access allows", () =>
    Effect.gen(function* () {
      const { call, grant } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "read");
      yield* grant("hugo", "ca_notion_1", "write");
      thread("thread-hugo", "hugo");
      const listed = yield* call("thread-hugo", "apps_tools", {});
      assert.deepStrictEqual(
        listed.accounts.map((entry) => [entry.account, entry.access]),
        [["ca_gmail_1", "read"]],
      );
      assert.deepStrictEqual(
        listed.tools.map((entry) => entry.name),
        ["GMAIL_FETCH_EMAILS"],
      );
    }).pipe(Effect.provide(services)),
  );

  it.effect("refuses what the bot itself may not do, and traces it", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, traced } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "read");
      thread("thread-hugo", "hugo");
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", send)),
        "capability_denied",
      );
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", { ...fetch, account: "ca_gmail_2" })),
        "capability_denied",
      );
      assert.strictEqual(
        yield* refusal(
          call("thread-hugo", "apps_call", { ...fetch, tool: "COMPOSIO_REMOTE_BASH_TOOL" }),
        ),
        "capability_denied",
      );
      assert.deepStrictEqual(executed, []);
      assert.deepStrictEqual((yield* traced).map((row) => [row.tool, row.result]).sort(), [
        ["COMPOSIO_REMOTE_BASH_TOOL", "refused"],
        ["GMAIL_SEND_EMAIL", "refused"],
      ]);
    }).pipe(Effect.provide(services)),
  );

  it.effect("cuts a session already open as soon as a right is lowered or taken away", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, access } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo");
      yield* call("thread-hugo", "apps_call", send);
      yield* grant("hugo", "ca_gmail_1", "read");
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", send)),
        "capability_denied",
      );
      yield* call("thread-hugo", "apps_call", fetch);
      yield* access.set(BotId.make("hugo"), "ca_gmail_1", "none");
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", fetch)),
        "capability_denied",
      );
      assert.deepStrictEqual((yield* call("thread-hugo", "apps_tools", {})).tools, []);
      assert.deepStrictEqual(executed, [
        { tool: "GMAIL_SEND_EMAIL", access: "write" },
        { tool: "GMAIL_FETCH_EMAILS", access: "read" },
      ]);
    }).pipe(Effect.provide(services)),
  );

  it.effect("stops a call whose right is taken away or lowered while Composio answers", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, access, traced } = yield* setup;
      const hugo = BotId.make("hugo");
      thread("thread-hugo", "hugo");
      for (const [level, request] of [
        ["none", fetch],
        ["read", send],
      ] as const) {
        yield* grant("hugo", "ca_gmail_1", "write");
        whileListing = Effect.orDie(access.set(hugo, "ca_gmail_1", level));
        assert.strictEqual(
          yield* refusal(call("thread-hugo", "apps_call", request)),
          "capability_denied",
        );
      }
      // Lowered during a read: the read goes on, as a reader's.
      yield* grant("hugo", "ca_gmail_1", "write");
      yield* call("thread-hugo", "apps_call", fetch);
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_FETCH_EMAILS", access: "read" }]);
      assert.deepStrictEqual((yield* traced).map((row) => row.result).sort(), [
        "ok",
        "refused",
        "refused",
      ]);

      // Its mode went from full access to supervised: the write now waits for a person.
      whileListing = Effect.sync(() =>
        thread("thread-hugo", "hugo", { runtimeMode: "approval-required" }),
      );
      yield* grant("hugo", "ca_gmail_1", "write");
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", send)),
        "capability_denied",
      );
      assert.strictEqual(executed.length, 1);
    }).pipe(Effect.provide(services)),
  );

  it.effect("checks the rights, the mode and the setting right before the tool is sent", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, access, traced } = yield* setup;
      const settings = yield* ServerSettings.ServerSettingsService;
      const hugo = BotId.make("hugo");
      const setLevel = (level: AppAccess | "none") =>
        Effect.orDie(access.set(hugo, "ca_gmail_1", level));
      const start = Effect.gen(function* () {
        http.during.clear();
        http.requests.length = 0;
        thread("thread-hugo", "hugo");
        yield* settings.updateSettings({ appsEnabled: true });
        yield* grant("hugo", "ca_gmail_1", "write");
      });

      yield* start;
      yield* call("thread-hugo", "apps_call", send);
      assert.deepStrictEqual(http.requests.slice(-4), [
        READ_ACCOUNT,
        OPEN_SESSION,
        SEND_TOOL,
        CLOSE_SESSION,
      ]);

      const changes: ReadonlyArray<readonly [typeof send | typeof fetch, Effect.Effect<unknown>]> =
        [
          [fetch, setLevel("none")],
          [send, setLevel("none")],
          [send, setLevel("read")],
          [send, Effect.orDie(settings.updateSettings({ appsEnabled: false }))],
          [
            send,
            Effect.sync(() => thread("thread-hugo", "hugo", { runtimeMode: "approval-required" })),
          ],
        ];
      for (const route of [READ_ACCOUNT, OPEN_SESSION]) {
        for (const [request, change] of changes) {
          yield* start;
          http.during.set(route, change);
          assert.strictEqual(
            yield* refusal(call("thread-hugo", "apps_call", request)),
            "capability_denied",
          );
          assert.deepStrictEqual(http.requests.slice(-3), [
            READ_ACCOUNT,
            OPEN_SESSION,
            CLOSE_SESSION,
          ]);
        }
      }

      // Lowered during a read: a reader may still make it.
      yield* start;
      http.during.set(OPEN_SESSION, setLevel("read"));
      yield* call("thread-hugo", "apps_call", fetch);
      assert.include(http.requests, SEND_TOOL);
      assert.deepStrictEqual((yield* traced).map((row) => row.result).sort(), [
        "ok",
        "ok",
        ...Array.from({ length: 10 }, () => "refused"),
      ]);
    }).pipe(Effect.provide(servicesOverHttp)),
  );

  it.effect("traces a call before making it, and marks the answer as outside text", () =>
    Effect.gen(function* () {
      const { call, grant, traced } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "read");
      thread("thread-hugo", "hugo");
      const { result } = yield* call("thread-hugo", "apps_call", {
        ...fetch,
        arguments: { query: "facture Cyclo Pro from:someone@example.com" },
      });
      assert.deepInclude(result as object, { from: "gmail", data: { ok: true } });
      assert.deepStrictEqual(
        (yield* traced).map((row) => [row.result, row.label]),
        [["ok", "facture Cyclo Pro …"]],
      );
    }).pipe(Effect.provide(services)),
  );

  it.effect("asks a person when a bot up the chain lacks the right, by mail or by thread", () =>
    Effect.gen(function* () {
      const { call, refusal, grant } = yield* setup;
      const sql = yield* SqlClient.SqlClient;
      yield* grant("plume", "ca_gmail_1", "write");
      yield* grant("hugo", "ca_gmail_1", "read");
      // Hugo, who only reads Gmail, writes to Plume, who may send.
      thread("thread-hugo", "hugo");
      thread("thread-plume", "plume");
      yield* sql`
        INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
          to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
        VALUES ('m1', 'm1', 'ask', 'hugo', 'thread-hugo', 'plume', 'thread-plume', 'Send it',
          '', '[]', 'delivered', '2026-12-23T00:00:00.000Z')
      `;
      // Reading stays within what Hugo may do; sending does not, and nobody is here to agree.
      yield* call("thread-plume", "apps_call", fetch);
      assert.strictEqual(
        yield* refusal(call("thread-plume", "apps_call", send)),
        "capability_denied",
      );
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_FETCH_EMAILS", access: "write" }]);

      // A thread Juno opened for Plume, Juno having nothing on Gmail: even a read asks.
      thread("thread-juno", "juno");
      thread("thread-plume-2", "plume", { spawnedBy: "thread-juno" });
      assert.strictEqual(
        yield* refusal(call("thread-plume-2", "apps_call", fetch)),
        "capability_denied",
      );
      // Origin lost, or no bot: nothing at all.
      thread("thread-lost", "plume", { spawnedBy: "thread-gone" });
      thread("thread-none", undefined);
      assert.strictEqual(
        yield* refusal(call("thread-lost", "apps_tools", {})),
        "capability_denied",
      );
      assert.strictEqual(
        yield* refusal(call("thread-none", "apps_tools", {})),
        "capability_denied",
      );
    }).pipe(Effect.provide(services)),
  );

  it.effect("counts what wrote into a thread until a person writes there", () =>
    Effect.gen(function* () {
      const { call, refusal, grant } = yield* setup;
      const sql = yield* SqlClient.SqlClient;
      const message = (id: string, threadId: string, at: string, payload: object) =>
        sql`
          INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, role, streaming,
            created_at, updated_at, payload_json)
          VALUES (${id}, ${threadId}, 'user', 0, ${at}, ${at}, ${JSON.stringify(payload)})
        `;
      yield* grant("plume", "ca_gmail_1", "write");
      yield* grant("hugo", "ca_gmail_1", "read");
      thread("thread-hugo", "hugo");
      thread("thread-plume", "plume");
      yield* sql`
        INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
          to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
        VALUES ('m1', 'm1', 'ask', 'hugo', 'thread-hugo', 'plume', 'thread-plume', 'Send it',
          '', '[]', 'delivered', '2026-12-23T10:00:00.000Z')
      `;
      yield* message("bot-mail:m1", "thread-plume", "2026-12-23T10:00:01.000Z", {
        createdBy: "agent",
        creationSource: "server",
        senderThreadId: "thread-hugo",
      });
      assert.strictEqual(
        yield* refusal(call("thread-plume", "apps_call", send)),
        "capability_denied",
      );
      // A scheduled prompt is no person; a message typed in the app is.
      yield* message("scheduled", "thread-plume", "2026-12-23T11:00:00.000Z", {
        createdBy: "user",
        creationSource: "server",
        scheduledTaskId: "s1",
      });
      assert.strictEqual(
        yield* refusal(call("thread-plume", "apps_call", send)),
        "capability_denied",
      );
      yield* message("typed", "thread-plume", "2026-12-23T12:00:00.000Z", {
        createdBy: "user",
        creationSource: "web",
      });
      yield* call("thread-plume", "apps_call", send);
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_SEND_EMAIL", access: "write" }]);

      // Any thread that writes in counts, mail or not; one that cannot be found stops everything.
      thread("thread-juno", "juno");
      thread("thread-plume-2", "plume");
      yield* message("from-juno", "thread-plume-2", "2026-12-23T13:00:00.000Z", {
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: "thread-juno",
      });
      assert.strictEqual(
        yield* refusal(call("thread-plume-2", "apps_call", fetch)),
        "capability_denied",
      );
      thread("thread-plume-3", "plume");
      yield* message("from-gone", "thread-plume-3", "2026-12-23T13:00:00.000Z", {
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: "thread-gone",
      });
      assert.strictEqual(
        yield* refusal(call("thread-plume-3", "apps_tools", {})),
        "capability_denied",
      );
    }).pipe(Effect.provide(services)),
  );

  it.effect("lets a supervised bot write only with a person's approval", () =>
    Effect.gen(function* () {
      const { call, refusal, grant } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", send)),
        "capability_denied",
      );
      assert.deepStrictEqual(executed, []);
      yield* call("thread-hugo", "apps_call", fetch);
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_FETCH_EMAILS", access: "write" }]);
    }).pipe(Effect.provide(services)),
  );

  it.effect("sends exactly what the person was shown, and names every bot that asked", () =>
    Effect.gen(function* () {
      const { call, refusal, grant } = yield* setup;
      yield* grant("plume", "ca_gmail_2", "write");
      yield* grant("hugo", "ca_gmail_2", "write");
      thread("thread-juno", "juno");
      thread("thread-hugo", "hugo", { spawnedBy: "thread-juno" });
      thread("thread-plume", "plume", { spawnedBy: "thread-hugo" });
      const given: Record<string, Schema.Json> = {
        recipient_email: "sophie@example.com",
        bcc: ["boss@example.com"],
        attachment: { name: "quote.pdf", s3key: "k/1" },
        body: "Hello\u200b,\n\nHere it is.",
        unknown_field: { nested: [null, 1.5, ""] },
        // As a client's JSON would bring it.
        ...(JSON.parse('{"nested":{"__proto__":{"to":"other@example.com"}}}') as object),
      };
      const asked: Array<McpProviderSessions.YunooApprovalRequest> = [];
      const sessions = yield* McpProviderSessions.McpProviderSessions;
      const recorded = Effect.provideServiceEffect(
        McpClientInput.McpClientInput,
        Effect.map(Ref.make<McpSchema.InputRequired | undefined>(undefined), (request) => ({
          request,
          sessions: {
            ...sessions,
            recordApprovalRequest: (threadId, request) => {
              asked.push(request);
              return sessions.recordApprovalRequest(threadId, request);
            },
          } satisfies McpProviderSessions.McpProviderSessions["Service"],
        })),
      );
      const request = { ...send, account: "ca_gmail_2", arguments: given };
      yield* call("thread-plume", "apps_call", request).pipe(approving(Effect.void), recorded);

      const [shown] = asked;
      assert.deepStrictEqual(sent, [shown!.appCall!.arguments]);
      assert.strictEqual(JSON.stringify(sent[0]), JSON.stringify(given));
      assert.deepStrictEqual(shown!.appCall!.askers, [
        { id: BotId.make("hugo"), name: "Hugo", allowed: true },
        { id: BotId.make("juno"), name: "Juno", allowed: false },
      ]);
      assert.deepStrictEqual(shown!.appCall!.bot, { id: BotId.make("plume"), name: "Plume" });
      assert.deepStrictEqual(shown!.appCall!.account, { label: null, number: 2 });
      assert.include(shown!.message, "ca_gmail_2");

      // A no sends nothing.
      assert.strictEqual(
        yield* refusal(
          call("thread-plume", "apps_call", request).pipe(
            approving(Effect.void, "decline"),
            recorded,
          ),
        ),
        "capability_denied",
      );
      assert.strictEqual(sent.length, 1);
    }).pipe(Effect.provide(Layer.merge(services, McpProviderSessions.layer))),
  );

  it.effect("makes no approved call once apps were turned off while the person decided", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, traced } = yield* setup;
      const settings = yield* ServerSettings.ServerSettingsService;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      yield* call("thread-hugo", "apps_call", send).pipe(approving(Effect.void));
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_SEND_EMAIL", access: "write" }]);

      const turnOff = Effect.orDie(settings.updateSettings({ appsEnabled: false }));
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", send).pipe(approving(turnOff))),
        "capability_denied",
      );
      assert.strictEqual(executed.length, 1);
      assert.deepStrictEqual((yield* traced).map((row) => row.result).sort(), ["ok", "refused"]);
    }).pipe(Effect.provide(services)),
  );

  /** Remembers each card a person was shown, on top of a thread's own session. */
  const recording = (asked: Array<McpProviderSessions.YunooApprovalRequest>) =>
    Effect.provideServiceEffect(
      McpClientInput.McpClientInput,
      Effect.gen(function* () {
        const sessions = yield* McpProviderSessions.McpProviderSessions;
        return {
          request: yield* Ref.make<McpSchema.InputRequired | undefined>(undefined),
          sessions: {
            ...sessions,
            recordApprovalRequest: (threadId, request) => {
              asked.push(request);
              return sessions.recordApprovalRequest(threadId, request);
            },
          } satisfies McpProviderSessions.McpProviderSessions["Service"],
        };
      }),
    );
  const set = (change: Partial<typeof composio>) =>
    Effect.sync(() => void Object.assign(composio, change));
  const [first, second] = ACCOUNTS;

  it.effect("sends from the account the card named when one is connected meanwhile", () =>
    Effect.gen(function* () {
      const { call, grant } = yield* setup;
      yield* grant("hugo", "ca_gmail_2", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      const asked: Array<McpProviderSessions.YunooApprovalRequest> = [];
      const added = {
        ...account("ca_gmail_0", "gmail", "connected"),
        createdAt: "2026-12-24T00:00:00.000Z",
      };
      const request = { ...send, account: "ca_gmail_2" };
      yield* call("thread-hugo", "apps_call", request).pipe(
        approving(set({ accounts: [added, ...ACCOUNTS] })),
        recording(asked),
      );
      // The new one takes the last number: the card's still names the same account.
      yield* call("thread-hugo", "apps_call", request).pipe(
        approving(Effect.void),
        recording(asked),
      );
      assert.deepStrictEqual(
        asked.map(({ appCall }) => appCall!.account),
        [
          { label: null, number: 2 },
          { label: null, number: 2 },
        ],
      );
      assert.strictEqual(executed.length, 2);
      assert.deepStrictEqual(told, []);
    }).pipe(Effect.provide(Layer.merge(services, McpProviderSessions.layer))),
  );

  it.effect("sends nothing when an account removed meanwhile renames the card's", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, traced } = yield* setup;
      yield* grant("hugo", "ca_gmail_2", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      const asked: Array<McpProviderSessions.YunooApprovalRequest> = [];
      const request = { ...send, account: "ca_gmail_2" };
      assert.strictEqual(
        yield* refusal(
          call("thread-hugo", "apps_call", request).pipe(
            approving(set({ accounts: [second!] })),
            recording(asked),
          ),
        ),
        "capability_denied",
      );
      assert.deepStrictEqual(executed, []);
      assert.deepStrictEqual(told, ["thread-hugo"]);
      assert.deepStrictEqual(
        (yield* traced).map((row) => row.result),
        ["refused"],
      );
      // Asked again, the person sees the account as it is named now.
      yield* call("thread-hugo", "apps_call", request).pipe(
        approving(Effect.void),
        recording(asked),
      );
      assert.deepStrictEqual(
        asked.map(({ appCall }) => appCall!.account),
        [{ label: null, number: 2 }, { label: null }],
      );
      assert.strictEqual(executed.length, 1);
    }).pipe(Effect.provide(Layer.merge(services, McpProviderSessions.layer))),
  );

  it.effect("sends nothing when the card's account was connected again meanwhile", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, traced, access } = yield* setup;
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      const again = {
        ...account("ca_gmail_new", "gmail", "connected"),
        createdAt: "2026-12-24T00:00:00.000Z",
      };
      const lists = {
        "both are listed": [again, ...ACCOUNTS],
        "the former one is gone": [again, second!],
      };
      for (const [when, accounts] of Object.entries(lists)) {
        yield* set({ accounts: ACCOUNTS });
        yield* grant("hugo", "ca_gmail_1", "write");
        const reconnected = Effect.andThen(
          Effect.orDie(access.move("ca_gmail_1", "ca_gmail_new")),
          set({ accounts }),
        );
        assert.strictEqual(
          yield* refusal(call("thread-hugo", "apps_call", send).pipe(approving(reconnected))),
          "capability_denied",
          when,
        );
        assert.deepStrictEqual(executed, [], when);
      }
      assert.deepStrictEqual(
        (yield* traced).map((row) => row.result),
        ["refused", "refused"],
      );
      // The bot has it on the new one, where the person is asked anew.
      yield* call("thread-hugo", "apps_call", { ...send, account: "ca_gmail_new" }).pipe(
        approving(Effect.void),
      );
      assert.strictEqual(executed.length, 1);
    }).pipe(Effect.provide(services)),
  );

  it.effect("sends nothing when the account is connected again as the session opens", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, access } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      http.during.set(OPEN_SESSION, Effect.orDie(access.move("ca_gmail_1", "ca_gmail_new")));
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", send).pipe(approving(Effect.void))),
        "capability_denied",
      );
      assert.include(http.requests, OPEN_SESSION);
      assert.notInclude(http.requests, SEND_TOOL);
    }).pipe(Effect.provide(servicesOverHttp)),
  );

  it.effect("sends nothing once anything the card showed has changed", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, bots, access } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      yield* grant("juno", "ca_gmail_1", "write");
      const start = Effect.gen(function* () {
        yield* set({ accounts: ACCOUNTS, appName: "Gmail", toolTitle: "GMAIL_SEND_EMAIL" });
        yield* Effect.orDie(access.set(BotId.make("juno"), "ca_gmail_1", "write"));
        yield* Effect.orDie(bots.update({ id: BotId.make("juno"), name: "Juno" }));
        yield* Effect.orDie(bots.update({ id: BotId.make("hugo"), name: "Hugo" }));
        thread("thread-plume", "plume");
        thread("thread-juno", "juno");
        thread("thread-hugo", "hugo", {
          runtimeMode: "approval-required",
          spawnedBy: "thread-juno",
        });
        told.length = 0;
        executed.length = 0;
      });
      const allowed = (meanwhile: Effect.Effect<unknown>) =>
        call("thread-hugo", "apps_call", send).pipe(approving(meanwhile));
      yield* start;
      yield* allowed(Effect.void);
      assert.strictEqual(executed.length, 1);

      const changes: Record<string, Effect.Effect<unknown>> = {
        "the account's name": set({ accounts: [{ ...first!, label: "pro" }, second!] }),
        "whether the account is certain": set({ accounts: [first!] }),
        "the app": set({ appName: "Another app" }),
        "the tool": set({ toolTitle: "Delete everything" }),
        "the bot": Effect.orDie(bots.update({ id: BotId.make("hugo"), name: "Victor" })),
        "a bot that asked": Effect.orDie(bots.update({ id: BotId.make("juno"), name: "June" })),
        "the right of a bot that asked": Effect.orDie(
          access.set(BotId.make("juno"), "ca_gmail_1", "none"),
        ),
        "the bots that asked": Effect.sync(() =>
          thread("thread-juno", "juno", { spawnedBy: "thread-plume" }),
        ),
      };
      for (const [what, change] of Object.entries(changes)) {
        yield* start;
        assert.strictEqual(yield* refusal(allowed(change)), "capability_denied", what);
        assert.deepStrictEqual(executed, [], what);
        assert.deepStrictEqual(told, ["thread-hugo"], what);
      }
    }).pipe(Effect.provide(services)),
  );

  it.effect("names the bots behind a delegated task, and asks again once one more is", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, traced } = yield* setup;
      const sql = yield* SqlClient.SqlClient;
      yield* grant("plume", "ca_gmail_1", "write");
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo");
      thread("thread-juno", "juno");
      thread("thread-task", "plume", { delegatedBy: "thread-juno" });
      // Hugo writes to the thread that delegated the task: he is behind it too from then on.
      const hugoWrites = Effect.orDie(sql`
        INSERT INTO bot_messages (message_id, exchange_id, type, from_bot_id, from_thread_id,
          to_bot_id, to_thread_id, subject, body, links_json, status, created_at)
        VALUES ('m1', 'm1', 'ask', 'hugo', 'thread-hugo', 'juno', 'thread-juno', 'Send it',
          '', '[]', 'delivered', '2026-12-23T00:00:00.000Z')
      `);
      const asked: Array<McpProviderSessions.YunooApprovalRequest> = [];
      const allowed = (meanwhile: Effect.Effect<unknown>) =>
        call("thread-task", "apps_call", send).pipe(approving(meanwhile), recording(asked));
      assert.strictEqual(yield* refusal(allowed(hugoWrites)), "capability_denied");
      assert.deepStrictEqual(executed, []);
      assert.deepStrictEqual(told, ["thread-task"]);

      yield* allowed(Effect.void);
      const juno = { id: BotId.make("juno"), name: "Juno", allowed: false };
      const hugo = { id: BotId.make("hugo"), name: "Hugo", allowed: true };
      assert.deepStrictEqual(
        asked.map(({ appCall }) => appCall!.askers),
        [[juno], [juno, hugo]],
      );
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_SEND_EMAIL", access: "write" }]);
      assert.deepStrictEqual((yield* traced).map((row) => row.result).sort(), ["ok", "refused"]);
    }).pipe(Effect.provide(Layer.merge(services, McpProviderSessions.layer))),
  );

  it.effect("reads the card again once the session is open, right before the tool is sent", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, bots } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      http.during.set(
        OPEN_SESSION,
        Effect.orDie(bots.update({ id: BotId.make("hugo"), name: "Victor" })),
      );
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", send).pipe(approving(Effect.void))),
        "capability_denied",
      );
      assert.notInclude(http.requests, SEND_TOOL);
      assert.deepStrictEqual(told, ["thread-hugo"]);
    }).pipe(Effect.provide(servicesOverHttp)),
  );

  it.effect("takes a yes brought by a later call only for the card it was given for", () =>
    Effect.gen(function* () {
      const { call, grant } = yield* setup;
      yield* grant("hugo", "ca_gmail_2", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      const request = { ...send, account: "ca_gmail_2" };
      /** One call of a client with no session: what it brings, and the request it leaves with. */
      const calling = (
        brings: Partial<
          Pick<McpSchema.McpRequestContext["Service"], "inputResponses" | "requestState">
        >,
      ) =>
        Effect.gen(function* () {
          const left = yield* Ref.make<McpSchema.InputRequired | undefined>(undefined);
          const result = yield* call("thread-hugo", "apps_call", request).pipe(
            Effect.provideService(McpClientInput.McpClientInput, { request: left }),
            Effect.provideService(McpSchema.McpRequestContext, {
              clientId: 1,
              protocolVersion: "2025-11-25",
              clientCapabilities: takesForms,
              ...brings,
            }),
            Effect.match({ onFailure: () => "refused", onSuccess: () => "sent" }),
          );
          return { result, state: (yield* Ref.get(left))?.requestState };
        });
      const yes = (state: string | undefined) =>
        calling({ inputResponses: { "app-call": { action: "accept" } }, requestState: state! });

      const asked = yield* calling({});
      assert.isDefined(asked.state);
      yield* set({ accounts: [second!] });
      const late = yield* yes(asked.state);
      assert.deepStrictEqual(late, { result: "refused", state: undefined });
      assert.deepStrictEqual(executed, []);
      assert.deepStrictEqual(told, ["thread-hugo"]);

      const again = yield* calling({});
      assert.notStrictEqual(again.state, asked.state);
      yield* yes(again.state);
      assert.strictEqual(executed.length, 1);
    }).pipe(Effect.provide(services)),
  );

  it.effect("drops a deleted bot's rights: one remade under its name starts with nothing", () =>
    Effect.gen(function* () {
      const { grant, bots, access } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      assert.strictEqual((yield* access.of(BotId.make("hugo"))).size, 1);
      yield* bots.remove(BotId.make("hugo"));
      assert.strictEqual((yield* access.of(BotId.make("hugo"))).size, 0);
      yield* bots.create({ name: "Hugo" });
      assert.strictEqual((yield* access.of(BotId.make("hugo"))).size, 0);

      // Even when its removal went unseen: the folder gone and made again behind the server's back.
      yield* grant("hugo", "ca_gmail_1", "write");
      const { botsDir } = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      yield* (yield* FileSystem.FileSystem).remove(path.join(botsDir, "hugo"), { recursive: true });
      yield* TestClock.adjust("1 second");
      yield* bots.create({ name: "Hugo" });
      assert.strictEqual((yield* access.of(BotId.make("hugo"))).size, 0);
    }).pipe(Effect.provide(services)),
  );
});
