// @effect-diagnostics nodeBuiltinImport:off - a directory junction needs no privilege on Windows.
import * as NodeFSP from "node:fs/promises";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import { expect, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ProviderDriverKind,
  type ServerProvider,
  type Project as ProjectRecord,
  type ModelSelection,
  type ProjectScript,
  type RuntimeMode,
  type OrchestrationV2ThreadShell,
  ThreadId,
} from "@yunoo/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as DocumentText from "../../../provider/DocumentText.ts";
import { OrchestratorRuntimeModeAboveCeilingError } from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadImportService from "../../../orchestration-v2/ThreadImportService.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadQueue from "../../../orchestration-v2/ThreadQueue.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ServerConfig from "../../../config.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as ProjectCloneTracker from "../../../project/ProjectCloneTracker.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as HandoffImport from "../../../peer/handoff/HandoffImport.ts";
import * as BotMail from "../../../bots/BotMail.ts";
import * as Bots from "../../../bots/Bots.ts";
import * as BotAccount from "../../../protect/BotAccount.ts";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../../../vcs/VcsProcess.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ProjectHandlers from "./handlers.ts";
import { ProjectToolkit } from "./tools.ts";

const botTaskShell = (): OrchestrationV2ThreadShell => ({
  ...liveThreadShell(ThreadId.make("thread:bot")),
  projectId: ProjectId.make("project:client-target"),
  providerInstanceId: ProviderInstanceId.make("claudeAgent"),
  modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus" },
  botId: BotId.make("arthur"),
});

const clientLaunchHarness = (input: {
  readonly runtimeModeCeiling: RuntimeMode;
  readonly linked?: boolean;
  readonly defaultRuntimeMode?: RuntimeMode;
  readonly newWorktreesStartFromOrigin?: boolean;
  readonly defaultThreadEnvMode?: "local" | "worktree";
  readonly fallbackModel?: ModelSelection;
  readonly providers?: readonly ServerProvider[];
  /** Where Settings saves a project's model; the legacy project field stays null. */
  readonly overrideModel?: ModelSelection;
  readonly overrideScripts?: readonly ProjectScript[];
  readonly launched: Array<ThreadLaunch.ThreadLaunchInput>;
  readonly workspaceRoot?: string;
  /** Where protection puts a bot's thread; it is off unless a test says so. */
  readonly botsWorkspace?: ThreadLaunch.ThreadLaunchService["Service"]["botsWorkspace"];
  readonly checkWorktreeBase?: ThreadLaunch.ThreadLaunchService["Service"]["checkWorktreeBase"];
  /** The orchestrator refuses the new thread's mode, as under a managed ceiling. */
  readonly refusedByCeiling?: true;
  /** A thread making the call, instead of a client. */
  readonly callerThread?: OrchestrationV2ThreadShell;
  /** The calling thread is a bot's task. */
  readonly botTask?: true;
  /** Threads that joined their caller's chain of bot tasks. */
  readonly inherited?: Array<ThreadId>;
  /** The bot a linked environment's agent works for. */
  readonly senderBotId?: BotId;
  /** The bots that live here, read at each look. */
  readonly bots?: () => ReadonlyArray<BotDetails>;
  /** The linked call is made for one of that environment's agents, not by the machine itself. */
  readonly forAgent?: true;
  readonly interrupted?: Array<string>;
}) => {
  const projectId = ProjectId.make("project:client-target");
  const modelSelection = {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus",
  };
  // The project's own default model, which a test can clear between launches.
  const projectDefaults: { model: ModelSelection | null } = {
    model: input.overrideModel === undefined ? modelSelection : null,
  };
  const layerDependencies = Layer.mergeAll(
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed(input.providers ?? []),
      refreshWorkspaceSnapshot: () => Effect.succeed(input.providers ?? []),
    }),
    ServerSettings.layerTest({
      fallbackModelSelection: input.fallbackModel ?? null,
      ...(input.defaultRuntimeMode === undefined
        ? {}
        : { defaultRuntimeMode: input.defaultRuntimeMode }),
      ...(input.newWorktreesStartFromOrigin === undefined
        ? {}
        : { newWorktreesStartFromOrigin: input.newWorktreesStartFromOrigin }),
      ...(input.defaultThreadEnvMode === undefined
        ? {}
        : { defaultThreadEnvMode: input.defaultThreadEnvMode }),
      ...(input.overrideModel === undefined
        ? {}
        : {
            projectSettingsFolded: true,
            projectSettingsOverrides: {
              [projectId]: {
                defaultModelSelection: input.overrideModel,
                ...(input.overrideScripts === undefined
                  ? {}
                  : { defaultProjectScripts: input.overrideScripts }),
              },
            },
          }),
    }),
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("environment"),
      requestNamespace: "client:session-1",
      thread:
        input.callerThread === undefined
          ? undefined
          : {
              threadId: input.callerThread.id,
              providerSessionId: "provider-session-caller",
              providerInstanceId: input.callerThread.modelSelection.instanceId,
            },
      client:
        input.callerThread === undefined
          ? {
              sessionId: "session-1",
              label: "Claude Code",
              access: input.runtimeModeCeiling,
              ...(input.linked ? { linked: true } : {}),
              ...(input.linked && input.forAgent === undefined
                ? { workflowEngine: true as const }
                : {}),
              ...(input.senderBotId === undefined ? {} : { senderBotId: input.senderBotId }),
              ...(input.forAgent === undefined
                ? {}
                : {
                    senderThread: {
                      environmentId: EnvironmentId.make("elsewhere"),
                      threadId: ThreadId.make("thread:there"),
                      title: "There",
                    },
                  }),
            }
          : undefined,
      issuedAt: 0,
      capabilities: new Set(
        input.botTask === true
          ? (["orchestration", "bot-memory"] as const)
          : (["orchestration"] as const),
      ),
    }),
    Layer.mock(Bots.Bots)({
      get: (id) => {
        const bot = input.bots?.().find((candidate) => candidate.id === id);
        return bot === undefined ? Effect.fail(new BotNotFoundError({ id })) : Effect.succeed(bot);
      },
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      interruptThread: ({ reason }) =>
        Effect.sync(() => {
          input.interrupted?.push(reason ?? "");
          return { type: "no_active_run" as const };
        }),
      // A thread exists once a launch started it.
      getThreadShell: (threadId) => {
        if (threadId === input.callerThread?.id) return Effect.succeed(input.callerThread);
        const launch = input.launched.find((candidate) => candidate.threadId === threadId);
        return Effect.succeed(
          launch === undefined
            ? null
            : ({
                id: launch.threadId,
                projectId: launch.projectId,
                modelSelection: launch.modelSelection,
                deletedAt: null,
              } as unknown as OrchestrationV2ThreadShell),
        );
      },
    }),
    Layer.mock(ThreadQueue.ThreadQueue)({}),
    Layer.mock(ThreadLaunch.ThreadLaunchService)({
      botsWorkspace: input.botsWorkspace ?? (() => Effect.succeedNone),
      checkWorktreeBase: input.checkWorktreeBase ?? (() => Effect.void),
      launch: (launch) => {
        input.launched.push(launch);
        if (input.refusedByCeiling) {
          return Effect.fail(
            new ThreadLaunch.ThreadLaunchError({
              operation: "create-thread",
              commandId: launch.commandId,
              projectId: launch.projectId,
              cause: new OrchestratorRuntimeModeAboveCeilingError({
                commandId: launch.commandId,
                threadId: launch.threadId ?? ThreadId.make("thread:refused"),
                refused: "mode",
                runtimeMode: launch.runtimeMode,
                maxRuntimeMode: "approval-required",
                organization: "Example Corp",
              }),
            }),
          );
        }
        return Effect.succeed({
          threadId: launch.threadId,
          projection: {
            thread: {
              id: launch.threadId,
              projectId: launch.projectId,
              title: launch.title,
              modelSelection: launch.modelSelection,
            },
            runs: [],
          },
          resumed: false,
        } as unknown as ThreadLaunch.ThreadLaunchResult);
      },
    }),
    Layer.mock(Project.ProjectService)({
      getById: (id) =>
        Effect.succeed(
          id === projectId
            ? Option.some({
                id,
                workspaceRoot: input.workspaceRoot ?? "/projects/client-target",
                defaultModelSelection: projectDefaults.model,
              } as unknown as ProjectRecord)
            : Option.none(),
        ),
      workspaceScanDirectory: Effect.succeed,
    }),
    Layer.mock(PeerForwarding.PeerForwarding)({}),
    Layer.mock(BotMail.BotMail)({
      inheritChain: ({ parentThreadId, threadId }) =>
        Effect.sync(() => {
          if (parentThreadId === input.callerThread?.id) input.inherited?.push(threadId);
        }),
    }),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
      namedProjectsRoot: "/projects",
      isScratchProject: () => Effect.succeed(false),
    }),
    DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer)),
  ).pipe(
    Layer.provideMerge(GitVcsDriver.layer),
    Layer.provideMerge(VcsProcess.layer),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-client-launch-" }).pipe(
        Layer.provide(NodeServices.layer),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return { projectId, modelSelection, projectDefaults, dependencies: layerDependencies };
};

it.effect(
  "a client launches with the project's default model and mode, capped at its ceiling",
  () =>
    Effect.gen(function* () {
      const launchWith = Effect.fn("test.launchWith")(function* (
        runtimeModeCeiling: RuntimeMode,
        defaultRuntimeMode: RuntimeMode,
        params: {
          readonly title: string;
          readonly generateTitle?: boolean;
          readonly message?: string;
          readonly outputSchema?: { readonly type: "object" };
          readonly runtimeMode?: RuntimeMode;
          readonly targeted?: false;
          readonly overrideModel?: ModelSelection;
          readonly refusedByCeiling?: true;
        },
      ) {
        const { targeted, overrideModel, refusedByCeiling, ...input } = params;
        const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
        const { projectId, modelSelection, dependencies } = clientLaunchHarness({
          runtimeModeCeiling,
          defaultRuntimeMode,
          launched,
          ...(overrideModel === undefined ? {} : { overrideModel }),
          ...(refusedByCeiling === undefined ? {} : { refusedByCeiling }),
        });
        const toolkit = yield* ProjectToolkit.pipe(
          Effect.provide(
            McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
              Layer.provide(dependencies),
            ),
          ),
        );
        const result = yield* toolkit
          .handle("yunoo_thread_launch", targeted === false ? input : { ...input, projectId })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
        return { result: result.at(-1)?.result, launched, projectId, modelSelection };
      });

      const belowCeiling = yield* launchWith("full-access", "approval-required", {
        title: "Fix",
        message: "Fix the bug",
      });
      expect(belowCeiling.result).toMatchObject({
        projectId: belowCeiling.projectId,
        modelSelection: belowCeiling.modelSelection,
        link: `[Fix](yunoo-thread://v2/environment/${belowCeiling.launched[0]?.threadId})`,
      });
      expect(belowCeiling.launched[0]?.runtimeMode).toBe("approval-required");
      expect(belowCeiling.launched[0]?.initialMessage?.senderThreadId).toBeUndefined();
      expect(belowCeiling.launched[0]?.generateTitle).toBeUndefined();
      expect(belowCeiling.launched[0]?.titleRenamed).toBe(true);

      const titled = yield* launchWith("full-access", "full-access", {
        title: "Fix",
        generateTitle: true,
        message: "Fix the bug",
      });
      expect(titled.launched[0]).toMatchObject({ title: "Fix", generateTitle: true });
      expect(titled.launched[0]?.titleRenamed).toBeUndefined();

      for (const message of [undefined, "", " \n "]) {
        const idleTitled = yield* launchWith("full-access", "full-access", {
          title: "Fix",
          generateTitle: true,
          ...(message === undefined ? {} : { message }),
        });
        expect(idleTitled.result).toMatchObject({ code: "invalid_request" });
        expect(idleTitled.launched).toHaveLength(0);
      }

      // Clients that fill every optional field send a blank `message`: the thread starts idle.
      for (const message of ["", " \n "]) {
        const idle = yield* launchWith("full-access", "full-access", { title: "Fix", message });
        expect(idle.launched).toHaveLength(1);
        expect(idle.launched[0]?.initialMessage).toBeUndefined();
        const schemaWithoutAsk = yield* launchWith("full-access", "full-access", {
          title: "Fix",
          message,
          outputSchema: { type: "object" },
        });
        expect(schemaWithoutAsk.result).toMatchObject({ code: "invalid_request" });
        expect(schemaWithoutAsk.launched).toHaveLength(0);
      }

      const aboveCeiling = yield* launchWith("auto-accept-edits", "full-access", {
        title: "Fix",
      });
      expect(aboveCeiling.launched[0]?.runtimeMode).toBe("auto-accept-edits");
      expect(aboveCeiling.result).toMatchObject({
        link: `[Fix](yunoo-thread://v2/environment/${aboveCeiling.launched[0]?.threadId ?? ""})`,
      });

      const requested = yield* launchWith("full-access", "approval-required", {
        title: "Fix",
        runtimeMode: "auto",
      });
      expect(requested.launched[0]?.runtimeMode).toBe("auto");

      const escalated = yield* launchWith("auto-accept-edits", "auto-accept-edits", {
        title: "Fix",
        runtimeMode: "full-access",
      });
      expect(escalated.result).toMatchObject({ code: "runtime_mode_escalation_denied" });
      expect(escalated.launched).toHaveLength(0);

      const untargeted = yield* launchWith("full-access", "full-access", {
        title: "Fix",
        targeted: false,
      });
      expect(untargeted.result).toMatchObject({ code: "target_required" });

      const overrideModel = {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-settings",
      };
      const fromSettings = yield* launchWith("full-access", "full-access", {
        title: "Fix",
        overrideModel,
      });
      expect(fromSettings.launched[0]?.modelSelection).toEqual(overrideModel);

      // An administrator's ceiling the orchestrator enforces is named, not reported as unavailable.
      const managed = yield* launchWith("full-access", "full-access", {
        title: "Fix",
        refusedByCeiling: true,
      });
      expect(managed.result).toMatchObject({
        code: "invalid_request",
        message: "Example Corp limits threads to Supervised.",
      });
    }),
);

it.effect("a launch steps an inherited mode down to the provider's, and refuses one it lacks", () =>
  Effect.gen(function* () {
    // Pi offers no Auto; a mode a provider lacks would run as Supervised.
    const pi = ProviderInstanceId.make("pi");
    const launchPi = Effect.fn("test.launchPi")(function* (runtimeMode?: RuntimeMode) {
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const { projectId, dependencies } = clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
        providers: [
          {
            instanceId: pi,
            driver: ProviderDriverKind.make("pi"),
            enabled: true,
            installed: true,
            status: "ready",
            version: null,
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00Z",
            models: [],
            slashCommands: [],
            skills: [],
            supportedRuntimeModes: ["approval-required", "auto-accept-edits", "full-access"],
          },
        ],
      });
      const toolkit = yield* ProjectToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
            Layer.provide(dependencies),
          ),
        ),
      );
      const result = yield* toolkit
        .handle("yunoo_thread_launch", {
          projectId,
          title: "Fix",
          modelSelection: { instanceId: pi, model: "pi-model" },
          ...(runtimeMode === undefined ? {} : { runtimeMode }),
        })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
      return { result: result.at(-1)?.result, launched };
    });

    const inherited = yield* launchPi();
    expect(inherited.launched[0]?.runtimeMode).toBe("auto-accept-edits");

    const requested = yield* launchPi("auto");
    expect(requested.result).toMatchObject({ code: "invalid_request" });
    expect(requested.launched).toHaveLength(0);

    const offered = yield* launchPi("approval-required");
    expect(offered.launched[0]?.runtimeMode).toBe("approval-required");
  }),
);

it.effect("a worker launched by a thread starts with that thread's tool overrides", () =>
  Effect.gen(function* () {
    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const toolOverrides = { mcpServers: { github: true }, skills: { "grill-me": false } };
    const { projectId, modelSelection, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "full-access",
      launched,
      callerThread: {
        id: ThreadId.make("thread:bot"),
        projectId: ProjectId.make("project:client-target"),
        modelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-opus",
        },
        runtimeMode: "full-access",
        interactionMode: "default",
        toolOverrides,
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        activeRunId: "run:bot",
        archivedAt: null,
        deletedAt: null,
      } as unknown as OrchestrationV2ThreadShell,
    });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    yield* toolkit
      .handle("yunoo_thread_launch", { projectId, title: "Worker", modelSelection })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));

    expect(launched[0]?.toolOverrides).toEqual(toolOverrides);
  }),
);

it.effect("a thread launched from a bot's work keeps only that bot's automation limits", () =>
  Effect.gen(function* () {
    const arthur = BotId.make("arthur");
    const launchFrom = (input: {
      readonly callerThread?: OrchestrationV2ThreadShell;
      readonly senderBotId?: BotId;
    }) =>
      Effect.gen(function* () {
        const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
        const { projectId, modelSelection, dependencies } = clientLaunchHarness({
          runtimeModeCeiling: "full-access",
          launched,
          ...(input.callerThread === undefined ? { linked: true } : {}),
          ...input,
        });
        const toolkit = yield* ProjectToolkit.pipe(
          Effect.provide(
            McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
              Layer.provide(dependencies),
            ),
          ),
        );
        yield* toolkit
          .handle("yunoo_thread_launch", { projectId, title: "Worker", modelSelection })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
        return launched.map(({ botId, originBot }) => ({ botId, originBot }));
      });
    const { botId: _botId, ...withoutBot } = botTaskShell();
    const here = { botId: arthur };
    const linked = { botId: arthur, linkSessionId: "session-1" };
    // A bot's thread without its memory, and a thread opened from one here, give a bot here.
    expect(yield* launchFrom({ callerThread: botTaskShell() })).toEqual([
      { botId: undefined, originBot: here },
    ]);
    expect(yield* launchFrom({ callerThread: { ...withoutBot, originBot: here } })).toEqual([
      { botId: undefined, originBot: here },
    ]);
    // A linked environment's bot stays marked by its link session, never read as a bot here.
    expect(yield* launchFrom({ senderBotId: arthur })).toEqual([
      { botId: undefined, originBot: linked },
    ]);
    expect(yield* launchFrom({ callerThread: { ...withoutBot, originBot: linked } })).toEqual([
      { botId: undefined, originBot: linked },
    ]);
    expect(yield* launchFrom({ callerThread: withoutBot })).toEqual([
      { botId: undefined, originBot: undefined },
    ]);
  }),
);

it.effect(
  "a bot's task launches in a worktree of its own, never in a project's main checkout",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const repo = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-bot-launch-" });
      const botThread = botTaskShell();
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const inherited: Array<ThreadId> = [];
      const { projectId, modelSelection, dependencies } = clientLaunchHarness({
        runtimeModeCeiling: "full-access",
        launched,
        workspaceRoot: repo,
        callerThread: botThread,
        botTask: true,
        inherited,
      });
      const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(dependencies));
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
      ]) {
        yield* git.execute({ operation: "test.setupRepo", cwd: repo, args });
      }
      const toolkit = yield* ProjectToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
            Layer.provide(dependencies),
          ),
        ),
      );
      for (const workspaceStrategy of [undefined, { type: "root" as const }]) {
        yield* toolkit
          .handle("yunoo_thread_launch", {
            projectId,
            title: "Work",
            modelSelection,
            ...(workspaceStrategy === undefined ? {} : { workspaceStrategy }),
          })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
      }
      expect(launched.map((launch) => launch.workspaceStrategy.type)).toEqual([
        "worktree",
        "worktree",
      ]);
      expect(launched.map((launch) => launch.botId)).toEqual(["arthur", "arthur"]);
      // A bot's own task is the bot's thread, so it needs no origin.
      expect(launched.map((launch) => launch.originBot)).toEqual([undefined, undefined]);
      expect(inherited).toEqual(launched.map((launch) => launch.threadId));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each([
  { from: "its project", callerThread: botTaskShell(), starts: true },
  {
    from: "another project",
    callerThread: { ...botTaskShell(), projectId: ProjectId.make("project:elsewhere") },
    starts: false,
  },
])("under protection a bot in $from launches where the bots work, or is told why not", (test) =>
  Effect.gen(function* () {
    const placed = { type: "worktree", baseRef: "a".repeat(40) } as const;
    const asked: Array<unknown> = [];
    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const { projectId, modelSelection, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "full-access",
      launched,
      callerThread: test.callerThread,
      botsWorkspace: (input) => {
        asked.push(input.workspaceStrategy);
        return input.workspaceStrategy?.type === "existing_worktree"
          ? Effect.fail(new BotAccount.BotAccountError({ reason: "Protection is on: not there." }))
          : Effect.succeedSome(placed);
      },
      bots: () => [],
    });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const launch = (
      workspaceStrategy:
        | { readonly type: "root" }
        | { readonly type: "existing_worktree"; readonly worktreePath: string },
    ) =>
      toolkit
        .handle("yunoo_thread_launch", {
          projectId,
          title: "Work",
          message: "Fix the parser.",
          generateTitle: true,
          modelSelection,
          workspaceStrategy,
        })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((results) => results.at(-1)?.result),
          Effect.provide(dependencies),
        );
    const root = { type: "root" } as const;
    const existing = { type: "existing_worktree", worktreePath: "/projects/x" } as const;
    const outcomes = [yield* launch(root), yield* launch(existing)];
    expect(asked).toEqual([root, existing]);
    if (test.starts) {
      expect(launched.map((next) => [next.workspaceStrategy, next.generateTitle])).toEqual([
        [placed, false],
      ]);
    } else {
      // The bot was not given this project.
      expect(launched).toEqual([]);
      expect(outcomes[0]).toMatchObject({
        message: expect.stringContaining("only in its own projects"),
      });
    }
    expect(outcomes[1]).toMatchObject({
      code: "invalid_request",
      message: "Protection is on: not there. Nothing was started.",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a bot's task cannot be bound to a project's main checkout", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const repo = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-bot-launch-" });
    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const packageDir = `${repo}/packages/app`;
    yield* fileSystem.makeDirectory(packageDir, { recursive: true });
    const { projectId, modelSelection, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "full-access",
      launched,
      workspaceRoot: packageDir,
      callerThread: botTaskShell(),
      botTask: true,
    });
    const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(dependencies));
    for (const args of [
      ["init", "-b", "main"],
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
    ]) {
      yield* git.execute({ operation: "test.setupRepo", cwd: repo, args });
    }
    const link = `${repo}-link`;
    yield* fileSystem.symlink(repo, link);
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    for (const worktreePath of [packageDir, repo, link]) {
      const result = (yield* toolkit
        .handle("yunoo_thread_launch", {
          projectId,
          title: "Work",
          modelSelection,
          workspaceStrategy: { type: "existing_worktree", worktreePath },
        })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies))).at(-1)?.result;
      expect(result, worktreePath).toMatchObject({ code: "invalid_request" });
    }
    expect(launched).toHaveLength(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a bot's task starts at the project's commit when no branch is checked out", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-bot-launch-" });
    const repo = `${root}/repo`;
    yield* fileSystem.makeDirectory(repo);
    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const { projectId, modelSelection, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "full-access",
      launched,
      workspaceRoot: repo,
      newWorktreesStartFromOrigin: true,
      botTask: true,
      callerThread: botTaskShell(),
    });
    const driver = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(dependencies));
    const git = (cwd: string, args: ReadonlyArray<string>, allowNonZeroExit = false) =>
      driver
        .execute({
          operation: "test.git",
          cwd,
          args: ["-c", "user.email=t@t", "-c", "user.name=t", ...args],
          allowNonZeroExit,
        })
        .pipe(Effect.map(({ stdout }) => stdout.trim()));
    const commit = Effect.fn("test.commit")(function* (content: string) {
      yield* fileSystem.writeFileString(`${repo}/file.txt`, content);
      yield* git(repo, ["add", "."]);
      yield* git(repo, ["commit", "-m", content]);
    });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const checkout = Effect.gen(function* () {
      return {
        head: yield* git(repo, ["rev-parse", "HEAD"]),
        branch: yield* git(repo, ["branch", "--show-current"]),
        status: yield* git(repo, ["status", "--porcelain=v2"]),
        moves: yield* git(repo, ["reflog", "HEAD"]),
        file: yield* fileSystem.readFileString(`${repo}/file.txt`),
      };
    });
    /** Launches a bot's task, then makes its worktree from the base the launch was given. */
    const startBot = Effect.fn("test.startBot")(function* (name: string) {
      const before = yield* checkout;
      const result = (yield* toolkit
        .handle("yunoo_thread_launch", { projectId, title: name, modelSelection })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies))).at(-1)?.result;
      const strategy = launched.pop()?.workspaceStrategy;
      if (strategy?.type !== "worktree")
        return yield* Effect.die(new Error(`no worktree: ${JSON.stringify(result)}`));
      // The setting to start from the remote's copy has nothing to fetch for a commit.
      const remote = yield* driver.resolveWorktreeBaseRemote({
        cwd: repo,
        refName: strategy.baseRef,
      });
      const { worktree } = yield* driver.createWorktree({
        cwd: repo,
        refName: strategy.baseRef,
        newRefName: name,
        baseRefName: strategy.baseRef,
        path: `${root}/${name}`,
      });
      expect(yield* checkout).toEqual(before);
      expect(yield* git(worktree.path, ["branch", "--show-current"])).toBe(name);
      return {
        baseRef: strategy.baseRef,
        fetches: remote !== null,
        before,
        head: yield* git(worktree.path, ["rev-parse", "HEAD"]),
        file: yield* fileSystem.readFileString(`${worktree.path}/file.txt`),
      };
    });

    yield* git(repo, ["init", "-b", "main"]);
    yield* git(repo, ["remote", "add", "origin", `${root}/origin.git`]);
    yield* commit("one");
    yield* commit("two");

    const onBranch = yield* startBot("on-branch");
    expect(onBranch).toMatchObject({ baseRef: "main", fetches: true, file: "two" });

    yield* git(repo, ["checkout", "--detach", "HEAD~1"]);
    yield* fileSystem.writeFileString(`${repo}/file.txt`, "not committed");
    const detached = yield* startBot("detached");
    expect(detached).toMatchObject({ baseRef: "HEAD", fetches: false, file: "one" });
    expect(detached.head).toBe(detached.before.head);

    // A rebase stopped on a conflict: the bot gets the last commit replayed, and it can go on.
    yield* git(repo, ["checkout", "--force", "-b", "side"]);
    yield* commit("side");
    yield* git(repo, ["rebase", "main"], true);
    const rebasing = yield* startBot("rebasing");
    expect(rebasing.before.status).toContain("u UU");
    expect(rebasing).toMatchObject({ baseRef: "HEAD", fetches: false, file: "two" });
    yield* git(repo, ["rebase", "--abort"]);
    expect(yield* checkout).toMatchObject({ branch: "side", file: "side", status: "" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a bot's task cannot start a worktree where the project has no commit", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const repo = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-bot-launch-" });
    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const { projectId, modelSelection, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "full-access",
      launched,
      workspaceRoot: repo,
      botTask: true,
      callerThread: botTaskShell(),
    });
    const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(dependencies));
    yield* git.execute({ operation: "test.setupRepo", cwd: repo, args: ["init", "-b", "main"] });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const result = (yield* toolkit
      .handle("yunoo_thread_launch", { projectId, title: "Work", modelSelection })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies))).at(-1)?.result;
    expect(result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining(
        "has no Git commit to start one from. No thread was created.",
      ),
    });
    expect(launched).toHaveLength(0);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a launch with a model its provider does not advertise creates no thread", () =>
  Effect.gen(function* () {
    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const providers: ServerProvider[] = ["claudeAgent", "codex"].map((driver) => ({
      instanceId: ProviderInstanceId.make(driver),
      driver: ProviderDriverKind.make(driver),
      enabled: true,
      installed: true,
      status: "ready",
      version: null,
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00Z",
      models: [
        driver === "claudeAgent"
          ? {
              slug: "claude-opus",
              name: "Opus",
              aliases: ["opus"],
              isCustom: false,
              capabilities: null,
            }
          : { slug: "gpt-5.4", name: "GPT", isCustom: false, capabilities: null },
      ],
      slashCommands: [],
      skills: [],
      // The project folder's own provider config adds a model the machine catalog lacks.
      workspaceSnapshots:
        driver === "codex"
          ? [
              {
                cwd: "/projects/client-target",
                checkedAt: "2026-01-01T00:00:00Z",
                slashCommands: [],
                skills: [],
                models: [
                  { slug: "gpt-5.4", name: "GPT", isCustom: false, capabilities: null },
                  { slug: "folder-local", name: "Local", isCustom: false, capabilities: null },
                ],
              },
            ]
          : [],
    }));
    const { projectId, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "auto",
      launched,
      providers,
    });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const launchWith = (instanceId: string, model: string) =>
      toolkit
        .handle("yunoo_thread_launch", {
          title: "Fix",
          projectId,
          modelSelection: { instanceId: ProviderInstanceId.make(instanceId), model },
        })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((result) => result.at(-1)?.result),
          Effect.provide(dependencies),
        );

    for (const [instanceId, model] of [
      ["claudeAgent", "claude-unadvertised"],
      ["codex", "opus"],
    ] as const) {
      expect(yield* launchWith(instanceId, model)).toMatchObject({
        code: "model_unavailable",
        message: expect.stringContaining(
          `Model ${model} is not advertised by provider ${instanceId}. Advertised models: `,
        ),
      });
    }
    expect(launched).toHaveLength(0);

    expect(yield* launchWith("claudeAgent", "Opus")).toMatchObject({
      modelSelection: { instanceId: "claudeAgent", model: "Opus" },
    });
    expect(yield* launchWith("codex", "folder-local")).toMatchObject({
      modelSelection: { instanceId: "codex", model: "folder-local" },
    });
    expect(launched).toHaveLength(2);
  }),
);

it.effect("only a full-access client may pick the agent's own mode at launch", () =>
  Effect.gen(function* () {
    const agent = ProviderInstanceId.make("acp-agent");
    const launchAs = (runtimeModeCeiling: "approval-required" | "full-access") =>
      Effect.gen(function* () {
        const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
        const { projectId, dependencies } = clientLaunchHarness({
          runtimeModeCeiling,
          launched,
          providers: [
            {
              instanceId: agent,
              driver: ProviderDriverKind.make("acpRegistry"),
              enabled: true,
              installed: true,
              status: "ready",
              version: null,
              auth: { status: "authenticated" },
              checkedAt: "2026-01-01T00:00:00Z",
              models: [
                {
                  slug: "default",
                  name: "Default",
                  isCustom: false,
                  capabilities: {
                    optionDescriptors: [
                      {
                        id: "_yunoo/session-mode",
                        label: "Mode",
                        type: "select",
                        options: [
                          { id: "default", label: "Default" },
                          { id: "yolo", label: "YOLO" },
                        ],
                        currentValue: "default",
                      },
                    ],
                  },
                },
              ],
              slashCommands: [],
              skills: [],
            },
          ],
        });
        const toolkit = yield* ProjectToolkit.pipe(
          Effect.provide(
            McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
              Layer.provide(dependencies),
            ),
          ),
        );
        const result = yield* toolkit
          .handle("yunoo_thread_launch", {
            projectId,
            title: "Fix",
            message: "Fix the bug",
            modelSelection: {
              instanceId: agent,
              model: "default",
              options: [{ id: "_yunoo/session-mode", value: "yolo" }],
            },
          })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((collected) => collected.at(-1)?.result),
            Effect.provide(dependencies),
          );
        return { result, launched };
      });

    const supervised = yield* launchAs("approval-required");
    expect(supervised.result).toMatchObject({ code: "runtime_mode_escalation_denied" });
    expect(supervised.launched).toHaveLength(0);

    const fullAccess = yield* launchAs("full-access");
    expect(fullAccess.launched.map((launch) => launch.modelSelection.options)).toEqual([
      [{ id: "_yunoo/session-mode", value: "yolo" }],
    ]);
  }),
);

it.effect("a launch retried with the same clientRequestId replays the first one", () =>
  Effect.gen(function* () {
    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const { projectId, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "auto",
      launched,
    });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const launch = (clientRequestId: string | undefined) =>
      toolkit
        .handle("yunoo_thread_launch", {
          title: "Fix",
          projectId,
          message: "Fix the bug",
          ...(clientRequestId === undefined ? {} : { clientRequestId }),
        })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));

    yield* launch("fix-1");
    yield* launch("fix-1");
    yield* launch("fix-2");
    yield* launch(undefined);
    yield* launch(undefined);
    const ids = launched.map((input) => [input.commandId, input.threadId]);
    // The same key sends the same command and thread ids, which the launch
    // service replays instead of starting a second thread.
    expect(ids[0]).toEqual(ids[1]);
    expect(ids[0]?.[0]).toMatch(/^mcp:launch:[0-9a-f]{64}$/);
    expect(ids[2]).not.toEqual(ids[0]);
    // Without a key every launch is new.
    expect(ids[3]).not.toEqual(ids[4]);
  }),
);

const claude: ServerProvider = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  status: "ready",
  version: null,
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00Z",
  models: [],
  slashCommands: [],
  skills: [],
};
const arthur: BotDetails = {
  id: BotId.make("arthur"),
  name: "Arthur",
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [ProjectId.make("project:client-target")],
  model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-haiku" },
  effort: null,
  permissions: "auto",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  instructions: "",
  folder: "/bots/arthur",
};
const launchBot = Effect.fn("test.launchBot")(function* (
  options: {
    readonly access?: RuntimeMode;
    readonly linked?: false;
    readonly forAgent?: true;
    readonly bot?: Partial<BotDetails>;
    /** Deleted once its thread has started. */
    readonly deleted?: true;
  } = {},
  params: {
    readonly botId?: BotId;
    readonly projectId?: ProjectId;
    readonly runtimeMode?: RuntimeMode;
  } = {},
) {
  const repo = yield* FileSystem.FileSystem.pipe(
    Effect.flatMap((files) => files.makeTempDirectoryScoped({ prefix: "yunoo-bot-job-" })),
    Effect.provide(NodeServices.layer),
  );
  const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
  const interrupted: Array<string> = [];
  const { dependencies } = clientLaunchHarness({
    runtimeModeCeiling: options.access ?? "full-access",
    linked: options.linked ?? true,
    ...(options.forAgent === undefined ? {} : { forAgent: true }),
    launched,
    interrupted,
    providers: [claude],
    workspaceRoot: repo,
    bots: () =>
      options.deleted === true && launched.length > 0 ? [] : [{ ...arthur, ...options.bot }],
  });
  // A bot's worktree starts from the branch its project is on.
  const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(dependencies));
  for (const args of [
    ["init", "-b", "main"],
    ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
  ]) {
    yield* git.execute({ operation: "test.setupRepo", cwd: repo, args });
  }
  const toolkit = yield* ProjectToolkit.pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
    ),
  );
  const result = yield* toolkit
    .handle("yunoo_thread_launch", {
      title: "Sort the issue",
      message: "Sort it.",
      botId: arthur.id,
      clientRequestId: "workflow:k",
      workflowRun: {
        environmentId: EnvironmentId.make("elsewhere"),
        runId: "run-1",
        workflow: "automation:sort",
        step: "bot",
      },
      ...params,
    })
    .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
  return { result: result.at(-1)?.result, launched, interrupted };
});

it.effect("a linked machine's step gives a bot its job, in the bot's project and a worktree", () =>
  Effect.gen(function* () {
    const { launched } = yield* launchBot();
    expect(launched).toHaveLength(1);
    expect(launched[0]).toMatchObject({
      botId: "arthur",
      projectId: "project:client-target",
      modelSelection: { model: "claude-haiku" },
      runtimeMode: "auto",
      workspaceStrategy: { type: "worktree", baseRef: "main" },
      linkOrigin: { sessionId: "session-1" },
      workflowRun: { environmentId: "elsewhere", runId: "run-1" },
      initialMessage: { text: "Sort it." },
    });
    // The bot is this machine's, not the linked one's.
    expect(launched[0]?.originBot).toBeUndefined();
  }),
);

it.effect(
  "a bot's job from a linked machine gets the strictest of the bot, the step and the link",
  () =>
    Effect.gen(function* () {
      for (const [access, permissions, runtimeMode, expected] of [
        ["full-access", "auto", undefined, "auto"],
        ["full-access", "auto", "full-access", "auto"],
        ["full-access", "full-access", "auto-accept-edits", "auto-accept-edits"],
        ["auto-accept-edits", "full-access", "full-access", "auto-accept-edits"],
        ["auto-accept-edits", "full-access", undefined, "auto-accept-edits"],
        ["auto", "approval-required", "full-access", "approval-required"],
      ] as const) {
        const { launched } = yield* launchBot(
          { access, bot: { permissions } },
          runtimeMode === undefined ? {} : { runtimeMode },
        );
        expect(launched.map((launch) => launch.runtimeMode)).toEqual([expected]);
      }
    }),
);

it.effect("a bot takes a job only from a linked machine itself, and only where it works", () =>
  Effect.gen(function* () {
    // An agent there hands work to a bot by asking it, not by starting its threads.
    const agent = yield* launchBot({ forAgent: true });
    expect(agent.result).toMatchObject({ code: "capability_denied" });
    expect(agent.launched).toHaveLength(0);

    const unknown = yield* launchBot({}, { botId: BotId.make("nobody") });
    expect(unknown.result).toMatchObject({ code: "invalid_request" });
    expect(unknown.launched).toHaveLength(0);

    const elsewhere = yield* launchBot(
      { bot: { projects: [ProjectId.make("project:other")] } },
      {
        projectId: ProjectId.make("project:client-target"),
      },
    );
    expect(elsewhere.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("Arthur does not work in this project"),
    });
    expect(elsewhere.launched).toHaveLength(0);

    // Nor does one from here start: it would run without the bot, so with other permissions.
    const outside = yield* launchBot(
      { linked: false },
      { projectId: ProjectId.make("project:client-target") },
    );
    expect(outside.result).toMatchObject({ code: "capability_denied" });
    expect(outside.launched).toHaveLength(0);
  }),
);

it.effect("a bot deleted while its thread starts stops it, and says why", () =>
  Effect.gen(function* () {
    const { result, interrupted } = yield* launchBot({ deleted: true });
    expect(result).toMatchObject({
      code: "invalid_request",
      message: "Arthur was deleted, so its job stopped.",
    });
    expect(interrupted).toEqual(["Arthur was deleted, so its job stopped."]);
  }),
);

it.effect("a launch binds only an existing checkout that is one of the project's worktrees", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // Git registers resolved paths, and a launch keeps the registered one.
    const root = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-launch-worktree-" }),
    );
    const repo = path.join(root, "repo");
    const worktree = path.join(root, "feature");
    const outside = path.join(root, "outside");
    const alias = path.join(root, "alias");
    yield* fileSystem.makeDirectory(repo);
    yield* fileSystem.makeDirectory(outside);

    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const { projectId, modelSelection, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "auto",
      launched,
      workspaceRoot: repo,
      linked: true,
    });
    const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(dependencies));
    for (const args of [
      ["init", "-b", "main"],
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
      ["worktree", "add", "-b", "feature", worktree],
    ]) {
      yield* git.execute({ operation: "test.setupRepo", cwd: repo, args });
    }
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const launchInto = (worktreePath: string, clientRequestId?: string) =>
      toolkit
        .handle("yunoo_thread_launch", {
          title: "Fix",
          projectId,
          ...(clientRequestId === undefined ? {} : { clientRequestId }),
          workspaceStrategy: { type: "existing_worktree", worktreePath },
        })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));

    expect((yield* launchInto(worktree, "existing-checkout")).at(-1)?.result).toMatchObject({
      projectId,
    });
    expect((yield* launchInto(outside, "existing-checkout")).at(-1)?.result).toMatchObject({
      code: "invalid_request",
    });
    expect((yield* launchInto(repo)).at(-1)?.result).toMatchObject({ projectId });
    for (const elsewhere of [outside, path.join(worktree, "..", "outside"), "/"]) {
      expect((yield* launchInto(elsewhere)).at(-1)?.result).toMatchObject({
        code: "invalid_request",
      });
    }
    // The thread keeps the registered worktree path when launched through a link to it.
    yield* Effect.promise(() => NodeFSP.symlink(worktree, alias, "junction"));
    expect((yield* launchInto(alias)).at(-1)?.result).toMatchObject({ projectId });
    expect(launched.map((launch) => launch.workspaceStrategy)).toEqual([
      { type: "existing_worktree", worktreePath: worktree },
      { type: "existing_worktree", worktreePath: repo },
      { type: "existing_worktree", worktreePath: worktree },
    ]);

    const imports = Layer.mock(ThreadImportService.ThreadImportService)({
      importThread: (input) => {
        expect(input.worktreePath).toBe(worktree);
        return Effect.succeed({
          threadId: ThreadId.make("thread:import:test"),
          projectId,
          created: true,
          runId: null,
        });
      },
    });
    const imported = yield* toolkit
      .handle("yunoo_thread_import", {
        source: {
          environmentId: EnvironmentId.make("elsewhere"),
          threadId: ThreadId.make("thread-there"),
          handoffId: "handoff-alias",
        },
        projectId,
        title: "Moved",
        modelSelection,
        messages: [],
        worktreePath: alias,
      })
      .pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(
          Layer.mergeAll(dependencies, imports, Layer.mock(HandoffImport.HandoffImport)({})),
        ),
      );
    expect(imported.at(-1)?.result).toMatchObject({ projectId, created: true });

    yield* fileSystem.remove(worktree, { recursive: true });
    yield* fileSystem.makeDirectory(worktree);
    expect((yield* launchInto(worktree)).at(-1)?.result).toMatchObject({
      code: "invalid_request",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a launch into a new worktree creates nothing when its base ref has no commit", () =>
  Effect.gen(function* () {
    const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
    const { projectId, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "auto",
      launched,
      checkWorktreeBase: ({ projectId, workspaceStrategy }) =>
        workspaceStrategy.type !== "worktree"
          ? Effect.void
          : workspaceStrategy.baseRef === "yunoo/renamed"
            ? Effect.fail(
                new ThreadLaunch.ThreadLaunchBaseRefError({
                  projectId,
                  projectTitle: "Client target",
                  workspaceRoot: "/projects/client-target",
                  baseRef: workspaceStrategy.baseRef,
                }),
              )
            : workspaceStrategy.branch === "feature/taken"
              ? Effect.fail(
                  new ThreadLaunch.ThreadLaunchBranchExistsError({
                    projectId,
                    projectTitle: "Client target",
                    branch: workspaceStrategy.branch,
                  }),
                )
              : Effect.void,
    });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const launchFrom = (baseRef: string, branch?: string) =>
      toolkit
        .handle("yunoo_thread_launch", {
          title: "Fix",
          projectId,
          workspaceStrategy: {
            type: "worktree",
            baseRef,
            ...(branch === undefined ? {} : { branch }),
            startFromOrigin: false,
          },
        })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));

    const refused = (yield* launchFrom("yunoo/renamed")).at(-1)?.result;
    expect(refused).toMatchObject({ code: "invalid_request" });
    expect((refused as { message: string }).message).toContain(
      'Base ref "yunoo/renamed" does not resolve to a commit in project "Client target" (/projects/client-target). No thread was created. Pass a branch, tag, or commit that exists there',
    );
    expect((yield* launchFrom("main", "feature/taken")).at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message:
        'Branch "feature/taken" already exists in project "Client target". No thread was created. Pass a branch name that does not exist yet, or omit branch to get a generated name.',
    });
    expect(launched).toHaveLength(0);

    expect((yield* launchFrom("main")).at(-1)?.result).toMatchObject({ projectId });
    expect(launched).toHaveLength(1);
  }),
);

it.effect("a launch that omits its workspace follows the new-threads-in-a-worktree default", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    for (const source of ["setting", "yunoo.json"] as const) {
      const repo = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-launch-env-mode-" });
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const { projectId, dependencies } = clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
        workspaceRoot: repo,
        ...(source === "setting" ? { defaultThreadEnvMode: "worktree" as const } : {}),
      });
      const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(dependencies));
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
      ]) {
        yield* git.execute({ operation: "test.setupRepo", cwd: repo, args });
      }
      if (source === "yunoo.json")
        yield* fileSystem.writeFileString(
          `${repo}/yunoo.json`,
          JSON.stringify({ defaultThreadEnvMode: "worktree" }),
        );
      const toolkit = yield* ProjectToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
            Layer.provide(dependencies),
          ),
        ),
      );
      for (const workspaceStrategy of [undefined, { type: "root" as const }]) {
        yield* toolkit
          .handle("yunoo_thread_launch", {
            title: "Fix",
            projectId,
            ...(workspaceStrategy === undefined ? {} : { workspaceStrategy }),
          })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
      }

      expect(
        launched.map((launch) => launch.workspaceStrategy.type),
        source,
      ).toEqual(["worktree", "root"]);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a defaulted worktree launch stays shared only when Git says HEAD has no commit", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const commitArgs = ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty"];
    for (const [checkout, expected] of [
      ["not a repository", "root"],
      ["no commit yet", "root"],
      ["branch tip object missing", "worktree"],
      ["git refuses the repository", "refused"],
    ] as const) {
      const repo = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-launch-head-" });
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const { projectId, dependencies } = clientLaunchHarness({
        runtimeModeCeiling: "auto",
        launched,
        workspaceRoot: repo,
        defaultThreadEnvMode: "worktree",
      });
      const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(dependencies));
      if (checkout !== "not a repository")
        yield* git.execute({
          operation: "test.setupRepo",
          cwd: repo,
          args: ["init", "-b", "main"],
        });
      if (checkout === "branch tip object missing")
        yield* fileSystem.writeFileString(`${repo}/.git/refs/heads/main`, `${"1".repeat(40)}\n`);
      if (checkout === "git refuses the repository") {
        yield* git.execute({
          operation: "test.setupRepo",
          cwd: repo,
          args: [...commitArgs, "-m", "init"],
        });
        // Git quotes the broken file's path in its refusal; that path must not read as "not a repository".
        yield* fileSystem.writeFileString(`${repo}/not a git repository`, "[core\n");
        yield* fileSystem.writeFileString(
          `${repo}/.git/config`,
          `[include]\n\tpath = ${repo}/not a git repository\n`,
        );
      }
      const toolkit = yield* ProjectToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
            Layer.provide(dependencies),
          ),
        ),
      );
      const result = (yield* toolkit
        .handle("yunoo_thread_launch", { title: "Fix", projectId })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies))).at(-1)?.result;

      if (expected === "refused") {
        expect(result, checkout).toMatchObject({ code: "orchestration_error" });
        expect(launched, checkout).toHaveLength(0);
      } else {
        expect(
          launched.map((launch) => launch.workspaceStrategy.type),
          checkout,
        ).toEqual([expected]);
      }
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a client that is not a linked environment cannot import a thread", () =>
  Effect.gen(function* () {
    const { modelSelection, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "full-access",
      launched: [],
    });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const result = yield* toolkit
      .handle("yunoo_thread_import", {
        source: {
          environmentId: EnvironmentId.make("elsewhere"),
          threadId: ThreadId.make("thread-there"),
          handoffId: "handoff-1",
        },
        projectId: ProjectId.make("project:client-target"),
        title: "Moved",
        modelSelection,
        messages: [],
      })
      .pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(
          Layer.mergeAll(
            dependencies,
            Layer.mock(ThreadImportService.ThreadImportService)({}),
            Layer.mock(HandoffImport.HandoffImport)({}),
          ),
        ),
      );
    expect(result.at(-1)?.result).toMatchObject({ code: "capability_denied" });
  }),
);

it.effect("a client launches with the fallback for an exhausted default", () =>
  Effect.gen(function* () {
    const launched: ThreadLaunch.ThreadLaunchInput[] = [];
    const fallbackModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.1-sol" };
    const providers: ServerProvider[] = ["claudeAgent", "codex"].map((driver) => ({
      instanceId: ProviderInstanceId.make(driver),
      driver: ProviderDriverKind.make(driver),
      enabled: true,
      installed: true,
      status: "ready",
      version: null,
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00Z",
      models: [],
      slashCommands: [],
      skills: [],
      ...(driver === "claudeAgent"
        ? {
            usageLimits: {
              checkedAt: "2026-01-01T00:00:00Z",
              windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 100 }],
            },
          }
        : {}),
    }));
    const { projectId, dependencies } = clientLaunchHarness({
      runtimeModeCeiling: "full-access",
      launched,
      fallbackModel,
      providers,
    });
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const result = yield* toolkit
      .handle("yunoo_thread_launch", {
        projectId,
        title: "Fallback",
      })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
    expect(result.at(-1)?.result).toMatchObject({
      modelSelection: fallbackModel,
    });
    expect(launched[0]?.modelSelection).toEqual(fallbackModel);
  }),
);

const deletedProject = (id: ProjectId) => ({
  id,
  title: "client-target",
  workspaceRoot: "/projects/client-target",
  repositoryIdentity: null,
  faviconPath: null,
  defaultModelSelection: null,
  defaultThreadEnvMode: null,
  autoPull: false,
  projectIcon: null,
  scripts: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  deletedAt: "2026-01-01T00:00:00.000Z",
});

it.effect("an agent cannot delete the built-in scratch project, even with force", () =>
  Effect.gen(function* () {
    const deleted: Array<ProjectId> = [];
    const harness = clientLaunchHarness({ runtimeModeCeiling: "full-access", launched: [] });
    const dependencies = Layer.merge(
      harness.dependencies,
      Layer.mergeAll(
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          isScratchProject: (projectId) => Effect.succeed(projectId === harness.projectId),
        }),
        Layer.mock(Project.ProjectService)({
          delete: (input) =>
            Effect.sync(() => {
              deleted.push(input.projectId);
              return deletedProject(input.projectId);
            }),
        }),
        Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({ discard: () => Effect.void }),
      ),
    );
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );

    const refused = yield* toolkit
      .handle("yunoo_project_delete", { projectId: harness.projectId, force: true })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));

    expect(deleted).toEqual([]);
    expect(refused.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(/scratch|no project/i),
    });
  }),
);
