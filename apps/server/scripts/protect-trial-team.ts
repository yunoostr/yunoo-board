/**
 * For scripts/protect-trial/cli.sh, with the state in `$2` and the repository `$3`: `team` has Gojo
 * open a thread, commit and mail Megumi; `fire` runs Gojo's scheduled task, saved by the first one.
 * Prints `<name> <folder> <commit> <mode> <as-bots|as-owner>` per thread opened. No agent runs.
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import {
  type BotDetails,
  BotId,
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ScheduledTaskId,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as BotMail from "../src/bots/BotMail.ts";
import * as Bots from "../src/bots/Bots.ts";
import * as CheckpointStore from "../src/checkpointing/CheckpointStore.ts";
import * as ServerConfig from "../src/config.ts";
import * as GitWorkflow from "../src/git/GitWorkflowService.ts";
import { CodexProviderCapabilitiesV2 } from "../src/orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as CommandReceiptStore from "../src/orchestration-v2/CommandReceiptStore.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../src/orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ThreadLaunch from "../src/orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../src/orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../src/persistence/Sqlite.ts";
import * as ManagedPolicy from "../src/policy/ManagedPolicy.ts";
import * as ProcessRunner from "../src/processRunner.ts";
import * as ManagedProjectFolders from "../src/project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "../src/project/ProjectCloneTracker.ts";
import * as ProjectService from "../src/project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../src/project/ProjectSetupScriptRunner.ts";
import * as WorktreeSetupTracker from "../src/project/WorktreeSetupTracker.ts";
import * as BotAccount from "../src/protect/BotAccount.ts";
import { isBotThread } from "../src/protect/botTools.ts";
import * as ProviderRegistryMock from "../src/provider/testUtils/providerRegistryMock.ts";
import * as ScheduledTasks from "../src/scheduledTasks/ScheduledTaskService.ts";
import { scheduledTaskLayer } from "../src/scheduledTasks/testing/scheduledTaskLayer.ts";
import * as Scheduler from "../src/scheduling/Scheduler.ts";
import * as SecretRequests from "../src/secrets/SecretRequests.ts";
import * as ServerSettings from "../src/serverSettings.ts";
import * as TerminalManager from "../src/terminal/Manager.ts";
import * as TextGeneration from "../src/textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../src/vcs/GitVcsDriver.ts";
import * as VcsProcess from "../src/vcs/VcsProcess.ts";
import * as TaskFolders from "../src/workspace/TaskFolders.ts";

const [mode, baseDir = "", repository = ""] = process.argv.slice(2);

const projectId = ProjectId.make("trial-team");
const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const model = { instanceId, model: "gpt-5" };
const now = "2026-12-29T00:00:00.000Z";
const bot = (id: string, name: string): BotDetails => ({
  id: BotId.make(id),
  name,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [projectId],
  model,
  effort: null,
  permissions: "auto-accept-edits",
  skills: [],
  mergesAlone: false,
  createdAt: now,
  updatedAt: now,
  instructions: "",
  folder: `/bots/${id}`,
});
const gojo = bot("gojo", "Gojo");
const megumi = bot("megumi", "Megumi");
const provider: ServerProvider = {
  instanceId,
  driver,
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: now,
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [],
};

/** Runs a command as the bots, or as this account while protection is off. */
const asWorker = Effect.fn("trial.asWorker")(function* (command: ReadonlyArray<string>) {
  const account = yield* BotAccount.BotAccount;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const [first, ...args] = (yield* account.isOn)
    ? ["sudo", "-n", "-H", "-u", "yunoo-bots", "--", ...command]
    : command;
  return (yield* spawner.string(ChildProcess.make(first!, args))).trim();
});

/** The thread once its worktree is ready, and what it is on. */
const opened = Effect.fn("trial.opened")(function* (name: string, threadId: ThreadId) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  yield* threads.streamStoredEventsFrom({ threadId }).pipe(
    Stream.filter(
      ({ commandId, event }) =>
        event.type === "run.updated" &&
        (commandId?.endsWith(":release") === true || event.payload.status === "failed"),
    ),
    Stream.runHead,
  );
  const { thread } = yield* threads.getThreadProjection(threadId);
  const tree = thread.worktreePath ?? "none";
  const commit = yield* asWorker(["git", "-C", tree, "log", "-1", "--format=%s"]);
  const account = yield* BotAccount.BotAccount;
  yield* account.prepare({
    threadId,
    providerSessionId: `trial-${threadId}`,
    botThread: isBotThread(thread),
    driver,
    cwd: tree,
  });
  const as = account.bound(threadId) ? "as-bots" : "as-owner";
  return { tree, line: `${name} ${tree} ${commit} ${thread.runtimeMode} ${as}` };
});

const team = Effect.gen(function* () {
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const mail = yield* BotMail.BotMail;
  const placed = yield* launches.botsWorkspace({ projectId });
  if (Option.isNone(placed)) return "failed: protection is off";
  const first = yield* launches.launch({
    commandId: CommandId.make("trial-team"),
    threadId: ThreadId.make("trial-gojo"),
    projectId,
    title: "Gojo",
    modelSelection: model,
    runtimeMode: "auto-accept-edits",
    interactionMode: "default",
    botId: gojo.id,
    workspaceStrategy: placed.value,
    initialMessage: { messageId: MessageId.make("trial-gojo"), text: "Lead.", attachments: [] },
    createdBy: "user",
    creationSource: "web",
  });
  const gojos = yield* opened("gojo", first.threadId);
  const by = ["-c", "user.name=b", "-c", "user.email=b@example.invalid"];
  yield* asWorker([
    "git",
    "-C",
    gojos.tree,
    ...by,
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "from-gojo",
  ]);
  const { message } = yield* mail.send({
    fromThreadId: first.threadId,
    to: "megumi",
    type: "handoff",
    subject: "Review",
    body: "Look at my last commit.",
  });
  if (message.toThreadId === null) return "failed: no thread for the mail";
  return [gojos.line, (yield* opened("megumi", message.toThreadId)).line].join("\n");
});

const fire = Effect.gen(function* () {
  const tasks = yield* ScheduledTasks.ScheduledTaskService;
  const id = ScheduledTaskId.make("trial-task");
  const saved = (yield* tasks.list()).tasks.some((task) => task.id === id);
  if (!saved)
    yield* tasks.upsert(
      {
        id,
        title: "Sort",
        prompt: "Sort the issues.",
        enabled: true,
        schedule: { type: "interval", everyMs: 86_400_000 },
        projectId,
        threadId: null,
        workspaceStrategy: { type: "worktree", baseRef: "main" },
        modelSelection: model,
        runtimeMode: "full-access",
        interactionMode: "default",
        botId: gojo.id,
        createdBy: "agent",
      },
      { botId: gojo.id },
    );
  const { task, threadId } = yield* tasks.runNow({ id });
  if (threadId === null) return `failed: ${task.lastRunError}`;
  return (yield* opened(saved ? "saved-before" : "saved-now", threadId)).line;
});

const layerConfig = ServerConfig.layerTest(baseDir, baseDir);
const layerGit = GitVcsDriver.layer.pipe(
  Layer.provide(layerConfig),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const layerAccount = BotAccount.layer.pipe(
  Layer.provide(Layer.mergeAll(ProcessRunner.layer, layerConfig)),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const layerDatabase = Layer.unwrap(
  Effect.map(Path.Path, (path) => Sqlite.layerFromPath(path.join(baseDir, "trial-team.sqlite"))),
).pipe(Layer.provideMerge(NodeServices.layer));
const adapter = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No agent runs in this trial."),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const layerRegistry = ProviderAdapterRegistry.layerFromAdapters([adapter]);
const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
  { name: "protect-trial-team" },
  layerRegistry,
  { databaseLayer: layerDatabase, runEffectWorker: false },
);
const layerReceipts = CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase));
const layerThreads = ThreadManagement.layer.pipe(
  Layer.provideMerge(layerOrchestrator),
  Layer.provide(Layer.mergeAll(ServerSettings.layerTest(), layerReceipts)),
);
const layerBots = Layer.mock(Bots.Bots)({
  list: Effect.succeed({ bots: [gojo, megumi], broken: [] }),
  get: (id) => Effect.succeed(id === megumi.id ? megumi : gojo),
});
const layerGitWorkflow = Layer.unwrap(
  Effect.map(GitVcsDriver.GitVcsDriver, (git) =>
    Layer.mock(GitWorkflow.GitWorkflowService)({
      repositoryRoot: () => Effect.succeed(repository),
      currentBranch: () => Effect.succeed("main"),
      listLocalBranchNames: git.listLocalBranchNames,
      createWorktree: git.createWorktree,
      hasCommit: () => Effect.succeed(true),
      resolvePrimaryRemoteName: () => Effect.succeed("origin"),
      remoteExists: () => Effect.succeed(false),
      deleteLocalBranch: () => Effect.void,
    }),
  ),
);
const project = {
  id: projectId,
  title: "Trial",
  workspaceRoot: repository,
  repositoryIdentity: null,
  faviconPath: null,
  defaultModelSelection: model,
  defaultThreadEnvMode: null,
  scripts: [],
  trackedFolders: [],
  pinnedAt: null,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
  deletedAt: null,
} as const;
/** What a launch asks of the rest of Yunoo, which this trial does without. */
const layerAround = Layer.mergeAll(
  WorktreeSetupTracker.layer,
  IdAllocator.layer,
  SecureRandom.layerWebCrypto,
  ManagedPolicy.layerTest(),
  ServerSettings.layerTest(),
  ProviderRegistryMock.layer([provider]),
  Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({ get: () => Effect.succeed(null) }),
  Layer.mock(TerminalManager.TerminalManager)({ close: () => Effect.void }),
  Layer.mock(CheckpointStore.CheckpointStore)({ isGitRepository: () => Effect.succeed(true) }),
  Layer.mock(ProjectService.ProjectService)({ getById: () => Effect.succeedSome(project) }),
  Layer.mock(ProjectSetupScriptRunner.ProjectSetupScriptRunner)({
    runForThread: () => Effect.succeed({ status: "no-script" as const }),
  }),
  Layer.mock(TextGeneration.TextGeneration)({}),
  Layer.mock(TaskFolders.TaskFolders)({ plan: () => Effect.succeed(null) }),
  Layer.mock(SecretRequests.SecretRequests)({}),
  Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
    namedProjectsRoot: "/projects",
    isScratchProject: () => Effect.succeed(false),
    folderForThread: () => Effect.succeedNone,
  }),
  Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
);
const layerBase = Layer.mergeAll(
  layerThreads,
  layerReceipts,
  layerDatabase,
  layerBots,
  layerAround,
  layerGitWorkflow.pipe(Layer.provide(layerGit)),
  layerAccount,
  ProjectionStore.layer.pipe(Layer.provide(Layer.merge(layerDatabase, NodeCrypto.layer))),
  NodeServices.layer,
  NodeCrypto.layer,
);
const layerLaunches = ThreadLaunch.layer.pipe(Layer.provideMerge(layerBase));
const layerTrial = Layer.mergeAll(BotMail.layer, scheduledTaskLayer).pipe(
  Layer.provideMerge(layerLaunches),
);

const program = Effect.gen(function* () {
  return mode === "team" ? yield* team : yield* fire;
});
Effect.runPromise(
  program.pipe(
    Effect.catch((error) => Effect.succeed(`failed: ${error.message}`)),
    Effect.provide(layerTrial),
  ),
).then((line) => process.stdout.write(`${line}\n`, () => process.exit()));
