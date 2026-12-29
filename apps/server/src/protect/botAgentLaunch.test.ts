import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CodexSettings, ProviderInstanceId, ProviderSessionId, ThreadId } from "@yunoo/contracts";
import { AgentScope } from "@yunoo/shared/AgentScope";
import * as ProviderEventLoggers from "@yunoo/provider-core/server/ProviderEventLoggers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ClaudeAdapterV2 from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import * as CodexAdapterV2 from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as PortScanner from "../preview/PortScanner.ts";
import * as BotAccount from "./BotAccount.ts";

const threadId = ThreadId.make("thread-protected-bot");
const providerSessionId = ProviderSessionId.make("session-protected-bot");

const codexSettings = Schema.decodeSync(CodexSettings)({
  binaryPath: "/nonexistent/owners/codex",
});

/** A machine where an agent would run as the owner, and the commands asked of it. */
const machine = (isProtected: boolean, commands: Array<string>) =>
  Layer.mergeAll(
    PortScanner.layerTest,
    Layer.mock(BotAccount.BotAccount)({
      bound: () => isProtected,
      runsAsOwner: () => !isProtected,
      release: () => {},
      launch: () => undefined,
    }),
    Layer.succeed(AgentScope, {
      ...AgentScope.defaultValue(),
      wrap: ({ command, args }) =>
        Effect.sync(() => {
          commands.push(command);
          return { command, args };
        }),
    }),
    Layer.succeed(
      ProviderEventLoggers.ProviderEventLoggers,
      ProviderEventLoggers.NoOpProviderEventLoggers,
    ),
    NodeServices.layer,
    NodeCrypto.layer,
  );

it.effect("never starts a protected bot's Claude Code from Providers, nor as the owner", () =>
  Effect.gen(function* () {
    const commands: Array<string> = [];
    const refused = yield* Effect.gen(function* () {
      const runner = yield* ClaudeAdapterV2.ClaudeAgentSdkQueryRunner;
      return yield* runner.open({
        threadId,
        providerSessionId,
        options: {
          model: "claude-sonnet-4-6",
          tools: [],
          permissionMode: "default",
          sessionId: "native-protected-bot",
          pathToClaudeCodeExecutable: "/home/owner/.local/bin/claude",
        },
      });
    }).pipe(
      Effect.flip,
      Effect.provide(ClaudeAdapterV2.layerQueryRunner.pipe(Layer.provide(machine(true, commands)))),
    );
    assert.deepStrictEqual(commands, [BotAccount.botsProgram("claudeAgent")]);
    assert.include(String(refused.cause), "would start as the owner");
  }),
);

it.effect("never starts a protected bot's Codex from Providers, nor as the owner", () =>
  Effect.gen(function* () {
    const open = (isProtected: boolean, commands: Array<string>) =>
      Effect.gen(function* () {
        const factory = yield* CodexAdapterV2.CodexAppServerClientFactory;
        return yield* factory.open({
          instanceId: ProviderInstanceId.make("codex"),
          threadId,
          providerSessionId,
          runtimePolicy: {
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd: null,
          },
          settings: codexSettings,
          environment: { PATH: "/usr/bin:/bin" },
        });
      }).pipe(
        Effect.scoped,
        Effect.flip,
        Effect.provide(
          CodexAdapterV2.layerAppServerClientFactory.pipe(
            Layer.provide(machine(isProtected, commands)),
          ),
        ),
      );
    const commands: Array<string> = [];
    const refused = yield* open(true, commands);
    assert.deepStrictEqual(commands, [BotAccount.botsProgram("codex")]);
    assert.include(String(refused.cause), "would start as the owner");
    // Without protection, the one Providers names.
    const owners: Array<string> = [];
    yield* open(false, owners);
    assert.deepStrictEqual(owners, ["/nonexistent/owners/codex"]);
  }),
);
