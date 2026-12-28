// A bot prepares automations; only the owner publishes, turns on, resumes or deletes one. A bot's
// thread holds two credentials: the token of its MCP session, and, when it is an outside agent, an
// MCP client session. Neither may reach the RPC that changes an automation.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  WS_METHODS,
} from "@yunoo/contracts";
import { NodeHttpServer } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpServerRequest } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";

const CHANGES = [
  WS_METHODS.automationsCreate,
  WS_METHODS.automationsUpdateDraft,
  WS_METHODS.automationsRestartDraft,
  WS_METHODS.automationsPublish,
  WS_METHODS.automationsSetEnabled,
  WS_METHODS.automationsPauseAll,
  WS_METHODS.automationsResumeAll,
  WS_METHODS.automationsDelete,
  WS_METHODS.automationsRunNow,
  WS_METHODS.automationsAnswer,
  WS_METHODS.automationsStepToFix,
  WS_METHODS.automationsFixItem,
  WS_METHODS.automationsFixStep,
  WS_METHODS.automationsInboxDone,
  WS_METHODS.automationsHook,
  WS_METHODS.automationsRotateHook,
  WS_METHODS.automationsSetHookKey,
  WS_METHODS.automationsWaitForCall,
  WS_METHODS.automationsKeepExample,
  WS_METHODS.automationsApplyProposal,
  WS_METHODS.automationsKeepProposal,
  WS_METHODS.automationsRefuseProposal,
  WS_METHODS.automationsAskBot,
];

/** What reaches past this server: only who may give access to it. */
const OPENS = [WS_METHODS.automationsSetHookInternet];

/** What only reads, which is not kept from a client that may only read. */
const READS = [
  WS_METHODS.automationsList,
  /** What goes on once they run again: names the list gives to the same clients, and counts. */
  WS_METHODS.automationsHeld,
  WS_METHODS.automationsGet,
  WS_METHODS.automationsPublishLoss,
  WS_METHODS.automationsNames,
  WS_METHODS.automationsExamples,
  WS_METHODS.automationsInboxSubscribe,
  WS_METHODS.automationsInternetSubscribe,
  WS_METHODS.automationsEvents,
  WS_METHODS.automationsHistory,
  WS_METHODS.automationsRun,
  WS_METHODS.automationsSubscribeProposals,
  WS_METHODS.automationsGetProposal,
  /** It writes nothing, but reads the services as the owner does. */
  WS_METHODS.automationsTry,
];

const bearer = (token: string) =>
  HttpServerRequest.fromWeb(
    new Request("http://127.0.0.1/api/rpc", { headers: { authorization: `Bearer ${token}` } }),
  );

const layerAuth = Layer.mergeAll(EnvironmentAuth.layer, McpSessionRegistry.layer).pipe(
  Layer.provideMerge(
    Layer.mock(ServerEnvironment.ServerEnvironment)({
      getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-automations-test")),
    }),
  ),
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ManagedPolicy.layerTest()),
  Layer.provideMerge(ServerEnvironment.layerIdentity),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-automations-auth-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  Layer.provideMerge(NodeHttpServer.layerTest),
);

describe("what a bot can do to an automation", () => {
  it("asks at least what a scheduled task asks to change one", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.scheduledTasksUpsert)).toBe(
      AuthOrchestrationOperateScope,
    );
    for (const method of CHANGES) {
      expect(requiredScopeForRpcMethod(method), method).toBe(AuthOrchestrationOperateScope);
    }
    for (const method of OPENS) {
      expect(requiredScopeForRpcMethod(method), method).toBe(AuthAccessWriteScope);
    }
  });

  it("knows every method of the automations as a read or a change", () => {
    const methods = Object.values(WS_METHODS).filter((method) => method.startsWith("automations."));
    expect(methods.toSorted()).toEqual([...CHANGES, ...OPENS, ...READS].toSorted());
  });

  it.effect("refuses a thread's credentials outside /mcp, so no RPC reaches the automations", () =>
    Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const registry = yield* McpSessionRegistry.McpSessionRegistry;
      const issued = yield* registry.issue({
        threadId: ThreadId.make("thread-of-a-bot"),
        providerInstanceId: ProviderInstanceId.make("codex"),
      });
      const threadToken = issued.config.authorizationHeader.slice("Bearer ".length);
      const outside = yield* auth.issueMcpClientSession({
        label: "An outside agent",
        access: "full-access",
        peerLink: false,
        client: { deviceType: "bot" },
      });
      for (const token of [threadToken, outside.token]) {
        const refused = yield* Effect.flip(auth.authenticateHttpRequest(bearer(token)));
        expect(refused._tag).toBe("ServerAuthInvalidCredentialError");
      }
    }).pipe(Effect.scoped, Effect.provide(layerAuth)),
  );

  it.effect("gives no MCP tool to publish, turn on, resume or delete an automation", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = path.join(import.meta.dirname, "..", "mcp", "toolkits");
      const names: Array<string> = [];
      for (const toolkit of yield* fileSystem.readDirectory(folder)) {
        const file = path.join(folder, toolkit, "tools.ts");
        if (toolkit.includes(".") || !(yield* fileSystem.exists(file))) continue;
        const source = yield* fileSystem.readFileString(file);
        names.push(...[...source.matchAll(/Tool\.make\(\s*"([^"]+)"/g)].map((match) => match[1]!));
      }
      expect(names.length).toBeGreaterThan(10);
      expect(
        names.filter((name) =>
          /automation.*(publish|activ|enable|resume|delete|apply)/i.test(name),
        ),
      ).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
