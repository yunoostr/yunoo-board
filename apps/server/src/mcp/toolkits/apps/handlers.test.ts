// @effect-diagnostics nodeBuiltinImport:off
import * as NodeUtil from "node:util";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type AppAccess,
  type AppCallReason,
  BotId,
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type OrchestratorMcpFailure,
  ProviderInstanceId,
  type RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import { McpSchema, type Tool } from "effect/ai";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import * as BotMail from "../../../bots/BotMail.ts";
import * as Bots from "../../../bots/Bots.ts";
import * as AppCalls from "../../../composio/AppCalls.ts";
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
  paused: false,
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
  /** Answers other than the usual ones, with their status. */
  answers: new Map<string, readonly [status: number, body: object]>(),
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
          const usual = HTTP_ANSWERS.get(route);
          const [status, body] =
            http.answers.get(route) ?? ([usual === undefined ? 404 : 200, usual ?? {}] as const);
          return Effect.as(
            http.during.get(route) ?? Effect.void,
            HttpClientResponse.fromWeb(request, Response.json(body, { status })),
          );
        }),
      ),
      Layer.mock(ComposioKeyStore.ComposioKeyStore)({
        read: Effect.succeedSome("fake-composio-key"),
        remove: Effect.void,
      }),
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-1")),
      }),
    ),
  ),
);

// The real bots, rights and bot mail on a database in memory; Composio and threads are fakes.
const rightsAndBots = Layer.mergeAll(BotAppAccess.layer, AppCalls.layer, BotMail.layer).pipe(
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
      isPaused: Effect.sync(() => composio.paused),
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
        Effect.as(input.stillAllowed, { data: { ok: true }, failed: false }).pipe(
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
  composio.paused = false;
  told.length = 0;
  http.requests.length = 0;
  http.during.clear();
  http.answers.clear();
  const bots = yield* Bots.Bots;
  const access = yield* BotAppAccess.BotAppAccess;
  const calls = yield* AppCalls.AppCalls;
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
  /** What a person reads of each call, the latest first. */
  const lines = Effect.map(calls.history({}), (page) => page.calls);
  /** The lines since the last time, then forgotten. */
  const outcome = Effect.gen(function* () {
    const found = (yield* lines).map(({ result, reason }) =>
      reason === undefined ? result : `${result}: ${reason}`,
    );
    yield* calls.clear;
    return found;
  });
  return { call, refusal, grant, traced, bots, access, calls, lines, outcome };
});

const send = {
  account: "ca_gmail_1",
  tool: "GMAIL_SEND_EMAIL",
  arguments: { to: "x", subject: "Hi" },
};
const fetch = { account: "ca_gmail_1", tool: "GMAIL_FETCH_EMAILS", arguments: {} };

type AnyCall = Record<"account" | "tool", string> & {
  readonly arguments: Record<string, Schema.Json>;
};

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
      assert.deepStrictEqual((yield* traced).map((row) => row.tool).sort(), [
        "GMAIL_SEND_EMAIL",
        null,
        null,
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
      const { call, refusal, grant, lines, access } = yield* setup;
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
      // The same refusal twice within the hour: one line that counts both.
      assert.deepStrictEqual(
        (yield* lines).map((line) => [line.result, line.reason, line.times]),
        [["refused", "no-access", 2]],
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

  it.effect("leaves one line with its reason for each call it refuses", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, access, calls, lines } = yield* setup;
      const settings = yield* ServerSettings.ServerSettingsService;
      const supervised = Effect.sync(() =>
        thread("thread-hugo", "hugo", { runtimeMode: "approval-required" }),
      );
      const words = "x".repeat(200_000);
      const refused: ReadonlyArray<
        readonly [
          reason: AppCallReason,
          request: typeof send | typeof fetch,
          before: Effect.Effect<unknown>,
          threadId?: string,
        ]
      > = [
        ["no-access", { ...fetch, account: "ca_gmail_2" }, Effect.void],
        ["no-access", { ...fetch, account: "ca_made_up" }, Effect.void],
        ["not-connected", { ...fetch, account: "ca_notion_1" }, Effect.void],
        ["read-only", send, Effect.orDie(access.set(BotId.make("hugo"), "ca_gmail_1", "read"))],
        ["unknown-tool", { ...fetch, tool: "GMAIL_MADE_UP" }, Effect.void],
        ["not-approved", send, supervised],
        ["too-long", { ...send, arguments: { to: "x", subject: words } }, supervised],
        ["unknown-origin", fetch, Effect.void, "thread-lost"],
        ["off", fetch, Effect.orDie(settings.updateSettings({ appsEnabled: false }))],
        ["cut", fetch, Effect.orDie(calls.cut)],
      ];
      for (const [reason, request, before, threadId = "thread-hugo"] of refused) {
        yield* settings.updateSettings({ appsEnabled: true });
        yield* grant("hugo", "ca_gmail_1", "write");
        yield* grant("hugo", "ca_notion_1", "write");
        thread("thread-hugo", "hugo");
        thread("thread-lost", "hugo", { spawnedBy: "thread-gone" });
        yield* before;
        yield* calls.clear;
        assert.strictEqual(
          yield* refusal(call(threadId, "apps_call", request)),
          "capability_denied",
          reason,
        );
        const [line, ...more] = yield* lines;
        assert.deepStrictEqual(more, [], reason);
        assert.deepStrictEqual([line?.result, line?.reason], ["refused", reason]);
        // An account it has no right on is named when it is one of this server's, and only then.
        assert.strictEqual(
          line?.accountId,
          request.account === "ca_made_up" ? null : request.account,
        );
        assert.strictEqual(
          line?.tool === null,
          !["read-only", "not-approved", "too-long"].includes(reason),
          reason,
        );
      }
      assert.deepStrictEqual(executed, []);
    }).pipe(Effect.provide(services)),
  );

  it.effect("keeps a call that waits for a person in the history until it is answered", () =>
    Effect.gen(function* () {
      const { call, grant, lines, outcome } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      const waiting: Array<string | undefined> = [];
      const look = Effect.map(
        Effect.orDie(lines),
        (found) => void waiting.push(...found.map((line) => line.reason)),
      );
      yield* call("thread-hugo", "apps_call", send).pipe(approving(look));
      assert.deepStrictEqual(waiting, ["asked"]);
      assert.deepStrictEqual(yield* outcome, ["ok"]);

      // The person never answers and the task is stopped: the line says it was asked.
      const shown = yield* Deferred.make<void>();
      const stopped = yield* call("thread-hugo", "apps_call", send).pipe(
        approving(Effect.andThen(Deferred.succeed(shown, undefined), Effect.never)),
        Effect.forkChild,
      );
      yield* Deferred.await(shown);
      yield* Fiber.interrupt(stopped);
      assert.deepStrictEqual(yield* outcome, ["refused: asked"]);
      assert.strictEqual(executed.length, 1);
    }).pipe(Effect.provide(services)),
  );

  it.effect("sends no call once the apps are cut, wherever the call was by then", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, calls, outcome } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-juno", "juno");
      yield* grant("juno", "ca_gmail_1", "write");
      const cut = Effect.orDie(calls.cut);
      const sends = () => http.requests.filter((route) => route === SEND_TOOL).length;
      const start = Effect.gen(function* () {
        http.during.clear();
        http.requests.length = 0;
        yield* calls.restore;
      });

      thread("thread-hugo", "hugo");
      // A thread another bot delegated, as a step of its work is.
      thread("thread-step", "hugo", { delegatedBy: "thread-juno" });
      for (const [threadId, route, request] of [
        // Read once, then kept.
        ["thread-hugo", "GET /tools", send],
        ...["thread-hugo", "thread-step"].flatMap((id) =>
          [READ_ACCOUNT, OPEN_SESSION].flatMap((at) => [
            [id, at, fetch] as const,
            [id, at, send] as const,
          ]),
        ),
      ] as const) {
        yield* start;
        http.during.set(route, cut);
        const said = yield* Effect.flip(call(threadId, "apps_call", request));
        assert.include(said.message, "The user cut every app");
        assert.strictEqual(sends(), 0, route);
        assert.deepStrictEqual(yield* outcome, ["refused: cut"]);
      }

      // While a person decides: their yes sends nothing.
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      yield* start;
      assert.strictEqual(
        yield* refusal(call("thread-hugo", "apps_call", send).pipe(approving(cut))),
        "capability_denied",
      );
      assert.strictEqual(sends(), 0);
      assert.deepStrictEqual(yield* outcome, ["refused: cut"]);

      // One that already left ends as it ends; the next one does not leave.
      thread("thread-hugo", "hugo");
      yield* start;
      http.during.set(SEND_TOOL, cut);
      yield* call("thread-hugo", "apps_call", send);
      assert.deepStrictEqual(yield* outcome, ["ok"]);
      yield* refusal(call("thread-hugo", "apps_call", send));
      assert.strictEqual(sends(), 1);

      // Back again: the rights were never touched.
      yield* start;
      yield* call("thread-hugo", "apps_call", send);
      assert.strictEqual(sends(), 1);
    }).pipe(Effect.provide(servicesOverHttp)),
  );

  it.effect("tells a call that failed from one the app refused and one that was stopped", () =>
    Effect.gen(function* () {
      const { call, refusal, grant, outcome } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo");
      const answering = (status: number, body: object) => {
        http.answers.set(SEND_TOOL, [status, body]);
        return call("thread-hugo", "apps_call", send);
      };
      const { result } = yield* answering(200, {
        data: {},
        successful: false,
        error: "No such label",
      });
      assert.include(JSON.stringify(result), "check there before you try again");
      assert.deepInclude(result as object, {
        failed: true,
        data: { error: "No such label", data: {} },
      });
      assert.deepStrictEqual(yield* outcome, ["failed"]);
      yield* refusal(answering(403, { error: { code: 4328, status: 403 } }));
      assert.deepStrictEqual(yield* outcome, ["refused: app-refused"]);
      // Once sent, an outage says nothing of what the app received.
      const outage = yield* Effect.flip(answering(503, { error: { code: 1, status: 503 } }));
      assert.include(outage.message, "check there before you try again");
      assert.deepStrictEqual(yield* outcome, ["failed"]);

      http.answers.clear();
      // A key taken away while the last check runs: nothing left, so the line says refused.
      const composio = yield* ComposioClient.ComposioClient;
      const access = yield* BotAppAccess.BotAppAccess;
      const { of } = access;
      const removing = BotAppAccess.BotAppAccess.of({
        ...access,
        // Once the session is open, the rights are read by the last check only.
        of: (botId) =>
          http.requests.includes(OPEN_SESSION)
            ? Effect.tap(of(botId), Effect.orDie(composio.forget))
            : of(botId),
      });
      http.requests.length = 0;
      yield* refusal(
        call("thread-hugo", "apps_call", send).pipe(
          Effect.provideService(BotAppAccess.BotAppAccess, removing),
        ),
      );
      assert.notInclude(http.requests, SEND_TOOL);
      assert.deepStrictEqual(yield* outcome, ["refused: changed"]);

      for (const [route, left] of [
        [OPEN_SESSION, "refused: stopped"],
        [SEND_TOOL, "unsure"],
      ] as const) {
        http.during.clear();
        const reached = yield* Deferred.make<void>();
        http.during.set(route, Effect.andThen(Deferred.succeed(reached, undefined), Effect.never));
        const running = yield* Effect.forkChild(call("thread-hugo", "apps_call", send));
        yield* Deferred.await(reached);
        yield* Fiber.interrupt(running);
        assert.deepStrictEqual(yield* outcome, [left]);
      }
    }).pipe(Effect.provide(servicesOverHttp)),
  );

  it.effect("says what a bot can do when the plan, the sign-in or Composio stops a call", () =>
    Effect.gen(function* () {
      const { call, grant, outcome } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo");
      const sends = () => http.requests.filter((route) => route === SEND_TOOL).length;
      const attempt = Effect.map(
        Effect.flip(call("thread-hugo", "apps_call", send)),
        (error) => error.message,
      );
      const error = (status: number, code = 0) => [status, { error: { code, status } }] as const;

      // Passing: it may try once more.
      http.answers.set(SEND_TOOL, error(429));
      assert.include(yield* attempt, "wait a minute, then try once more");
      assert.deepStrictEqual(yield* outcome, ["refused: busy"]);
      http.answers.set(SEND_TOOL, error(503));
      assert.notInclude(yield* attempt, "Composio plan");
      assert.deepStrictEqual(yield* outcome, ["failed"]);

      // The plan is used up: said once by Composio, then here, without asking it again.
      http.answers.set(SEND_TOOL, error(402, 5509));
      const paused = yield* attempt;
      assert.include(paused, "plan has no calls left");
      assert.include(paused, "Do not try again");
      const before = sends();
      assert.strictEqual(yield* attempt, paused);
      assert.strictEqual(sends(), before);
      assert.deepStrictEqual(yield* outcome, ["refused: paused", "refused: paused"]);
      assert.include((yield* call("thread-hugo", "apps_tools", {})).note ?? "", "no calls left");
      yield* TestClock.adjust("15 minutes");
      http.answers.clear();
      yield* call("thread-hugo", "apps_call", send);
      assert.isUndefined((yield* call("thread-hugo", "apps_tools", {})).note);
    }).pipe(Effect.provide(servicesOverHttp)),
  );

  it.effect("keeps the app's answer when its account is lost during a call", () =>
    Effect.gen(function* () {
      const { call, calls, grant, lines, outcome } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo");
      const sends = () => http.requests.filter((route) => route === SEND_TOOL).length;
      const again = "only the user can sign in again";
      const maybe = "may have done it all the same";
      const told = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.map(Effect.flip(effect), (error) => error.message);
      const account = (status: string) => {
        const now = { ...HTTP_ACCOUNT, status };
        http.answers.set(READ_ACCOUNT, [200, now]);
        http.answers.set("GET /connected_accounts", [200, { items: [now], next_cursor: null }]);
      };
      const losing = (status: number, body: object, lost: string) => {
        account("ACTIVE");
        http.answers.set(SEND_TOOL, [status, body]);
        http.during.set(
          SEND_TOOL,
          Effect.sync(() => account(lost)),
        );
        return call("thread-hugo", "apps_call", send);
      };

      const { result } = yield* losing(
        200,
        { data: { sent: 1 }, successful: false, error: "401" },
        "EXPIRED",
      );
      const { warning, ...answer } = result as { readonly warning: string };
      assert.deepInclude(answer, { failed: true, data: { error: "401", data: { sent: 1 } } });
      assert.include(warning, maybe);
      assert.include(warning, again);

      // The history says it left, and it counts as a call; what the bot tries next stays here.
      assert.include(yield* told(call("thread-hugo", "apps_call", send)), again);
      yield* told(call("thread-hugo", "apps_call", send));
      assert.strictEqual(sends(), 1);
      assert.deepStrictEqual(
        (yield* lines)
          .map(({ reason, result, times }) => ({ reason, result, times }))
          .toSorted((left, right) => left.times - right.times),
        [
          { reason: undefined, result: "failed", times: 1 },
          { reason: "not-connected", result: "refused", times: 2 },
        ],
      );
      assert.strictEqual(yield* calls.callsSince(0), 1);
      yield* outcome;

      // An error in place of an answer leaves the same doubt, whichever way the account was lost.
      for (const lost of ["EXPIRED", "REVOKED", "INACTIVE"]) {
        const said = yield* told(losing(400, { error: { code: 1, status: 400 } }, lost));
        assert.include(said, maybe);
        assert.include(said, again);
        assert.deepStrictEqual(yield* outcome, ["failed"]);
      }
      // Composio refused the tool itself: that one never reached the app.
      const refused = yield* told(losing(403, { error: { code: 4328, status: 403 } }, "EXPIRED"));
      assert.notInclude(refused, maybe);
      assert.include(refused, again);
      assert.deepStrictEqual(yield* outcome, ["refused: app-refused"]);
    }).pipe(Effect.provide(servicesOverHttp)),
  );

  it.effect("tells a bot which of its accounts to sign in again, and of no other's", () =>
    Effect.gen(function* () {
      const { call, grant } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "read");
      yield* grant("hugo", "ca_notion_1", "write");
      yield* grant("plume", "ca_gmail_1", "read");
      thread("thread-hugo", "hugo");
      thread("thread-plume", "plume");
      assert.include((yield* call("thread-hugo", "apps_tools", {})).note ?? "", "notion");
      assert.isUndefined((yield* call("thread-hugo", "apps_tools", { app: "gmail" })).note);
      assert.isUndefined((yield* call("thread-plume", "apps_tools", {})).note);
      const refused = yield* Effect.flip(
        call("thread-hugo", "apps_call", { ...fetch, account: "ca_notion_1" }),
      );
      assert.include(refused.message, "notion must be connected again");
    }).pipe(Effect.provide(services)),
  );

  it.effect("asks nobody to allow a call that a used-up plan would stop", () =>
    Effect.gen(function* () {
      const { call, grant, outcome } = yield* setup;
      yield* grant("hugo", "ca_gmail_1", "write");
      thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
      composio.paused = true;
      let asked = 0;
      const refused = yield* Effect.flip(
        call("thread-hugo", "apps_call", send).pipe(approving(Effect.sync(() => (asked += 1)))),
      );
      assert.include(refused.message, "plan has no calls left");
      assert.strictEqual(asked, 0);
      assert.deepStrictEqual(yield* outcome, ["refused: paused"]);
    }).pipe(Effect.provide(services)),
  );

  it.effect(
    "leaves nothing of what was written or read in the database, the logs or a trace",
    () => {
      const logged: Array<string> = [];
      const spans: Array<Tracer.NativeSpan> = [];
      const dump = (value: object) => NodeUtil.inspect(value, { depth: 12, maxStringLength: null });
      return Effect.gen(function* () {
        const { call, grant, calls } = yield* setup;
        const sql = yield* SqlClient.SqlClient;
        yield* grant("hugo", "ca_gmail_1", "write");
        thread("thread-hugo", "hugo");
        const written: AnyCall = {
          ...send,
          arguments: {
            recipient_email: "zebra-to@example.com",
            subject: "zebra-subject",
            body: "zebra-body",
            nested: { "zebra-key": ["zebra-nested"] },
          },
        };
        const attempt = (request: AnyCall) =>
          Effect.exit(call("thread-hugo", "apps_call", request));
        yield* attempt(written);
        for (const [status, body] of [
          [200, { data: { text: "zebra-answer" }, successful: true, error: null }],
          [200, { data: { text: "zebra-answer" }, successful: false, error: "zebra-error" }],
          [403, { error: { code: 4328, status: 403, message: "zebra-error" } }],
          [500, { error: { code: 1, status: 500, message: "zebra-error" } }],
        ] as const) {
          http.answers.set(SEND_TOOL, [status, body]);
          yield* attempt(written);
        }
        // What a bot makes up as an account or a tool can hold anything.
        yield* attempt({ ...written, account: "zebra-account" });
        yield* attempt({ ...written, tool: "zebra-tool" });
        thread("thread-hugo", "hugo", { runtimeMode: "approval-required" });
        yield* attempt(written);
        yield* call("thread-hugo", "apps_call", written).pipe(approving(Effect.void), Effect.exit);

        const tables = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table'
      `;
        const stored: Array<string> = [];
        for (const { name } of tables) {
          stored.push(dump(yield* sql`SELECT * FROM ${sql(name)}`));
        }
        assert.include(stored.join(), "GMAIL_SEND_EMAIL");
        assert.notInclude(stored.join().toLowerCase(), "zebra");

        // A database that fails is logged, still without it.
        yield* sql`DROP TABLE app_calls`;
        yield* attempt({ ...written, account: "zebra-account" });
        yield* attempt(written);
        yield* Effect.exit(calls.history({}));
        assert.include(logged.join(), "Could not note a refused app call.");
        assert.notInclude(logged.join().toLowerCase(), "zebra");
        assert.isTrue(spans.some((span) => span.name === "AppCalls.write"));
        // What the trace files keep of a span: how it failed, never what it returned.
        const traces = spans.map(({ name, attributes, events, status }) =>
          dump([
            name,
            [...attributes],
            events,
            status._tag === "Ended" && Exit.isFailure(status.exit)
              ? Cause.pretty(status.exit.cause)
              : "",
          ]),
        );
        assert.notInclude(traces.join().toLowerCase(), "zebra");
      }).pipe(
        Effect.provide(
          Layer.merge(
            servicesOverHttp,
            Logger.layer([
              Logger.make(({ message, cause }) => void logged.push(dump([message, cause]))),
            ]),
          ),
        ),
        Effect.withTracer(
          Tracer.make({
            span: (options) => {
              const span = new Tracer.NativeSpan(options);
              spans.push(span);
              return span;
            },
          }),
        ),
      );
    },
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
