import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import {
  BotId,
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type OrchestratorMcpFailure,
  ProviderInstanceId,
  type RuntimeMode,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type { Tool } from "effect/ai";

import type * as BotAppAccess from "../../../composio/BotAppAccess.ts";
import * as BotAppAccessService from "../../../composio/BotAppAccess.ts";
import * as ComposioClient from "../../../composio/ComposioClient.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as AppsHandlers from "./handlers.ts";
import { AppsToolkit } from "./tools.ts";

const HUGO = BotId.make("hugo");
const JUNO = BotId.make("juno");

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

interface Scene {
  readonly threads: Record<string, Partial<OrchestrationV2ThreadShell> | null>;
  readonly rights: Record<string, Record<string, BotAppAccess.AppAccess>>;
}

const setup = (scene: Scene) => {
  const events: Array<string> = [];
  const calls: Array<{ readonly call: BotAppAccess.AppCall; result: string }> = [];
  const executed: Array<{ readonly tool: string; readonly access: string }> = [];
  const shell = (id: ThreadId): OrchestrationV2ThreadShell | null => {
    const overrides = scene.threads[id];
    return overrides === undefined || overrides === null
      ? null
      : { ...liveThreadShell(id), ...overrides };
  };
  const dependencies = Layer.mergeAll(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) => Effect.succeed(shell(id)),
    }),
    Layer.mock(ComposioClient.ComposioClient)({
      accounts: Effect.succeed({
        accounts: [
          account("ca_gmail_1", "gmail", "connected"),
          account("ca_gmail_2", "gmail", "connected"),
          account("ca_notion_1", "notion", "expired"),
        ],
        stale: false,
      }),
      tools: (app) =>
        Effect.succeed(
          app === "gmail"
            ? [tool("GMAIL_FETCH_EMAILS", "read"), tool("GMAIL_SEND_EMAIL", "write")]
            : [tool("NOTION_SEARCH_NOTION_PAGE", "read")],
        ),
      execute: (input) =>
        Effect.sync(() => {
          events.push("execute");
          executed.push({ tool: input.tool, access: input.access });
          return { ok: true };
        }),
    }),
    Layer.succeed(
      BotAppAccessService.BotAppAccess,
      BotAppAccessService.BotAppAccess.of({
        of: (botId) => Effect.succeed(new Map(Object.entries(scene.rights[botId] ?? {}))),
        set: () => Effect.void,
        begin: (call) =>
          Effect.sync(() => {
            events.push("begin");
            calls.push({ call, result: "pending" });
            return String(calls.length - 1);
          }),
        finish: (callId, result) =>
          Effect.sync(() => {
            calls[Number(callId)]!.result = result;
          }),
      }),
    ),
    NodeCrypto.layer,
  );
  return Effect.gen(function* () {
    const toolkit = yield* AppsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(AppsHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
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
        Effect.provide(dependencies),
      );
    return { call, events, calls, executed };
  });
};

/** The refusal's code, or the tag of anything else that failed. */
const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => ("code" in error ? error.code : error._tag)));

const bot = (botId: BotId, runtimeMode: RuntimeMode = "full-access") =>
  ({ botId, runtimeMode }) satisfies Partial<OrchestrationV2ThreadShell>;

describe("apps toolkit", () => {
  it.effect("shows a bot only its connected accounts and the tools its access allows", () =>
    Effect.gen(function* () {
      const { call } = yield* setup({
        threads: { "thread-hugo": bot(HUGO) },
        rights: { hugo: { ca_gmail_1: "read", ca_notion_1: "write" } },
      });
      const listed = yield* call("thread-hugo", "apps_tools", {});
      assert.deepStrictEqual(
        listed.accounts.map((entry) => [entry.account, entry.access]),
        [["ca_gmail_1", "read"]],
      );
      assert.deepStrictEqual(
        listed.tools.map((entry) => entry.name),
        ["GMAIL_FETCH_EMAILS"],
      );
    }),
  );

  it.effect("refuses a write on a read-only account and an account not given", () =>
    Effect.gen(function* () {
      const { call, calls, executed } = yield* setup({
        threads: { "thread-hugo": bot(HUGO) },
        rights: { hugo: { ca_gmail_1: "read" } },
      });
      const send = yield* refusal(
        call("thread-hugo", "apps_call", {
          account: "ca_gmail_1",
          tool: "GMAIL_SEND_EMAIL",
          arguments: { body: "x" },
        }),
      );
      assert.strictEqual(send, "capability_denied");
      const other = yield* refusal(
        call("thread-hugo", "apps_call", {
          account: "ca_gmail_2",
          tool: "GMAIL_FETCH_EMAILS",
          arguments: {},
        }),
      );
      assert.strictEqual(other, "capability_denied");
      // A guessed name is refused too.
      const guessed = yield* refusal(
        call("thread-hugo", "apps_call", {
          account: "ca_gmail_1",
          tool: "COMPOSIO_REMOTE_BASH_TOOL",
          arguments: {},
        }),
      );
      assert.strictEqual(guessed, "capability_denied");
      assert.deepStrictEqual(executed, []);
      assert.deepStrictEqual(
        calls.map((entry) => [entry.call.tool, entry.result]),
        [
          ["GMAIL_SEND_EMAIL", "refused"],
          ["COMPOSIO_REMOTE_BASH_TOOL", "refused"],
        ],
      );
    }),
  );

  it.effect("traces a call before making it, with a label that names no address", () =>
    Effect.gen(function* () {
      const { call, events, calls, executed } = yield* setup({
        threads: { "thread-hugo": bot(HUGO) },
        rights: { hugo: { ca_gmail_1: "read" } },
      });
      const result = yield* call("thread-hugo", "apps_call", {
        account: "ca_gmail_1",
        tool: "GMAIL_FETCH_EMAILS",
        arguments: { query: "facture Cyclo Pro from:someone@example.com" },
      });
      assert.deepStrictEqual(result.result, { ok: true });
      assert.deepStrictEqual(events, ["begin", "execute"]);
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_FETCH_EMAILS", access: "read" }]);
      assert.strictEqual(calls[0]?.call.label, "facture Cyclo Pro …");
      assert.strictEqual(calls[0]?.result, "ok");
    }),
  );

  it.effect("gives a thread no more than every bot up the chain that opened it", () =>
    Effect.gen(function* () {
      const { call, executed } = yield* setup({
        threads: {
          "thread-juno": bot(JUNO),
          "thread-hugo": { ...bot(HUGO), spawnedBy: { threadId: ThreadId.make("thread-juno") } },
          "thread-lost": { ...bot(HUGO), spawnedBy: { threadId: ThreadId.make("thread-gone") } },
          "thread-none": {},
        },
        rights: { hugo: { ca_gmail_1: "write" }, juno: { ca_gmail_1: "read" } },
      });
      // Juno only reads: the thread Juno opened for Hugo only reads too.
      const listed = yield* call("thread-hugo", "apps_tools", {});
      assert.deepStrictEqual(
        listed.accounts.map((entry) => entry.access),
        ["read"],
      );
      yield* call("thread-hugo", "apps_call", {
        account: "ca_gmail_1",
        tool: "GMAIL_FETCH_EMAILS",
        arguments: {},
      });
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_FETCH_EMAILS", access: "read" }]);
      // Origin lost, or no bot: nothing.
      assert.deepStrictEqual((yield* call("thread-lost", "apps_tools", {})).accounts, []);
      const none = yield* refusal(call("thread-none", "apps_tools", {}));
      assert.strictEqual(none, "capability_denied");
    }),
  );

  it.effect("lets a supervised bot write only with the person's approval", () =>
    Effect.gen(function* () {
      const { call, executed, calls } = yield* setup({
        threads: { "thread-hugo": bot(HUGO, "approval-required") },
        rights: { hugo: { ca_gmail_1: "write" } },
      });
      // No client here to ask: the write does not happen.
      const refused = yield* refusal(
        call("thread-hugo", "apps_call", {
          account: "ca_gmail_1",
          tool: "GMAIL_SEND_EMAIL",
          arguments: {},
        }),
      );
      assert.strictEqual(refused, "capability_denied");
      assert.deepStrictEqual(executed, []);
      assert.deepStrictEqual(
        calls.map((entry) => entry.result),
        ["refused"],
      );
      // Reading needs no approval.
      yield* call("thread-hugo", "apps_call", {
        account: "ca_gmail_1",
        tool: "GMAIL_FETCH_EMAILS",
        arguments: {},
      });
      assert.deepStrictEqual(executed, [{ tool: "GMAIL_FETCH_EMAILS", access: "write" }]);
    }),
  );
});
