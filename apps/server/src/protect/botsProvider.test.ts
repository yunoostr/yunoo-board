import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ClaudeSettings,
  CodexSettings,
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  type ModelSelection,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderThread,
  ProjectId,
  type ResolvedProviderInstanceEnvironment,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  resolveIdleCompaction,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as ProviderEventLoggers from "@yunoo/provider-core/server/ProviderEventLoggers";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ClaudeAdapterV2 from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import * as CodexAdapterV2 from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as PortScanner from "../preview/PortScanner.ts";
import * as AgentScopeLive from "../process/agentScope.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as BotAccount from "./BotAccount.ts";
import { botsSettings } from "./botsProvider.ts";

const decodeClaudeSettings = Schema.decodeSync(ClaudeSettings);

/** In every setting of the owner's below, so any of them that gets through shows. */
const OWNERS = "owners-own";
const threadId = ThreadId.make("thread-protected-bot");
const providerSessionId = ProviderSessionId.make("session-protected-bot");
const botsFolder = "/var/lib/yunoo-bots/work/p1-abc-tasks/t1";
const policy = (isProtected: boolean) =>
  ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
    runtimeMode: "auto-accept-edits",
    interactionMode: "default",
    cwd: isProtected ? botsFolder : "/",
  });
const environment: ResolvedProviderInstanceEnvironment = [
  { name: "ANTHROPIC_MODEL", value: OWNERS, sensitive: false },
  { name: "RUST_LOG", value: OWNERS, sensitive: false },
  { name: "SOME_SECRET", value: OWNERS, sensitive: true },
  { name: "YUNOO_CODEX_LAUNCH_ARGS", value: `-c model_provider=${OWNERS}`, sensitive: false },
];

/**
 * Stands for sudo and for the owner's own agent: writes to the pipe `call` its command line, its
 * variables, what comes on the launch's descriptor and, for two seconds, on its input.
 */
const RECORDER = `#!/bin/sh
{
  printf '%s\\n' "$0" "$@"
  env
  case "$0" in */sudo) cat <&5 ;; esac
  timeout 2 cat
} >"$(dirname "$0")/../call" 2>/dev/null
exec sleep 30
`;

/** All that reaches the agent `open` starts, with the owner's program or as a protected bot. */
const callOf = Effect.fn("callOf")(function* <E, R>(
  isProtected: boolean,
  open: (binaryPath: string, folder: string) => Effect.Effect<never, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-provider-" });
  const owners = path.join(root, OWNERS);
  for (const program of [path.join(root, "bin", "sudo"), path.join(owners, "agent")]) {
    yield* fs.makeDirectory(path.dirname(program), { recursive: true });
    yield* fs.writeFileString(program, RECORDER, { mode: 0o755 });
  }
  const call = path.join(root, "call");
  yield* (yield* ChildProcessSpawner.ChildProcessSpawner).exitCode(
    ChildProcess.make("mkfifo", [call]),
  );
  const host = Layer.mergeAll(
    Layer.succeed(HostProcess.Platform, "linux"),
    Layer.succeed(HostProcess.HomeDirectory, root),
    Layer.succeed(HostProcess.Environment, {
      PATH: `${path.join(root, "bin")}:/usr/bin:/bin`,
      HOME: root,
      YUNOO_CODEX_LAUNCH_ARGS: `-c model_provider=${OWNERS}`,
    }),
  );
  const config = Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-protect-" }));
  // Every check of the account's passes.
  const runner = Layer.mock(ProcessRunner.ProcessRunner)({
    run: () =>
      Effect.succeed({
        stdout: "",
        stderr: "",
        code: ChildProcessSpawner.ExitCode(0),
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      }),
  });
  const account = Layer.effect(
    BotAccount.BotAccount,
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(stateDir, { recursive: true });
      if (isProtected) {
        yield* fs.writeFileString(
          path.join(stateDir, BotAccount.PROTECT_FILE),
          BotAccount.protectStateJson({
            account: "yunoo-bots",
            owner: "anna",
            systemd: false,
            since: "2026-12-29T00:00:00.000Z",
          }),
        );
      }
      return yield* BotAccount.make;
    }),
  ).pipe(Layer.provide(runner));
  const layer = Layer.mergeAll(
    ClaudeAdapterV2.layerQueryRunner,
    CodexAdapterV2.layerAppServerClientFactory,
    IdAllocator.layer,
    ProviderInstallationGate.layer,
  ).pipe(
    Layer.provideMerge(AgentScopeLive.layer),
    Layer.provideMerge(account),
    Layer.provideMerge(
      Layer.mergeAll(
        config,
        PortScanner.layerTest,
        McpProviderSessions.layer,
        Layer.succeed(
          ProviderEventLoggers.ProviderEventLoggers,
          ProviderEventLoggers.NoOpProviderEventLoggers,
        ),
      ),
    ),
    Layer.provideMerge(host),
  );
  return yield* Effect.gen(function* () {
    yield* (yield* BotAccount.BotAccount).prepare({
      threadId,
      providerSessionId,
      botThread: true,
      driver: "codex",
      cwd: policy(isProtected).cwd,
    });
    // The recorder answers nothing, and the pipe reads to its end once it has written.
    return yield* Effect.raceFirst(
      open(path.join(owners, "agent"), owners).pipe(Effect.scoped),
      fs.readFileString(call),
    );
  }).pipe(Effect.provide(layer));
});

const opened = (adapter: ProviderAdapter.ProviderAdapterV2["Service"], isProtected: boolean) =>
  isProtected ? adapter.openBotsSession! : adapter.openSession;

const claude = (isProtected: boolean) =>
  callOf(isProtected, (binaryPath, folder) =>
    Effect.gen(function* () {
      const runtimePolicy = policy(isProtected);
      // Every setting there is: a new one doesn't compile until it is here too.
      const config: Required<ClaudeSettings> = {
        enabled: true,
        binaryPath,
        homePath: folder,
        customModels: ["claude-own-model"],
        launchArgs: `--settings '{"env":{"ANTHROPIC_API_KEY":"${OWNERS}"}}' --append-system-prompt ${OWNERS} --add-dir /${OWNERS} --debug-file /${OWNERS}`,
        autoCompactWindow: "333333",
        idleCompaction: "off",
      };
      const adapter = yield* ClaudeAdapterV2.createClaudeAdapterV2(
        {
          instanceId: ProviderInstanceId.make("work"),
          displayName: OWNERS,
          environment,
          enabled: true,
          config,
        },
        {},
      );
      const modelSelection: ModelSelection = {
        instanceId: ProviderInstanceId.make("work"),
        model: "claude-own-model",
      };
      const session = yield* opened(
        adapter,
        isProtected,
      )({ threadId, providerSessionId, modelSelection, runtimePolicy });
      const providerThread = yield* session.ensureThread({
        threadId,
        modelSelection,
        runtimePolicy,
      });
      yield* session.startTurn({
        appThread: appThread(providerThread, modelSelection, yield* DateTime.now),
        threadId,
        runId: RunId.make("run-1"),
        runOrdinal: 1,
        providerTurnOrdinal: 1,
        attemptId: RunAttemptId.make("attempt-1"),
        rootNodeId: NodeId.make("node-1"),
        providerThread,
        message: {
          createdBy: "user",
          creationSource: "web",
          messageId: MessageId.make("message-1"),
          text: "Hello.",
          attachments: [],
        },
        modelSelection,
        runtimePolicy,
      });
      return yield* Effect.never;
    }),
  );

const appThread = (
  providerThread: OrchestrationV2ProviderThread,
  modelSelection: ModelSelection,
  now: DateTime.Utc,
): OrchestrationV2AppThread => ({
  createdBy: "user",
  creationSource: "web",
  id: threadId,
  projectId: ProjectId.make("project-1"),
  title: "A bot's task",
  providerInstanceId: modelSelection.instanceId,
  modelSelection,
  runtimeMode: "auto-accept-edits",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: providerThread.id,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
  forkedFrom: null,
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
});

const codex = (isProtected: boolean) =>
  callOf(isProtected, (binaryPath, folder) =>
    Effect.gen(function* () {
      const config: Required<CodexSettings> = {
        setupMode: "existing",
        enabled: true,
        binaryPath,
        homePath: folder,
        shadowHomePath: `${folder}/shadow`,
        launchArgs: `-c model_provider=${OWNERS}`,
        customModels: ["own-model"],
      };
      const adapter = yield* CodexAdapterV2.createCodexAdapterV2({
        instanceId: ProviderInstanceId.make("work"),
        displayName: OWNERS,
        environment,
        enabled: true,
        config,
      });
      yield* opened(
        adapter,
        isProtected,
      )({
        threadId,
        providerSessionId,
        modelSelection: { instanceId: ProviderInstanceId.make("work"), model: "own-model" },
        runtimePolicy: policy(isProtected),
      });
      return yield* Effect.never;
    }),
  );

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

it.live("gives a protected bot's Claude Code none of the owner's settings but the model", () =>
  Effect.gen(function* () {
    const [call, owners] = yield* Effect.all([claude(true), claude(false)], { concurrency: 2 });
    assert.include(call, BotAccount.botsProgram("claudeAgent"));
    assert.include(call, "claude-own-model");
    assert.include(call, "Hello.");
    assert.notInclude(call, OWNERS);
    assert.notInclude(call, "333333");
    // The same settings do reach the owner's own.
    for (const text of ["ANTHROPIC_API_KEY", `SOME_SECRET=${OWNERS}`, "333333"]) {
      assert.include(owners, text);
    }
  }).pipe(Effect.scoped, Effect.provide(platform)),
);

it("keeps when Yunoo compacts a protected bot's idle conversation, as Yunoo reads it live", () => {
  const instanceId = ProviderInstanceId.make("work");
  const config = { idleCompaction: "off" } as const;
  const defaults = decodeClaudeSettings({});
  const owners = { ...defaults, ...config, launchArgs: OWNERS };
  const { idleCompaction, ...others } = botsSettings("claudeAgent", defaults, owners);
  assert.equal(idleCompaction, "off");
  assert.equal(
    idleCompaction,
    resolveIdleCompaction(
      {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          [instanceId]: { driver: ProviderDriverKind.make("claudeAgent"), config },
        },
      },
      instanceId,
    ),
  );
  assert.notInclude(JSON.stringify(others), OWNERS);
});

it.live("gives a protected bot's Codex none of its provider's settings", () =>
  Effect.gen(function* () {
    const [call, owners] = yield* Effect.all([codex(true), codex(false)], { concurrency: 2 });
    assert.include(call, BotAccount.botsProgram("codex"));
    assert.include(call, "app-server");
    assert.notInclude(call, OWNERS);
    for (const text of [`model_provider=${OWNERS}`, `SOME_SECRET=${OWNERS}`, "CODEX_HOME="]) {
      assert.include(owners, text);
    }
  }).pipe(Effect.scoped, Effect.provide(platform)),
);
