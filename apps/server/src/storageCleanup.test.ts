import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import type * as Digest from "effect/crypto/Digest";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "./persistence/Sqlite.ts";
import { checkpointRefForScopeOrdinal } from "./orchestration-v2/CheckpointService.ts";
import {
  DEFAULT_SERVER_SETTINGS,
  type WorktreeKeepWhen,
  type StorageCleanupSettings,
  type TerminalSummary,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as ServerConfig from "./config.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import * as CheckpointCaptureIndex from "./vcs/checkpointCaptureIndex.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import { CHECKPOINT_REF_ROOT, CHECKPOINT_REFS_PREFIX } from "./vcs/VcsDriver.ts";
import * as TaskFolders from "./workspace/TaskFolders.ts";
import { approveLayoutCommands, layerTaskFoldersWithGit } from "./workspace/TaskFolders.testkit.ts";
import * as GitManager from "./git/GitManager.ts";
import * as GitWorkflowService from "./git/GitWorkflowService.ts";
import * as Settings from "./serverSettings.ts";
import * as PendingSettleScripts from "./orchestration-v2/PendingSettleScripts.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "./orchestration-v2/ProviderSessionManager.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "./orchestration-v2/ThreadManagementService.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import { CodexProviderCapabilitiesV2 } from "./orchestration-v2/Adapters/CodexAdapterV2.ts";
import { ServerActivation } from "./serverActivation.ts";
import { withWorkspaceLease } from "./workspace/workspaceLease.ts";
import { describe, expect, it } from "@effect/vitest";
import {
  CheckpointScopeId,
  EventId,
  GitCommandError,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadShell,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { storageCleanupPullRequestMerged, storageCleanupThreadIdle } from "./storageCleanup.ts";

const NOW_MS = Date.parse("2026-06-10T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;

function at(offsetMs: number): DateTime.Utc {
  return DateTime.makeUnsafe(NOW_MS + offsetMs);
}

function shell(overrides: Partial<OrchestrationV2ThreadShell> = {}): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make("thread-1"),
    projectId: ProjectId.make("project-1"),
    title: "Thread",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: ThreadId.make("thread-1"),
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: null,
    linkedPullRequest: null,
    status: "idle",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    latestUserMessageAt: null,
    createdAt: at(-30 * DAY_MS),
    updatedAt: at(-10 * DAY_MS),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}

describe("V2 storage cleanup eligibility", () => {
  const candidate = () => shell({ branch: "feature", worktreePath: "/worktrees/feature" });

  it("allows an idle worktree and rejects the project checkout", () => {
    expect(storageCleanupThreadIdle(candidate(), NOW_MS, DEFAULT_SERVER_SETTINGS)).toBe(true);
    expect(storageCleanupThreadIdle(shell(), NOW_MS, DEFAULT_SERVER_SETTINGS)).toBe(false);
  });

  it.each(["running"] as const)("retains a worktree while its thread is %s", (status) => {
    expect(
      storageCleanupThreadIdle(candidateWithStatus(status), NOW_MS, DEFAULT_SERVER_SETTINGS),
    ).toBe(false);
  });

  it.each(["completed"] as const)("retains %s while background work is pending", (status) => {
    expect(
      storageCleanupThreadIdle(
        {
          ...candidateWithStatus(status),
          pendingBackgroundTasks: [{ taskId: "task-1", kind: "command" }],
        },
        NOW_MS,
        DEFAULT_SERVER_SETTINGS,
      ),
    ).toBe(false);
  });

  it.each(["completed"] as const)("retains %s while a runtime request is pending", (status) => {
    expect(
      storageCleanupThreadIdle(
        {
          ...candidateWithStatus(status),
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("request-1"),
            kind: "command",
            createdAt: at(0),
          },
        },
        NOW_MS,
        DEFAULT_SERVER_SETTINGS,
      ),
    ).toBe(false);
  });

  it("retains an active run even if the shell status is idle", () => {
    expect(
      storageCleanupThreadIdle(
        { ...candidate(), activeRunId: RunId.make("run") },
        NOW_MS,
        DEFAULT_SERVER_SETTINGS,
      ),
    ).toBe(false);
  });

  it("retains a queued prompt before the new run has been projected", () => {
    expect(
      storageCleanupThreadIdle(
        { ...candidate(), latestUserMessageAt: at(-1_000) },
        NOW_MS,
        DEFAULT_SERVER_SETTINGS,
      ),
    ).toBe(false);
  });

  it.each([
    { name: "snoozed until a future reset", snooze: true, resetIn: DAY_MS, idle: false },
    { name: "set to auto-resume", autoResume: true, resetIn: DAY_MS, idle: false },
    { name: "with recovery turned off", resetIn: DAY_MS, idle: true },
    { name: "auto-resuming after the reset", autoResume: true, resetIn: -1_000, idle: false },
    { name: "snoozed past its reset", snooze: true, resetIn: -1_000, idle: true },
    {
      name: "settled with an auto-resume pending",
      autoResume: true,
      settled: true,
      resetIn: -1_000,
      idle: true,
    },
    { name: "not yet armed by the recovery worker", armed: false, resetIn: DAY_MS, idle: false },
    {
      name: "not yet armed, auto-resume after reset",
      armed: false,
      autoResumeSetting: true,
      resetIn: -1_000,
      idle: false,
    },
    {
      name: "never armed because its reset is days overdue",
      armed: false,
      autoResumeSetting: true,
      resetIn: -5 * DAY_MS,
      idle: true,
    },
    {
      name: "not armed with recovery settings off",
      armed: false,
      settingsOff: true,
      resetIn: DAY_MS,
      idle: true,
    },
  ])(
    "treats a usage-limited thread $name as idle: $idle",
    ({
      autoResume = false,
      snooze = false,
      armed = true,
      autoResumeSetting = false,
      settled,
      settingsOff,
      resetIn,
      idle,
    }) => {
      const runId = RunId.make("run-1");
      const resetAt = DateTime.formatIso(at(resetIn));
      expect(
        storageCleanupThreadIdle(
          {
            ...candidateWithStatus("failed"),
            latestRunId: runId,
            lastErrorClass: "usage_limit",
            usageLimitResetAt: resetAt,
            settledOverride: settled ? "settled" : null,
            limitRecovery: armed ? { runId, resetAt, autoResume, snooze } : null,
          },
          NOW_MS,
          { autoResumeLimitedThreads: autoResumeSetting, snoozeLimitedThreads: !settingsOff },
        ),
      ).toBe(idle);
    },
  );

  function candidateWithStatus(status: OrchestrationV2ThreadShell["status"]) {
    return { ...candidate(), status };
  }
});

describe("merged pull request cleanup", () => {
  const HEAD_SHA = "a".repeat(40);
  const integrated = {
    branch: "feature",
    defaultBranch: "main",
    headSha: HEAD_SHA,
    integrated: true,
  };
  const squashed = { ...integrated, integrated: false };
  const pullRequest = (
    overrides: Partial<NonNullable<Parameters<typeof storageCleanupPullRequestMerged>[0]>> = {},
  ) => ({
    state: "merged" as const,
    headRef: "feature",
    baseRef: "main",
    headSha: HEAD_SHA,
    ...overrides,
  });

  it("removes a worktree whose head reached the default branch through a merged pull request", () => {
    expect(storageCleanupPullRequestMerged(pullRequest({ headSha: null }), integrated)).toBe(true);
  });

  it("removes a squash-merged worktree when the pull request names its exact head", () => {
    expect(storageCleanupPullRequestMerged(pullRequest(), squashed)).toBe(true);
  });

  it("removes a squash-merged fork pull request yunoo checked out under its own branch name", () => {
    expect(
      storageCleanupPullRequestMerged(pullRequest({ headRef: "contributor/fix" }), {
        ...squashed,
        branch: "yunoo/pr-7/contributor/fix",
        checkedOut: true,
      }),
    ).toBe(true);
  });

  it("removes a squash-merged worktree whose commit the pull request's later head holds", () => {
    const updated = pullRequest({ headSha: "c".repeat(40) });
    expect(storageCleanupPullRequestMerged(updated, { ...squashed, contained: true })).toBe(true);
    expect(
      storageCleanupPullRequestMerged(
        { ...updated, state: "open" },
        { ...squashed, contained: true },
      ),
    ).toBe(false);
  });

  it.each([
    ["has a later commit than the merged head", { headSha: "c".repeat(40) }],
    ["was merged into a release branch", { baseRef: "release" }],
    ["belongs to a different branch", { headRef: "other" }],
    ["is still open", { state: "open" }],
  ] as const)("keeps a squash worktree whose pull request %s", (_name, overrides) => {
    expect(storageCleanupPullRequestMerged(pullRequest(overrides), squashed)).toBe(false);
  });

  it("keeps a worktree with no pull request, or one that is not merged", () => {
    expect(storageCleanupPullRequestMerged(null, squashed)).toBe(false);
    expect(storageCleanupPullRequestMerged(null, integrated)).toBe(false);
    expect(storageCleanupPullRequestMerged(pullRequest({ state: "open" }), integrated)).toBe(false);
  });
});

const allocatedBytes = (fs: FileSystem.FileSystem, file: string) =>
  fs.stat(file).pipe(
    Effect.map((stat) =>
      Option.getOrElse(
        Option.map(stat.blocks, (blocks) => Number(blocks) * 512),
        () => Number(stat.size),
      ),
    ),
  );

const hostFailure = new GitCommandError({
  operation: "cleanup-test",
  command: "git ls-remote",
  cwd: "/repo",
  detail: "Could not resolve host",
});

const cleanupFixture = (
  storageCleanup: StorageCleanupSettings = {
    ...DEFAULT_SERVER_SETTINGS.storageCleanup,
    worktreeAfterDays: 8,
    worktreeOnDelete: true,
  },
  sqlOverride?: SqlClient.SqlClient,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    const git = yield* GitVcsDriver.GitVcsDriver;
    const repo = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-repo-" }));
    const command = (cwd: string, args: string[]) =>
      git.execute({ operation: "cleanup-test", cwd, args });
    yield* command(repo, ["init", "-b", "main"]);
    yield* command(repo, ["config", "user.email", "cleanup@example.test"]);
    yield* command(repo, ["config", "user.name", "Cleanup test"]);
    yield* fs.writeFileString(`${repo}/tracked.txt`, "original\n");
    yield* fs.writeFileString(`${repo}/.gitignore`, ".env\ndist/\nnode_modules/\n");
    yield* command(repo, ["add", "."]);
    yield* command(repo, ["commit", "-m", "initial"]);
    yield* fs.makeDirectory(config.worktreesDir, { recursive: true });
    const worktree = `${config.worktreesDir}/feature`;
    yield* command(repo, ["worktree", "add", "-b", "feature", worktree]);
    let settings: import("@yunoo/contracts").ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      storageCleanup,
    };
    let threads = [shell({ branch: "feature", worktreePath: worktree })];
    let deletedThreads: OrchestrationV2ThreadShell[] = [];
    let storedWorktreePaths: string[] = [worktree];
    let projectRoots = [repo];
    let editBeforeRemoval = false;
    let pendingSettleThreadIds: ReadonlyArray<string> = [];
    let openSessionCwd: string | null = null;
    let sessionLive = true;
    let sessionLiveChecks = 0;
    let onLiveCheck: Effect.Effect<void> = Effect.void;
    let outboxStatus: string | null = null;
    let scheduledThreadIds: string[] = [];
    let mailTaskIds: string[] = [];
    let branchPullRequests: Record<string, GitManager.GitBranchPullRequest> = {};
    let hostAnswers = true;
    const hostCalls: string[] = [];
    const askedBranches: string[] = [];
    let onBranchAsked = (_branch: string): Effect.Effect<void> => Effect.void;
    let fullStatusCalls = 0;
    let statusCommands = 0;
    let gitInspections = 0;
    const worktreeListCalls: Array<string> = [];
    let snapshotReads = 0;
    let terminals: TerminalSummary[] = [];
    let taskFolders: Pick<TaskFolders.TaskFolders["Service"], "find" | "remove"> = {
      find: () => Effect.succeed(null),
      remove: () => Effect.succeed({ removed: [], kept: [] }),
    };
    let events: Stream.Stream<OrchestrationV2DomainEvent> = Stream.empty;
    const activated = yield* Deferred.make<void>();
    const context = yield* Layer.build(StorageCleanup.layer).pipe(
      Effect.provideService(GitVcsDriver.GitVcsDriver, {
        ...git,
        execute: (input) =>
          Effect.gen(function* () {
            gitInspections++;
            if (input.args[0] === "status") statusCommands++;
            // Before Git's own clean check: inside `git worktree remove`, or on
            // Windows the same status check the removal makes before deleting.
            if (
              editBeforeRemoval &&
              (input.args.includes("remove") || input.args.includes("--porcelain"))
            )
              yield* fs.writeFileString(`${worktree}/tracked.txt`, "late edit\n");
            return yield* git.execute(input);
          }),
        statusDetailsLocal: (...args) => {
          fullStatusCalls++;
          return git.statusDetailsLocal(...args);
        },
        listWorktreePaths: (cwd) => {
          worktreeListCalls.push(cwd);
          return git.listWorktreePaths(cwd);
        },
      }),
      Effect.provideService(Settings.ServerSettingsService, {
        getSettings: Effect.sync(() => settings),
        subscribeChanges: Effect.succeed(Stream.empty),
      } as unknown as Settings.ServerSettingsService["Service"]),
      Effect.provideService(ProjectStore.ProjectStoreV2, {
        list: () => Effect.sync(() => projectRoots.map((workspaceRoot) => ({ workspaceRoot }))),
        listShells: () =>
          Effect.sync(() =>
            projectRoots.map((workspaceRoot, index) => ({
              id: ProjectId.make(`project-${index + 1}`),
              workspaceRoot,
            })),
          ),
      } as unknown as ProjectStore.ProjectStoreV2["Service"]),
      Effect.provideService(ProjectionStore.ProjectionStoreV2, {
        getShellSnapshot: (input?: { location?: string }) =>
          Effect.sync(() => {
            snapshotReads++;
            const visible = threads.filter((thread) => thread.deletedAt === null);
            return {
              threads:
                input?.location === "archive"
                  ? []
                  : visible.filter((thread) => thread.archivedAt === null),
              archivedThreads:
                input?.location === "active"
                  ? []
                  : visible.filter((thread) => thread.archivedAt !== null),
            };
          }),
        getThreadWorktreePaths: (input?: { includeArchived?: boolean }) =>
          Effect.sync(() =>
            threads.flatMap((thread) =>
              thread.deletedAt === null &&
              (input?.includeArchived === true || thread.archivedAt === null) &&
              thread.worktreePath !== null
                ? [{ threadId: thread.id, worktreePath: thread.worktreePath }]
                : [],
            ),
          ),
        getThreadShell: (threadId: ThreadId) =>
          Effect.sync(() => threads.find((thread) => thread.id === threadId) ?? null),
      } as unknown as ProjectionStore.ProjectionStoreV2["Service"]),
      Effect.provideService(ThreadManagement.ThreadManagementService, {
        getShellSnapshot: (input?: { threadIds?: ReadonlyArray<ThreadId> }) =>
          Effect.sync(() => ({
            threads: threads.filter((thread) => input?.threadIds?.includes(thread.id) ?? true),
            archivedThreads: [],
          })),
        dispatch: (command: OrchestrationV2ServerCommand) =>
          Effect.sync(() => {
            if (command.type === "thread.metadata.update" && command.branch != null) {
              const branch = command.branch;
              threads = threads.map((thread) =>
                thread.id === command.threadId && thread.branch === command.expectedBranch
                  ? { ...thread, branch }
                  : thread,
              );
            }
            return { sequence: 0, storedEvents: [] };
          }),
      } as unknown as ThreadManagement.ThreadManagementService["Service"]),
      Effect.provideService(GitWorkflowService.GitWorkflowService, {
        currentBranch: (cwd: string) =>
          command(cwd, ["branch", "--show-current"]).pipe(
            Effect.map((result) => result.stdout.trim() || null),
          ),
      } as unknown as GitWorkflowService.GitWorkflowService["Service"]),
      Effect.provideService(ProviderSessionManager.ProviderSessionManagerV2, {
        isLive: () =>
          Effect.sync(() => {
            sessionLiveChecks++;
            return sessionLive;
          }).pipe(Effect.tap(() => Effect.suspend(() => onLiveCheck))),
      } as unknown as ProviderSessionManager.ProviderSessionManagerV2["Service"]),
      Effect.provideService(Orchestrator.OrchestratorV2, {
        streamDomainEvents: Stream.suspend(() => events),
        deletionCascadeIds: (threadId: ThreadId) =>
          Effect.sync(() =>
            threads
              .filter((thread) => thread.lineage.parentThreadId === threadId)
              .map((thread) => thread.id),
          ),
      } as unknown as Orchestrator.OrchestratorV2["Service"]),
      Effect.provideService(
        SqlClient.SqlClient,
        sqlOverride ??
          (((strings: TemplateStringsArray) =>
            Effect.sync(() =>
              strings.join("").includes("retained_checkpoint_threads")
                ? []
                : openSessionCwd !== null &&
                    strings.join("").includes("projection_provider_sessions")
                  ? [
                      {
                        payload_json: JSON.stringify({
                          id: "session-1",
                          driver: "codex",
                          providerInstanceId: "codex",
                          status: "ready",
                          cwd: openSessionCwd,
                          model: null,
                          capabilities: CodexProviderCapabilitiesV2,
                          createdAt: "2026-06-01T12:00:00.000Z",
                          updatedAt: "2026-06-01T12:00:00.000Z",
                          lastError: null,
                        }),
                      },
                    ]
                  : outboxStatus !== null &&
                      strings.join("").includes("orchestration_v2_effect_outbox")
                    ? [{ status: outboxStatus }]
                    : strings.join("").includes("deleted_at IS NOT NULL")
                      ? deletedThreads.map((thread) => ({
                          payload_json: JSON.stringify(thread),
                          workspaceRoot: repo,
                        }))
                      : strings.join("").includes('AS "worktreePath"')
                        ? [
                            ...threads.flatMap((thread) => thread.worktreePath ?? []),
                            ...storedWorktreePaths,
                          ].map((worktreePath) => ({ worktreePath }))
                        : strings.join("").includes("scheduled_tasks")
                          ? scheduledThreadIds.map((threadId) => ({ threadId }))
                          : strings.join("").includes("bot_messages")
                            ? mailTaskIds.map((threadId) => ({ threadId }))
                            : [],
            )) as unknown as SqlClient.SqlClient),
      ),
      Effect.provideService(GitManager.GitManager, {
        invalidateStatus: () => Effect.void,
        branchPullRequest: (input: { branch: string }) =>
          Effect.suspend(() => {
            askedBranches.push(input.branch);
            if (!hostAnswers) return Effect.fail(hostFailure);
            return Effect.as(onBranchAsked(input.branch), branchPullRequests[input.branch] ?? null);
          }),
        pullRequestHeads: () =>
          Effect.suspend(() => {
            hostCalls.push("heads");
            return hostAnswers ? Effect.void : Effect.fail(hostFailure);
          }).pipe(
            Effect.map(
              () =>
                new Map(
                  Object.values(branchPullRequests).map((pullRequest) => [
                    pullRequest.headSha,
                    [pullRequest.number],
                  ]),
                ),
            ),
          ),
        checkedOutPullRequest: () => Effect.succeed(false),
        fetchPullRequestHead: (input: { cwd: string; number: number; headSha: string }) =>
          Effect.gen(function* () {
            hostCalls.push(`fetch #${input.number}`);
            const ref = `refs/pull/${input.number}/head`;
            const { commitSha } = yield* git.fetchRefCommit({ cwd: input.cwd, ref });
            return commitSha === input.headSha;
          }),
        numberedPullRequest: (input: { number: number }) =>
          Effect.sync(() => {
            hostCalls.push(`#${input.number}`);
            return Object.values(branchPullRequests).find(
              (pullRequest) => pullRequest.number === input.number,
            );
          }),
      } as unknown as GitManager.GitManager["Service"]),
      Effect.provideService(TerminalManager.TerminalManager, {
        listMetadata: Effect.sync(() => terminals),
      } as unknown as TerminalManager.TerminalManager["Service"]),
      Effect.provideService(PendingSettleScripts.PendingSettleScripts, {
        has: (threadId) => pendingSettleThreadIds.includes(threadId),
        track: () => (effect) => effect,
        unstarted: [],
        enqueue: () => Effect.void,
        settle: () => Effect.void,
      }),
      Effect.provideService(ServerActivation, Deferred.await(activated)),
      Effect.provideService(TaskFolders.TaskFolders, {
        find: (target: string) => taskFolders.find(target),
        remove: (input: Parameters<TaskFolders.TaskFolders["Service"]["remove"]>[0]) =>
          taskFolders.remove(input),
      } as unknown as TaskFolders.TaskFolders["Service"]),
    );
    return {
      service: Context.get(context, StorageCleanup.StorageCleanup),
      repo,
      setTaskFolders: (service: typeof taskFolders) => {
        taskFolders = service;
      },
      setTerminals: (next: TerminalSummary[]) =>
        Effect.sync(() => {
          terminals = next;
        }),
      editBeforeRemoval: () => {
        editBeforeRemoval = true;
      },
      setPendingSettleScripts: (threadIds: ReadonlyArray<string>) => {
        pendingSettleThreadIds = threadIds;
      },
      fs,
      worktree,
      config,
      command,
      enableFiles: () => {
        settings = {
          ...settings,
          storageCleanup: {
            ...settings.storageCleanup,
            browserArtifactsAfterDays: 8,
            logsAfterDays: 8,
          },
        };
      },
      setSettings: (next: Partial<typeof settings>) => {
        settings = { ...settings, ...next };
      },
      setPolicy: (worktreeKeepWhen: WorktreeKeepWhen) => {
        settings = {
          ...settings,
          storageCleanup: { ...settings.storageCleanup, worktreeKeepWhen },
        };
      },
      disable: () => {
        settings = {
          ...settings,
          storageCleanup: {
            ...settings.storageCleanup,
            worktreeAfterDays: null,
            worktreeOnDelete: false,
          },
        };
      },
      setThreads: (next: typeof threads) => {
        threads = next;
      },
      hostCalls,
      askedBranches,
      setOnBranchAsked: (hook: typeof onBranchAsked) => {
        onBranchAsked = hook;
      },
      stopHost: () => {
        hostAnswers = false;
      },
      setBranchPullRequests: (next: typeof branchPullRequests) => {
        branchPullRequests = next;
      },
      threadBranches: () => threads.map((thread) => thread.branch),
      setOnLiveCheck: (hook: Effect.Effect<void>) => {
        onLiveCheck = hook;
      },
      setOutboxStatus: (status: string | null) => {
        outboxStatus = status;
      },
      setScheduledThreadIds: (next: string[]) => {
        scheduledThreadIds = next;
      },
      setMailTasks: (next: string[]) => {
        mailTaskIds = next;
      },
      setDeletedThreads: (next: OrchestrationV2ThreadShell[]) => {
        deletedThreads = next;
      },
      setStoredWorktreePaths: (paths: string[]) => {
        storedWorktreePaths = paths;
      },
      setProjectRoots: (roots: string[]) => {
        projectRoots = roots;
      },
      setSessionLive: (live: boolean) => {
        sessionLive = live;
      },
      setOpenSessionCwd: (cwd: string | null) => {
        openSessionCwd = cwd;
      },
      openTerminal: (paths: { cwd: string; worktreePath: string | null }) =>
        Effect.sync(() => {
          const terminal: TerminalSummary = {
            threadId: "thread-1",
            terminalId: "terminal-1",
            status: "running",
            pid: 1,
            exitCode: null,
            exitSignal: null,
            hasRunningSubprocess: false,
            label: "Terminal",
            updatedAt: "2026-06-10T12:00:00.000Z",
            ...paths,
          };
          terminals = [
            ...terminals.filter(
              (entry) =>
                entry.threadId !== terminal.threadId || entry.terminalId !== terminal.terminalId,
            ),
            terminal,
          ];
        }),
      gitInspections: () => gitInspections,
      worktreeListCalls: () => [...worktreeListCalls],
      fullStatusCalls: () => fullStatusCalls,
      statusCommands: () => statusCommands,
      snapshotReads: () => snapshotReads,
      sessionLiveChecks: () => sessionLiveChecks,
      activate: (domainEvents: Stream.Stream<OrchestrationV2DomainEvent>) => {
        events = domainEvents;
        return Deferred.succeed(activated, undefined);
      },
    };
  });
const pausedMeasurementFixture = (storageCleanup?: StorageCleanupSettings) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const measuring = yield* Deferred.make<void>();
    const resume = yield* Deferred.make<void>();
    let measuredPath: string | undefined;
    const fixture = yield* cleanupFixture(storageCleanup).pipe(
      Effect.provideService(FileSystem.FileSystem, {
        ...fs,
        readDirectory: (directory, options) =>
          Effect.gen(function* () {
            if (directory === measuredPath) {
              yield* Deferred.succeed(measuring, undefined);
              yield* Deferred.await(resume);
            }
            return yield* fs.readDirectory(directory, options);
          }),
      }),
    );
    measuredPath = yield* fs.realPath(fixture.worktree);
    return { ...fixture, measuring, resume };
  });
const cleanupTestLayer = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "storage-cleanup-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const annexWorktree = Effect.fnUntraced(function* (
  fixture: Effect.Success<ReturnType<typeof cleanupFixture>>,
  worktree: string,
) {
  const adminDir = (yield* fixture.command(worktree, ["rev-parse", "--absolute-git-dir"])).stdout;
  yield* fixture.fs.remove(`${worktree}/.git`);
  yield* fixture.fs.symlink(adminDir.trim(), `${worktree}/.git`);
});

const runCleanupTest = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | FileSystem.FileSystem
    | Digest.Digest
    | ServerConfig.ServerConfig
    | GitVcsDriver.GitVcsDriver
    | Path.Path
    | Scope.Scope
  >,
) => effect.pipe(Effect.provide(cleanupTestLayer));

const legacyCheckpointRef = (threadId: string, turn: number) =>
  `${CHECKPOINT_REF_ROOT}/checkpoints/${Base64Url.encode(threadId)}/turn/${turn}`;

const checkpointCleanupFixture = Effect.fn("test.checkpointCleanupFixture")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fixture = yield* cleanupFixture(DEFAULT_SERVER_SETTINGS.storageCleanup, sql);
  const { repo, worktree, command } = fixture;
  const timestamp = DateTime.formatIso(at(0));
  yield* sql`INSERT INTO projection_projects ${sql.insert({
    project_id: "project-1",
    title: "Checkpoint cleanup",
    workspace_root: repo,
    scripts_json: "[]",
    created_at: timestamp,
    updated_at: timestamp,
    deleted_at: timestamp,
  })}`;
  const addThread = Effect.fn("test.addCheckpointThread")(function* (
    id: string,
    options: { deleted?: boolean; archived?: boolean; source?: string; legacyOnly?: boolean } = {},
  ) {
    const scopeId = CheckpointScopeId.make(`scope:${id}`);
    yield* sql`INSERT INTO orchestration_v2_projection_threads ${sql.insert({
      thread_id: id,
      project_id: "project-1",
      title: id,
      default_provider: "codex",
      runtime_mode: "full-access",
      interaction_mode: "default",
      created_at: timestamp,
      updated_at: timestamp,
      archived_at: options.archived ? timestamp : null,
      deleted_at: options.deleted ? timestamp : null,
      payload_json: JSON.stringify({
        worktreePath: worktree,
        forkedFrom: options.source ? { type: "run", threadId: options.source } : null,
      }),
    })}`;
    if (!options.legacyOnly)
      yield* sql`INSERT INTO orchestration_v2_projection_checkpoint_scopes ${sql.insert({
        scope_id: scopeId,
        thread_id: id,
        node_id: `node:${id}`,
        kind: "root_run",
        ordinal_within_parent: 0,
        advances_app_run_count: 1,
        created_at: timestamp,
        payload_json: JSON.stringify({ cwd: worktree }),
      })}`;
    const refs: string[] = options.legacyOnly
      ? [legacyCheckpointRef(id, 0)]
      : [
          yield* checkpointRefForScopeOrdinal({ scopeId, ordinalWithinScope: 0 }),
          yield* checkpointRefForScopeOrdinal({ scopeId, ordinalWithinScope: 1 }),
          legacyCheckpointRef(id, 0),
        ];
    for (const ref of refs) yield* command(repo, ["update-ref", ref, "HEAD"]);
    return refs;
  });
  const listRefs = () =>
    git
      .execute({
        operation: "cleanup-test.list-checkpoints",
        cwd: repo,
        args: ["for-each-ref", "--format=%(refname)", `${CHECKPOINT_REF_ROOT}/`],
        maxOutputBytes: 16 * 1024 * 1024,
      })
      .pipe(Effect.map(({ stdout }) => stdout.trim().split("\n").filter(Boolean).sort()));
  return { ...fixture, sql, addThread, listRefs };
});

describe("checkpoint ref cleanup", () => {
  it.live("prunes refs owned by deleted threads after their worktree is removed", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, repo, worktree, command, addThread, listRefs } =
          yield* checkpointCleanupFixture();
        const deleted = yield* addThread("deleted", { deleted: true });
        yield* addThread("imported-deleted", { deleted: true, legacyOnly: true });
        const active = yield* addThread("active");
        const retained = [
          ...active,
          ...(yield* addThread("archived", { archived: true })),
          legacyCheckpointRef("unknown-owner", 0),
        ];
        const fs = yield* FileSystem.FileSystem;
        const indexRoot = CheckpointCaptureIndex.storeRoot(yield* Path.Path, `${repo}/.git`);
        const captureIndexOf = (ref: string) =>
          `${indexRoot}/${CheckpointCaptureIndex.scopeDirectoryPrefix(ref.slice(0, ref.lastIndexOf("/") + 1))}cwd`;
        for (const ref of [deleted.at(-1)!, active.at(-1)!]) {
          yield* fs.makeDirectory(captureIndexOf(ref), { recursive: true });
        }
        yield* command(repo, ["update-ref", retained.at(-1)!, "HEAD"]);
        yield* command(repo, ["pack-refs", "--all"]);
        yield* command(repo, ["worktree", "remove", worktree]);
        yield* service.runNow;
        expect(yield* listRefs()).toEqual(retained.sort());
        // A deleted thread's capture index goes with its refs; a live thread keeps its own.
        expect(yield* fs.exists(captureIndexOf(deleted.at(-1)!))).toBe(false);
        expect(yield* fs.exists(captureIndexOf(active.at(-1)!))).toBe(true);
      }).pipe(Effect.provide(Sqlite.layerMemory)),
    ),
  );

  it.live("keeps deleted fork ancestry while a live or archived descendant needs it", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, sql, addThread, listRefs } = yield* checkpointCleanupFixture();
        const root = yield* addThread("root", { deleted: true });
        const intermediate = yield* addThread("intermediate", { deleted: true, source: "root" });
        const child = yield* addThread("child", { archived: true, source: "intermediate" });
        yield* service.runNow;
        expect(yield* listRefs()).toEqual([...root, ...intermediate, ...child].sort());
        yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = 'deleted' WHERE thread_id = 'child'`;
        yield* service.runNow;
        expect(yield* listRefs()).toEqual([]);
      }).pipe(Effect.provide(Sqlite.layerMemory)),
    ),
  );

  it.live("cleans many deleted checkpoint scopes without removing live refs", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, addThread, listRefs } = yield* checkpointCleanupFixture();
        const retained = yield* addThread("active");
        // Each deleted thread has two owned ref prefixes; exceed the targeted query limit.
        for (let index = 0; index < 33; index++) {
          yield* addThread(`deleted-${index}`, { deleted: true });
        }
        yield* service.runNow;
        expect(yield* listRefs()).toEqual(retained.toSorted());
      }).pipe(Effect.provide(Sqlite.layerMemory)),
    ),
  );
});

it.live.each(["repository", "uppercase", "bare"] as const)(
  "keeps a worktree holding an ignored nested %s",
  (kind) =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, fs, repo, worktree, command, setPolicy } = yield* cleanupFixture();
        setPolicy("tracked-changes");
        const nested = `${worktree}/dist/nested`;
        if (kind === "uppercase") {
          yield* command(repo, ["worktree", "add", "-b", "nested", nested]);
        } else {
          yield* command(repo, [
            "clone",
            "--no-hardlinks",
            ...(kind === "bare" ? ["--bare"] : []),
            repo,
            nested,
          ]);
        }
        if (kind === "uppercase") yield* fs.rename(`${nested}/.git`, `${nested}/.GIT`);
        yield* fs.writeFileString(`${nested}/uncommitted.txt`, "irreplaceable work\n");
        expect((yield* command(worktree, ["status", "--porcelain"])).stdout).toBe("");
        const report = yield* service.runNow;
        expect(report.entries.find((entry) => entry.path === worktree)).toMatchObject({
          outcome: "kept",
          reason: "Contains a nested Git repository",
        });
        expect(yield* fs.readFileString(`${nested}/uncommitted.txt`)).toBe("irreplaceable work\n");
        expect(
          (yield* command(nested, [
            ...(kind === "uppercase"
              ? [
                  `--git-dir=${(yield* fs.readFileString(`${nested}/.GIT`)).trim().slice(8)}`,
                  "--work-tree=.",
                ]
              : []),
            "-c",
            "safe.bareRepository=all",
            "rev-parse",
            "--is-bare-repository",
          ])).stdout.trim(),
        ).toBe(String(kind === "bare"));
      }),
    ),
);

const submoduleCleanupFixture = () =>
  Effect.gen(function* () {
    const fixture = yield* cleanupFixture();
    const { command, repo, worktree } = fixture;
    const submodule = `${worktree}/module`;
    const child = `${submodule}/child`;
    for (const [cwd, name] of [
      [worktree, "module"],
      [submodule, "child"],
    ] as const) {
      yield* command(cwd, ["-c", "protocol.file.allow=always", "submodule", "add", repo, name]);
      yield* command(`${cwd}/${name}`, ["config", "user.name", "Cleanup test"]);
      yield* command(`${cwd}/${name}`, ["config", "user.email", "cleanup@example.test"]);
    }
    const recordSubmodules = () =>
      Effect.gen(function* () {
        yield* command(submodule, ["commit", "-am", "record child"]);
        yield* command(submodule, ["push", "origin", "HEAD:submodule"]);
        yield* command(worktree, ["commit", "-am", "record module"]);
        // Landed, so only the submodules decide.
        yield* command(repo, ["merge", "--ff-only", "feature"]);
      });
    yield* recordSubmodules();
    return { ...fixture, submodule, child, recordSubmodules };
  });

it.live("removes a task folder's clean worktrees and keeps the one with uncommitted work", () =>
  runCleanupTest(
    Effect.gen(function* () {
      const { service, fs, repo, command, setTaskFolders, setThreads } = yield* cleanupFixture();
      const trackedRepository = Effect.fnUntraced(function* (name: string) {
        const folder = `${repo}/dist/${name}`;
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* command(folder, ["init", "-b", "main"]);
        yield* command(folder, ["config", "user.email", "cleanup@example.test"]);
        yield* command(folder, ["config", "user.name", "Cleanup test"]);
        yield* fs.writeFileString(`${folder}/tracked.txt`, "original\n");
        yield* command(folder, ["add", "."]);
        yield* command(folder, ["commit", "-m", "initial"]);
        return { name, path: folder };
      });
      const api = yield* trackedRepository("api");
      const web = yield* trackedRepository("web");
      const context = yield* Layer.build(
        layerTaskFoldersWithGit({
          workspaceRoot: repo,
          trackedFolders: [api, web],
          thread: null,
        }).pipe(Layer.provide(NodeCrypto.layer)),
      );
      const taskFolders = Context.get(context, TaskFolders.TaskFolders);
      const plan = yield* taskFolders.plan({ projectId: ProjectId.make("project-1") });
      const { taskFolder } = yield* taskFolders.create({
        plan: plan!,
        branch: "task",
        projectStart: { refName: "main", baseRefName: "main" },
        startFromOrigin: false,
        projectCommands: "permitted",
      });
      const root = taskFolder.root;
      setTaskFolders(taskFolders);
      setThreads([
        shell({ branch: "task", worktreePath: root }),
        shell({
          id: ThreadId.make("thread-recent-checkout"),
          branch: "task",
          worktreePath: `${root}/dist/api`,
          lineage: {
            rootThreadId: ThreadId.make("thread-recent-checkout"),
            parentThreadId: null,
            relationshipToParent: null,
          },
          createdAt: at(-DAY_MS),
          updatedAt: at(-DAY_MS),
        }),
      ]);
      const shared = yield* service.runNow;
      expect(shared.entries.find((entry) => entry.path === root)).toMatchObject({
        outcome: "kept",
        reason: "Shared by 2 threads",
      });
      expect(yield* fs.exists(`${root}/dist/api/tracked.txt`)).toBe(true);

      // A nested worktree's uncommitted work must survive its thread's cleanup.
      yield* fs.writeFileString(`${root}/dist/api/tracked.txt`, "uncommitted\n");
      setTaskFolders(taskFolders);
      setThreads([shell({ branch: "task", worktreePath: root })]);

      const report = yield* service.runNow;

      expect(
        report.entries
          .filter((entry) => entry.path?.startsWith(root))
          .map(({ path, outcome, reason }) => ({ path, outcome, reason }))
          .toSorted((left, right) => left.path!.localeCompare(right.path!)),
      ).toEqual([
        { path: root, outcome: "kept", reason: "Holds a repository that was kept" },
        {
          path: `${root}/dist/api`,
          outcome: "kept",
          reason: "Has uncommitted changes (1 file)",
        },
        { path: `${root}/dist/web`, outcome: "removed", reason: expect.any(String) },
      ]);
      expect(
        report.entries.find((entry) => entry.path === `${root}/dist/web`)?.bytes,
      ).toBeGreaterThan(0);
      expect(yield* fs.readFileString(`${root}/dist/api/tracked.txt`)).toBe("uncommitted\n");
      expect(yield* fs.exists(`${root}/dist/web`)).toBe(false);
      // The thread is alive, so the record keeps the whole layout for when it resumes.
      expect((yield* taskFolders.find(root))?.repositories).toHaveLength(2);

      yield* command(`${root}/dist/api`, ["checkout", "--", "tracked.txt"]);
      // Git deletes the checkout, then fails on metadata it cannot delete.
      const adminDir = (yield* command(`${root}/dist/api`, [
        "rev-parse",
        "--absolute-git-dir",
      ])).stdout.trim();
      const stuck = `${adminDir}/scratch`;
      yield* fs.makeDirectory(stuck);
      yield* fs.writeFileString(`${stuck}/f`, "x\n");
      yield* fs.chmod(stuck, 0o555);
      yield* Effect.addFinalizer(() => fs.chmod(stuck, 0o755).pipe(Effect.ignore));
      const second = yield* service.runNow;

      expect(second.entries.filter((entry) => entry.path?.startsWith(root))).toEqual(
        [`${root}/dist/api`, root].map((path) =>
          expect.objectContaining({ path, outcome: "kept" }),
        ),
      );
      expect(yield* fs.exists(`${root}/dist/api`)).toBe(false);
      // The checkout is gone, so the folder goes and only the record keeps the metadata in view.
      expect(
        (yield* service.runNow).entries.filter((entry) => entry.path?.startsWith(root)),
      ).toEqual(
        [
          { path: `${root}/dist/api`, outcome: "failed" },
          { path: root, outcome: "removed" },
        ].map((entry) => expect.objectContaining(entry)),
      );
      expect(yield* fs.exists(root)).toBe(false);
      yield* fs.chmod(stuck, 0o755);
      expect((yield* service.runNow).entries).toEqual([
        expect.objectContaining({ path: `${root}/dist/api`, outcome: "removed" }),
      ]);
      expect(yield* fs.exists(adminDir)).toBe(false);
      expect(yield* fs.readFileString(`${api.path}/tracked.txt`)).toBe("original\n");
    }),
  ),
);

it.live.each([
  {
    name: "removes a task folder whose thread's pull request was merged",
    trackedCommit: false,
    outcome: "removed",
  },
  {
    name: "keeps a merged task folder whose tracked checkout has an unpushed commit",
    trackedCommit: true,
    outcome: "kept",
  },
  {
    name: "removes a task folder detached at the head of a squash-merged pull request with its branch deleted",
    trackedCommit: false,
    detachedReview: true,
    outcome: "removed",
  },
] as const)("$name", ({ trackedCommit, outcome, ...row }) =>
  runCleanupTest(
    Effect.gen(function* () {
      const { service, fs, repo, command, setTaskFolders, setThreads, setBranchPullRequests } =
        yield* cleanupFixture({
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          worktreeOnMerge: true,
          worktreeOnDelete: true,
          worktreeAfterDays: null,
          worktreeSettledAfterDays: null,
        });
      const remote = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-remote-" });
      yield* command(remote, ["init", "--bare", "-b", "main"]);
      yield* command(repo, ["remote", "add", "origin", remote]);
      yield* command(repo, ["push", "origin", "main"]);
      const folder = `${repo}/dist/api`;
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* command(folder, ["init", "-b", "main"]);
      yield* command(folder, ["config", "user.email", "cleanup@example.test"]);
      yield* command(folder, ["config", "user.name", "Cleanup test"]);
      yield* fs.writeFileString(`${folder}/tracked.txt`, "original\n");
      yield* command(folder, ["add", "."]);
      yield* command(folder, ["commit", "-m", "initial"]);
      const context = yield* Layer.build(
        layerTaskFoldersWithGit({
          workspaceRoot: repo,
          trackedFolders: [{ name: "api", path: folder }],
          thread: null,
        }).pipe(Layer.provide(NodeCrypto.layer)),
      );
      const taskFolders = Context.get(context, TaskFolders.TaskFolders);
      const plan = yield* taskFolders.plan({ projectId: ProjectId.make("project-1") });
      const { taskFolder } = yield* taskFolders.create({
        plan: plan!,
        branch: "task",
        projectStart: { refName: "main", baseRefName: "main" },
        startFromOrigin: false,
        projectCommands: "permitted",
      });
      const root = taskFolder.root;
      const projectCheckout = taskFolder.projectPath;
      if (trackedCommit) {
        const trackedCheckout = taskFolder.repositories[0]!.worktreePath;
        yield* fs.writeFileString(`${trackedCheckout}/tracked.txt`, "unpushed\n");
        yield* command(trackedCheckout, ["commit", "-am", "unpushed"]);
      }
      // The project's branch was pushed, reviewed and merged.
      yield* fs.writeFileString(`${projectCheckout}/tracked.txt`, "shipped\n");
      yield* command(projectCheckout, ["commit", "-am", "ship"]);
      yield* command(projectCheckout, ["push", "origin", "task"]);
      const headSha = (yield* command(repo, ["rev-parse", "task"])).stdout.trim();
      const detachedReview = "detachedReview" in row;
      if (detachedReview) {
        yield* command(projectCheckout, ["checkout", "--detach"]);
        yield* command(repo, ["merge", "--squash", "task"]);
        yield* command(repo, ["commit", "-m", "squash pull request"]);
        yield* command(repo, ["branch", "-D", "task"]);
        yield* command(repo, ["push", "origin", "--delete", "task"]);
      } else {
        yield* command(repo, ["merge", "--no-ff", "-m", "merge pull request", "task"]);
      }
      yield* command(repo, ["push", "origin", "main"]);
      setBranchPullRequests({
        task: {
          number: 7,
          title: "Task",
          url: "https://github.com/example/repo/pull/7",
          baseRef: "main",
          headRef: "task",
          headSha,
          state: "merged",
          repositoryKey: null,
          updatedAt: "2026-06-08T12:00:00.000Z",
        } as GitManager.GitBranchPullRequest,
      });
      setTaskFolders(taskFolders);
      setThreads([
        shell({
          branch: detachedReview ? "yunoo/review-task" : "task",
          worktreePath: projectCheckout,
          status: "completed",
          createdAt: at(-3 * DAY_MS),
          latestRunCompletedAt: at(-2 * DAY_MS),
          updatedAt: at(-2 * DAY_MS),
        }),
      ]);

      const report = yield* service.runNow;

      expect(report.entries.find((entry) => entry.path === root)).toMatchObject({ outcome });
      expect(yield* fs.exists(root)).toBe(outcome === "kept");
    }),
  ),
);

const mergedTaskFolderWithNestedCheckout = (
  unregisteredGitlinkFiles: boolean,
  withTeardown?: "gitlink" | "ignored checkout",
  deleteWhileEdited = false,
) =>
  runCleanupTest(
    Effect.gen(function* () {
      const ignoredNestedCheckout = withTeardown === "ignored checkout";
      const {
        service,
        fs,
        repo,
        command,
        setTaskFolders,
        setThreads,
        setDeletedThreads,
        setBranchPullRequests,
      } = yield* cleanupFixture({
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        ...(ignoredNestedCheckout ? { worktreeKeepWhen: "tracked-changes" } : {}),
        worktreeOnMerge: true,
        worktreeOnDelete: true,
        worktreeAfterDays: null,
        worktreeSettledAfterDays: null,
      });
      const remote = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-remote-" });
      yield* command(remote, ["init", "--bare", "-b", "main"]);
      yield* command(repo, ["remote", "add", "origin", remote]);
      const folder = `${repo}/nested`;
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* command(folder, ["init", "-b", "main"]);
      yield* command(folder, ["config", "user.email", "cleanup@example.test"]);
      yield* command(folder, ["config", "user.name", "Cleanup test"]);
      yield* fs.writeFileString(`${folder}/tracked.txt`, "original\n");
      if (ignoredNestedCheckout) yield* fs.writeFileString(`${folder}/.gitignore`, "/task-cache\n");
      yield* command(folder, ["add", "."]);
      yield* command(folder, ["commit", "-m", "initial"]);
      if (ignoredNestedCheckout) {
        yield* fs.writeFileString(`${repo}/.gitignore`, "/nested/\n");
        yield* command(repo, ["add", ".gitignore"]);
      } else {
        // An embedded repository added without a .gitmodules entry is recorded as a gitlink.
        yield* command(repo, ["add", "nested"]);
      }
      if (unregisteredGitlinkFiles) {
        const commit = (yield* command(folder, ["rev-parse", "HEAD"])).stdout.trim();
        yield* command(repo, ["update-index", "--add", "--cacheinfo", `160000,${commit},other`]);
      }
      if (withTeardown) {
        yield* fs.writeFileString(
          `${repo}/layout.cjs`,
          `const { execFileSync } = require("node:child_process");
const { statSync, unlinkSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { YUNOO_WORKTREE_PROJECT_PATH: project, YUNOO_WORKTREE_BRANCH: branch } = process.env;
const nested = join(project, "nested");
const [operation, requiredFile] = process.argv.slice(2);
if (operation === "create") {
  execFileSync("git", ["worktree", "add", "-b", branch, project, "main"]);
  execFileSync("git", ["-C", "nested", "worktree", "add", "-b", branch, nested, "main"]);
  writeFileSync("task-cache", "");
} else {
  statSync(join(nested, requiredFile));
  unlinkSync("task-cache");
}`,
        );
        yield* fs.writeFileString(
          `${repo}/yunoo.json`,
          JSON.stringify({
            worktreeLayout: {
              create: "node layout.cjs create",
              remove: `node layout.cjs remove ${ignoredNestedCheckout ? "task-cache" : "tracked.txt"}`,
            },
          }),
        );
        yield* command(repo, ["add", "yunoo.json", "layout.cjs"]);
      }
      yield* command(repo, ["commit", "-m", "configure nested checkout"]);
      yield* command(repo, ["push", "origin", "main"]);
      const context = yield* Layer.build(
        layerTaskFoldersWithGit({
          workspaceRoot: repo,
          trackedFolders: [{ name: "nested", path: folder }],
          thread: null,
        }).pipe(Layer.provide(NodeCrypto.layer)),
      );
      if (withTeardown) yield* Effect.provideContext(approveLayoutCommands, context);
      const taskFolders = Context.get(context, TaskFolders.TaskFolders);
      const plan = yield* taskFolders.plan({ projectId: ProjectId.make("project-1") });
      const { taskFolder } = yield* taskFolders.create({
        plan: plan!,
        branch: "task",
        projectStart: { refName: "main", baseRefName: "main" },
        startFromOrigin: false,
        projectCommands: "permitted",
      });
      const root = taskFolder.root;
      const projectCheckout = taskFolder.projectPath;
      if (withTeardown) expect(yield* fs.exists(`${repo}/task-cache`)).toBe(true);
      if (ignoredNestedCheckout)
        yield* fs.writeFileString(`${projectCheckout}/nested/task-cache`, "");
      // Git status cannot see files inside a gitlink directory without its own repository.
      if (unregisteredGitlinkFiles)
        yield* fs.writeFileString(`${projectCheckout}/other/precious.txt`, "local\n");
      if (deleteWhileEdited) {
        setTaskFolders(taskFolders);
        setThreads([]);
        setDeletedThreads([
          shell({ branch: "task", worktreePath: projectCheckout, deletedAt: at(-DAY_MS) }),
        ]);
        yield* fs.writeFileString(`${projectCheckout}/tracked.txt`, "uncommitted\n");
        yield* service.runNow;
        expect(yield* fs.readFileString(`${projectCheckout}/tracked.txt`)).toBe("uncommitted\n");
        expect(yield* fs.exists(`${projectCheckout}/nested`)).toBe(false);

        yield* command(projectCheckout, ["restore", "tracked.txt"]);
        yield* service.runNow;
        expect(yield* fs.exists(root)).toBe(false);
        return;
      }
      yield* fs.writeFileString(`${projectCheckout}/tracked.txt`, "shipped\n");
      yield* command(projectCheckout, ["commit", "-m", "ship", "--", "tracked.txt"]);
      yield* command(projectCheckout, ["push", "origin", "task"]);
      yield* command(repo, ["merge", "--no-ff", "-m", "merge pull request", "task"]);
      yield* command(repo, ["push", "origin", "main"]);
      setBranchPullRequests({
        task: {
          number: 7,
          title: "Task",
          url: "https://github.com/example/repo/pull/7",
          baseRef: "main",
          headRef: "task",
          headSha: (yield* command(repo, ["rev-parse", "task"])).stdout.trim(),
          state: "merged",
          repositoryKey: null,
          updatedAt: "2026-06-08T12:00:00.000Z",
        } as GitManager.GitBranchPullRequest,
      });
      setTaskFolders(taskFolders);
      setThreads([
        shell({
          branch: "task",
          worktreePath: projectCheckout,
          status: "completed",
          createdAt: at(-3 * DAY_MS),
          latestRunCompletedAt: at(-2 * DAY_MS),
          updatedAt: at(-2 * DAY_MS),
        }),
      ]);

      const report = yield* service.runNow;

      if (withTeardown) expect(yield* fs.exists(`${repo}/task-cache`)).toBe(false);
      if (unregisteredGitlinkFiles) {
        expect(report.entries.find((entry) => entry.path === root)).toMatchObject({
          outcome: "kept",
        });
        expect(yield* fs.exists(`${projectCheckout}/other/precious.txt`)).toBe(true);
        return;
      }
      expect(report.entries.find((entry) => entry.path === root)).toMatchObject({
        outcome: "removed",
      });
      expect(yield* fs.exists(root)).toBe(false);
    }),
  );

it.live(
  "removes a merged task folder whose outer repository records a tracked folder as a gitlink",
  () => mergedTaskFolderWithNestedCheckout(false),
);

it.live(
  "keeps a merged task folder whose checkout has files inside another repository's gitlink",
  () => mergedTaskFolderWithNestedCheckout(true),
);

it.live.each(["gitlink", "ignored checkout"] as const)(
  "runs the approved layout teardown before removing a merged nested checkout (%s)",
  (layout) => mergedTaskFolderWithNestedCheckout(false, layout),
);

it.live("finishes deleting a task folder after edits in the outer checkout are reverted", () =>
  mergedTaskFolderWithNestedCheckout(false, undefined, true),
);

it.live("removes clean submodules recursively, including deinitialized repositories", () =>
  runCleanupTest(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const git = yield* GitVcsDriver.GitVcsDriver;
      let editedDuringClean = false;
      const { service, repo, worktree, submodule, command, recordSubmodules, setPolicy } =
        yield* submoduleCleanupFixture().pipe(
          Effect.provideService(GitVcsDriver.GitVcsDriver, {
            ...git,
            execute: (input) =>
              git.execute(input).pipe(
                Effect.tap(() => {
                  if (input.args[0] !== "clean") return Effect.void;
                  editedDuringClean = true;
                  return fs.writeFileString(`${input.cwd}/tracked.txt`, "late edit\n");
                }),
              ),
          }),
        );
      setPolicy("tracked-changes");
      yield* fs.writeFileString(`${worktree}/.env`, "ignored\n");
      yield* command(submodule, [
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        repo,
        "stored",
      ]);
      const legacy = `${worktree}/legacy`;
      yield* command(repo, ["clone", "--no-hardlinks", repo, legacy]);
      yield* command(worktree, ["submodule", "add", repo, "legacy"]);
      expect((yield* fs.stat(`${legacy}/.git`)).type).toBe("Directory");
      yield* command(legacy, [
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        repo,
        "child",
      ]);
      yield* command(legacy, [
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        repo,
        "stored",
      ]);
      yield* command(legacy, [
        "-c",
        "user.name=Cleanup test",
        "-c",
        "user.email=cleanup@example.test",
        "commit",
        "-am",
        "record legacy children",
      ]);
      yield* command(legacy, ["push", "origin", "HEAD:legacy"]);
      yield* command(legacy, ["submodule", "deinit", "stored"]);
      yield* recordSubmodules();
      yield* command(submodule, ["submodule", "deinit", "stored"]);
      const checkpoint = (yield* command(submodule, [
        "commit-tree",
        "HEAD^{tree}",
        "-p",
        "HEAD",
        "-m",
        "checkpoint",
      ])).stdout.trim();
      yield* command(submodule, ["update-ref", `${CHECKPOINT_REFS_PREFIX}/test`, checkpoint]);
      const admin = (yield* command(worktree, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
      const report = yield* service.runNow;
      expect(editedDuringClean).toBe(false);
      expect(report.entries.find((entry) => entry.path === worktree)).toMatchObject({
        outcome: "removed",
      });
      expect(report.counts).toEqual({ removed: 1, kept: 0, failed: 0 });
      expect(yield* fs.exists(worktree)).toBe(false);
      expect(yield* fs.exists(admin)).toBe(false);
    }),
  ),
);

it.live("keeps nested submodule files protected by the current keep rule", () =>
  runCleanupTest(
    Effect.gen(function* () {
      const { service, fs, worktree, submodule, child, command, setPolicy } =
        yield* submoduleCleanupFixture();
      setPolicy("tracked-changes");
      yield* fs.writeFileString(`${child}/tracked.txt`, "local edit\n");
      expect(
        (yield* service.runNow).entries.find((entry) => entry.path === worktree),
      ).toMatchObject({ outcome: "kept" });
      expect(yield* fs.readFileString(`${child}/tracked.txt`)).toBe("local edit\n");
      yield* fs.writeFileString(`${child}/tracked.txt`, "original\n");
      setPolicy("any-local-files");
      yield* fs.writeFileString(`${child}/.env`, "local secret\n");
      expect(
        (yield* service.runNow).entries.find((entry) => entry.path === worktree),
      ).toMatchObject({ outcome: "kept" });
      expect(yield* fs.readFileString(`${child}/.env`)).toBe("local secret\n");

      yield* fs.remove(`${child}/.env`);
      yield* command(submodule, ["submodule", "deinit", "child"]);
      yield* fs.writeFileString(`${child}/.env`, "secret after deinit\n");
      const report = yield* service.runNow;
      expect({
        outcome: report.entries.find((entry) => entry.path === worktree)?.outcome,
        contents: (yield* fs.exists(`${child}/.env`))
          ? yield* fs.readFileString(`${child}/.env`)
          : null,
      }).toEqual({ outcome: "kept", contents: "secret after deinit\n" });

      yield* fs.remove(`${child}/.env`);
      setPolicy("uncommitted-changes");
      yield* fs.writeFileString(`${child}/notes.txt`, "notes after deinit\n");
      const untrackedReport = yield* service.runNow;
      expect({
        outcome: untrackedReport.entries.find((entry) => entry.path === worktree)?.outcome,
        contents: (yield* fs.exists(`${child}/notes.txt`))
          ? yield* fs.readFileString(`${child}/notes.txt`)
          : null,
      }).toEqual({ outcome: "kept", contents: "notes after deinit\n" });
    }),
  ),
);

it.live("keeps unpushed submodule history after checkout and deinitialization", () =>
  runCleanupTest(
    Effect.gen(function* () {
      const { service, fs, worktree, submodule, child, command, recordSubmodules } =
        yield* submoduleCleanupFixture();
      yield* command(child, ["checkout", "-b", "local-only"]);
      yield* fs.writeFileString(`${child}/tracked.txt`, "unpublished work\n");
      yield* command(child, ["commit", "-am", "local work"]);
      const local = (yield* command(child, ["rev-parse", "HEAD"])).stdout.trim();
      yield* recordSubmodules();
      expect(
        (yield* service.runNow).entries.find((entry) => entry.path === worktree),
      ).toMatchObject({ outcome: "kept", reason: expect.stringContaining("remote-tracking") });
      expect(yield* fs.readFileString(`${child}/tracked.txt`)).toBe("unpublished work\n");

      yield* command(child, ["checkout", "main"]);
      yield* recordSubmodules();
      expect(
        (yield* service.runNow).entries.find((entry) => entry.path === worktree),
      ).toMatchObject({ outcome: "kept", reason: expect.stringContaining("remote-tracking") });
      const childGit = (yield* command(child, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
      yield* command(submodule, ["submodule", "deinit", "child"]);
      expect(
        (yield* service.runNow).entries.find((entry) => entry.path === worktree),
      ).toMatchObject({ outcome: "kept", reason: expect.stringContaining("remote-tracking") });
      expect(
        (yield* command(worktree, [
          "--git-dir",
          childGit,
          "rev-parse",
          "refs/heads/local-only",
        ])).stdout.trim(),
      ).toBe(local);
      expect(
        (yield* command(worktree, ["--git-dir", childGit, "show", "local-only:tracked.txt"]))
          .stdout,
      ).toBe("unpublished work\n");
      yield* command(worktree, ["--git-dir", childGit, "branch", "-D", "local-only"]);
      expect(
        (yield* service.runNow).entries.find((entry) => entry.path === worktree),
      ).toMatchObject({ outcome: "kept", reason: expect.stringContaining("remote-tracking") });
      expect(
        (yield* command(worktree, ["--git-dir", childGit, "show", `${local}:tracked.txt`])).stdout,
      ).toBe("unpublished work\n");
    }),
  ),
);

describe("subagent worktree ownership", () => {
  it.effect.each([
    "child",
    "grandchild",
    "immediate",
    "active-parent",
    "recent-settle",
    "settle-grace",
    "recent-child-activity",
    "running-child",
    "pending-child",
    "running-parent",
    "pending-parent",
    "unsettled-child",
    "pinned-child",
    "fork",
    "missing-parent",
    "cycle",
  ] as const)("checks isolated subagent settlement (%s)", (scenario) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture({
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        worktreeSettledAfterDays: scenario === "immediate" ? 0 : 8,
      });
      const root = shell({
        settledAt:
          scenario === "active-parent"
            ? null
            : scenario === "recent-settle" || scenario === "settle-grace"
              ? at(-30_000)
              : scenario === "immediate"
                ? at(-120_000)
                : at(-20 * DAY_MS),
        settledOverride: scenario === "active-parent" ? null : "settled",
        updatedAt: scenario === "settle-grace" ? at(-30_000) : at(-10 * DAY_MS),
      });
      const child = shell({
        id: ThreadId.make("child"),
        branch: "feature",
        worktreePath: fixture.worktree,
        lineage: {
          parentThreadId:
            scenario === "missing-parent"
              ? ThreadId.make("missing")
              : scenario === "cycle"
                ? ThreadId.make("child")
                : ["grandchild", "running-parent", "pending-parent"].includes(scenario)
                  ? ThreadId.make("middle")
                  : root.id,
          rootThreadId: root.id,
          relationshipToParent: scenario === "fork" ? "fork" : "subagent",
        },
        status: scenario === "running-child" ? "running" : "completed",
        pendingBackgroundTasks:
          scenario === "pending-child" ? [{ taskId: "task", kind: "command" }] : [],
        latestRunCompletedAt: scenario === "recent-child-activity" ? at(-2 * DAY_MS) : null,
        settledOverride: scenario === "unsettled-child" ? "active" : null,
        pinnedAt: scenario === "pinned-child" ? at(-DAY_MS) : null,
      });
      const middle = shell({
        id: ThreadId.make("middle"),
        status: scenario === "running-parent" ? "running" : "idle",
        pendingBackgroundTasks:
          scenario === "pending-parent" ? [{ taskId: "task", kind: "command" }] : [],
        lineage: {
          parentThreadId: root.id,
          rootThreadId: root.id,
          relationshipToParent: "subagent",
        },
      });
      fixture.setThreads([child, middle, root]);
      const report = yield* fixture.service.runNow;
      const removed = ["child", "grandchild", "immediate"].includes(scenario);
      expect(yield* fixture.fs.exists(fixture.worktree)).toBe(!removed);
      expect(report.entries[0]).toMatchObject({
        threadId: child.id,
        outcome: removed ? "removed" : "kept",
        reason: removed
          ? scenario === "immediate"
            ? "Settled for 0 days"
            : "Settled for 20 days"
          : scenario === "settle-grace"
            ? "Settled moments ago"
            : scenario === "recent-settle"
              ? "Settled for 0 of 8 days"
              : scenario === "recent-child-activity"
                ? "Settled for 2 of 8 days"
                : scenario === "running-child" || scenario === "pending-child"
                  ? "Thread is running or has pending work"
                  : "Not settled",
      });
    }).pipe(Effect.provide(cleanupTestLayer)),
  );

  it.effect.each(["merge", "squash"] as const)(
    "removes an isolated subagent worktree whose branch reached the default branch through its parent's merged pull request (%s)",
    (strategy) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* cleanupFixture({
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          worktreeOnMerge: true,
          worktreeOnDelete: true,
          worktreeAfterDays: 30,
        });
        const { repo, worktree, command, fs } = fixture;
        const remote = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-remote-" });
        yield* command(remote, ["init", "--bare", "-b", "main"]);
        yield* command(repo, ["remote", "add", "origin", remote]);
        yield* command(repo, ["push", "origin", "main"]);
        yield* fs.writeFileString(`${worktree}/tracked.txt`, "subagent work\n");
        yield* command(worktree, ["commit", "-am", "subagent work"]);
        // The parent merges the subagent's branch into its own and ships one pull request.
        yield* command(repo, ["branch", "parent-branch", "main"]);
        yield* command(repo, ["checkout", "parent-branch"]);
        yield* command(repo, ["merge", "--no-ff", "-m", "merge subagent", "feature"]);
        yield* command(repo, ["checkout", "main"]);
        if (strategy === "merge") {
          yield* command(repo, [
            "merge",
            "--no-ff",
            "-m",
            "merge parent pull request",
            "parent-branch",
          ]);
        } else {
          yield* command(repo, ["merge", "--squash", "parent-branch"]);
          yield* command(repo, ["commit", "-m", "squash parent pull request"]);
        }
        yield* command(repo, ["push", "origin", "main"]);
        const parentHead = (yield* command(repo, ["rev-parse", "parent-branch"])).stdout.trim();
        fixture.setBranchPullRequests({
          "parent-branch": {
            number: 7,
            title: "Parent work",
            url: "https://github.com/example/repo/pull/7",
            baseRef: "main",
            headRef: "parent-branch",
            headSha: parentHead,
            state: "merged",
            repositoryKey: null,
            updatedAt: "2026-06-08T12:00:00.000Z",
          } as GitManager.GitBranchPullRequest,
        });
        const parent = shell({
          branch: "parent-branch",
          status: "completed",
          settledAt: at(-DAY_MS),
          createdAt: at(-3 * DAY_MS),
          updatedAt: at(-DAY_MS),
        });
        const child = shell({
          id: ThreadId.make("child"),
          branch: "feature",
          worktreePath: worktree,
          status: "completed",
          createdAt: at(-3 * DAY_MS),
          latestRunCompletedAt: at(-2 * DAY_MS),
          updatedAt: at(-2 * DAY_MS),
          lineage: {
            parentThreadId: parent.id,
            rootThreadId: parent.id,
            relationshipToParent: "subagent",
          },
        });
        fixture.setThreads([child, parent]);

        const report = yield* fixture.service.runNow;
        expect(report.entries.find((entry) => entry.threadId === child.id)).toMatchObject({
          outcome: "removed",
        });
        expect(yield* fs.exists(worktree)).toBe(false);
      }).pipe(Effect.provide(cleanupTestLayer)),
  );

  it.effect(
    "removes a detached review worktree whose commit is the head of a squash-merged pull request with its branch deleted",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* cleanupFixture({
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          worktreeOnMerge: true,
          worktreeOnDelete: true,
          worktreeAfterDays: 30,
        });
        const { repo, worktree, command, fs } = fixture;
        const remote = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-remote-" });
        yield* command(remote, ["init", "--bare", "-b", "main"]);
        yield* command(repo, ["remote", "add", "origin", remote]);
        yield* command(repo, ["push", "origin", "main"]);
        // Someone else's pull request branch, with two commits so the squash has its own patch id.
        yield* command(repo, ["branch", "pr-branch", "main"]);
        yield* command(repo, ["checkout", "pr-branch"]);
        yield* fs.writeFileString(`${repo}/tracked.txt`, "first\n");
        yield* command(repo, ["commit", "-am", "first"]);
        yield* fs.writeFileString(`${repo}/tracked.txt`, "second\n");
        yield* command(repo, ["commit", "-am", "second"]);
        yield* command(repo, ["push", "origin", "pr-branch"]);
        const prHead = (yield* command(repo, ["rev-parse", "pr-branch"])).stdout.trim();
        // The review worktree checks out the pull request head detached.
        yield* command(worktree, ["checkout", "--detach", prHead]);
        yield* command(repo, ["checkout", "main"]);
        yield* command(repo, ["branch", "-D", "feature"]);
        yield* command(repo, ["merge", "--squash", "pr-branch"]);
        yield* command(repo, ["commit", "-m", "squash pull request"]);
        yield* command(repo, ["push", "origin", "main"]);
        yield* command(repo, ["branch", "-D", "pr-branch"]);
        yield* command(repo, ["push", "origin", "--delete", "pr-branch"]);
        yield* command(repo, ["fetch", "--prune", "origin"]);
        fixture.setBranchPullRequests({
          "pr-branch": {
            number: 7,
            title: "Reviewed work",
            url: "https://github.com/example/repo/pull/7",
            baseRef: "main",
            headRef: "pr-branch",
            headSha: prHead,
            state: "merged",
            repositoryKey: null,
            updatedAt: "2026-06-08T12:00:00.000Z",
          } as GitManager.GitBranchPullRequest,
        });
        fixture.setThreads([
          shell({
            branch: "yunoo/review-pr-branch",
            worktreePath: worktree,
            status: "completed",
            settledAt: at(-DAY_MS),
            createdAt: at(-3 * DAY_MS),
            updatedAt: at(-DAY_MS),
          }),
        ]);

        const report = yield* fixture.service.runNow;
        expect(report.entries[0]).toMatchObject({ outcome: "removed" });
        expect(yield* fs.exists(worktree)).toBe(false);
      }).pipe(Effect.provide(cleanupTestLayer)),
  );

  it.effect.each([
    "parent-unsettled",
    "parent-resettled",
    "child-unsettled",
    "intermediate-running",
    "intermediate-pending",
  ] as const)("cancels inherited settlement during measurement (%s)", (change) =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* pausedMeasurementFixture({
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          worktreeSettledAfterDays: 0,
        });
        const root = shell({ settledAt: at(-20 * DAY_MS), settledOverride: "settled" });
        const middle = shell({
          id: ThreadId.make("middle"),
          lineage: {
            parentThreadId: root.id,
            rootThreadId: root.id,
            relationshipToParent: "subagent",
          },
        });
        const child = shell({
          id: ThreadId.make("child"),
          branch: "feature",
          worktreePath: fixture.worktree,
          lineage: {
            parentThreadId: middle.id,
            rootThreadId: root.id,
            relationshipToParent: "subagent",
          },
        });
        fixture.setThreads([child, middle, root]);
        const run = yield* fixture.service.runNow.pipe(Effect.forkChild);
        yield* Deferred.await(fixture.measuring);
        fixture.setThreads([
          { ...child, settledOverride: change === "child-unsettled" ? "active" : null },
          {
            ...middle,
            status: change === "intermediate-running" ? "running" : "idle",
            pendingBackgroundTasks:
              change === "intermediate-pending" ? [{ taskId: "task", kind: "command" }] : [],
          },
          change === "child-unsettled" || change.startsWith("intermediate-")
            ? root
            : {
                ...root,
                settledAt: change === "parent-resettled" ? at(0) : null,
                settledOverride: change === "parent-resettled" ? "settled" : "active",
                updatedAt: at(0),
              },
        ]);
        yield* Deferred.succeed(fixture.resume, undefined);
        expect((yield* Fiber.join(run)).entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Parent settlement changed since check",
        });
        expect(yield* fixture.fs.exists(fixture.worktree)).toBe(true);
      }),
    ),
  );

  it.effect.each([
    "idle",
    "grandchild",
    "branchless",
    "branchless-running",
    "null-branch",
    "stale-branch",
    "isolated-owner",
    "fork-owner",
    "missing-parent",
    "cycle",
    "two-tops",
    "wrong-root",
    "running",
    "pending",
    "unrelated",
    "fork",
    "side-chat",
    "recent-activity",
    "recent-inactive",
    "recent-grace",
    "recent-settle",
    "child-settled-now",
    "child-settled-only",
  ] as const)("checks the whole owner group (%s)", (scenario) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture();
      fixture.setSettings({
        storageCleanup: {
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          worktreeSettledAfterDays: scenario === "recent-inactive" ? null : 8,
          worktreeAfterDays: scenario === "recent-inactive" ? 8 : null,
        },
      });
      const root = shell({
        branch: ["branchless", "branchless-running"].includes(scenario) ? null : "feature",
        worktreePath: fixture.worktree,
        settledAt: scenario === "child-settled-only" ? null : at(-20 * DAY_MS),
        ...(scenario === "isolated-owner" || scenario === "fork-owner"
          ? {
              lineage: {
                parentThreadId: ThreadId.make("ancestor"),
                rootThreadId: ThreadId.make("ancestor"),
                relationshipToParent:
                  scenario === "fork-owner" ? ("fork" as const) : ("subagent" as const),
              },
            }
          : {}),
      });
      const child = shell({
        id: ThreadId.make("child"),
        branch:
          scenario === "null-branch"
            ? null
            : scenario === "stale-branch"
              ? "yunoo/15a6e5ae"
              : "feature",
        worktreePath: fixture.worktree,
        lineage: {
          parentThreadId:
            scenario === "missing-parent"
              ? ThreadId.make("missing")
              : scenario === "cycle"
                ? ThreadId.make("child")
                : scenario === "two-tops"
                  ? null
                  : root.id,
          rootThreadId:
            scenario === "wrong-root" ? ThreadId.make("other-root") : root.lineage.rootThreadId,
          relationshipToParent:
            scenario === "fork" || scenario === "side-chat"
              ? "fork"
              : scenario === "unrelated"
                ? null
                : "subagent",
          ...(scenario === "side-chat" ? { sideChat: true } : {}),
        },
        status: ["running", "branchless-running"].includes(scenario) ? "running" : "completed",
        pendingBackgroundTasks: scenario === "pending" ? [{ taskId: "task", kind: "command" }] : [],
        latestRunCompletedAt:
          scenario === "recent-activity" || scenario === "recent-inactive"
            ? at(-2 * DAY_MS)
            : scenario === "recent-grace"
              ? at(-30_000)
              : null,
        settledAt: scenario === "child-settled-only" ? at(-20 * DAY_MS) : null,
      });
      const grandchild = {
        ...child,
        id: ThreadId.make("grandchild"),
        lineage: { ...child.lineage, parentThreadId: child.id },
      };
      fixture.setThreads(
        scenario === "grandchild"
          ? [grandchild, child, root]
          : scenario === "isolated-owner" || scenario === "fork-owner"
            ? [child, root, shell({ id: ThreadId.make("ancestor") })]
            : [child, root],
      );
      if (scenario === "recent-settle" || scenario === "child-settled-now")
        fixture.setThreads([
          {
            ...child,
            settledAt: scenario === "recent-settle" ? at(0) : at(-20 * DAY_MS),
            updatedAt: at(0),
          },
          root,
        ]);
      const report = yield* fixture.service.runNow;
      const removed = ["idle", "grandchild", "isolated-owner", "fork-owner", "side-chat"].includes(
        scenario,
      );
      const shared = [
        "unrelated",
        "fork",
        "missing-parent",
        "cycle",
        "two-tops",
        "wrong-root",
      ].includes(scenario);
      expect(yield* fixture.fs.exists(fixture.worktree)).toBe(!removed);
      expect(report.entries[0]).toMatchObject({
        threadId: shared ? child.id : root.id,
        outcome: removed ? "removed" : "kept",
        reason: removed
          ? "Settled for 20 days"
          : ["running", "pending", "branchless-running"].includes(scenario)
            ? "Thread is running or has pending work"
            : shared
              ? "Shared by 2 threads"
              : scenario === "null-branch" || scenario === "stale-branch"
                ? "A subagent thread's branch differs from this worktree's branch"
                : scenario === "recent-activity"
                  ? "Settled for 2 of 8 days"
                  : scenario === "recent-inactive"
                    ? "Inactive for 2 of 8 days"
                    : ["recent-grace", "recent-settle", "child-settled-now"].includes(scenario)
                      ? "Settled moments ago"
                      : scenario === "branchless"
                        ? "Thread has no branch"
                        : "Not settled",
      });
    }).pipe(Effect.provide(cleanupTestLayer)),
  );

  it.effect.each([
    "running",
    "pending",
    "activity",
    "unrelated",
    "settled",
    "resettled",
    "null-branch",
    "stale-branch",
  ] as const)("cancels removal when a child changes during measurement (%s)", (change) =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* pausedMeasurementFixture();
        const root = shell({ branch: "feature", worktreePath: fixture.worktree });
        const child = {
          ...root,
          id: ThreadId.make("child"),
          settledAt: change === "resettled" ? at(-20 * DAY_MS) : null,
          lineage: {
            parentThreadId: root.id,
            rootThreadId: root.id,
            relationshipToParent: "subagent" as const,
          },
        };
        fixture.setThreads([child, root]);
        const run = yield* fixture.service.runNow.pipe(Effect.forkChild);
        yield* Deferred.await(fixture.measuring);
        fixture.setThreads([
          root,
          {
            ...child,
            branch:
              change === "null-branch"
                ? null
                : change === "stale-branch"
                  ? "yunoo/15a6e5ae"
                  : child.branch,
            settledAt: change === "settled" ? at(-20 * DAY_MS) : child.settledAt,
            updatedAt: change === "settled" || change === "resettled" ? at(0) : child.updatedAt,
            status: change === "running" ? "running" : "idle",
            pendingBackgroundTasks:
              change === "pending" ? [{ taskId: "task", kind: "command" }] : [],
            latestRunCompletedAt: change === "activity" ? at(-DAY_MS) : null,
          },
          ...(change === "unrelated" ? [shell({ ...root, id: ThreadId.make("other") })] : []),
        ]);
        yield* Deferred.succeed(fixture.resume, undefined);
        expect((yield* Fiber.join(run)).entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Thread activity or shared worktree changed since check",
        });
        expect(yield* fixture.fs.exists(fixture.worktree)).toBe(true);
      }),
    ),
  );
});

describe("deleted thread worktrees", () => {
  const parent = (worktreePath: string) =>
    shell({ branch: "feature", worktreePath, deletedAt: at(-DAY_MS) });
  // Deleting the parent leaves its native subagent thread in the projection.
  const subagent = (
    owner: OrchestrationV2ThreadShell,
    overrides: Partial<OrchestrationV2ThreadShell> = {},
  ) =>
    shell({
      id: ThreadId.make("child"),
      title: "Subagent",
      branch: "feature",
      worktreePath: owner.worktreePath,
      status: "completed",
      createdBy: "agent",
      creationSource: "provider",
      lineage: {
        rootThreadId: owner.id,
        parentThreadId: owner.id,
        relationshipToParent: "subagent",
      },
      ...overrides,
    });

  it.effect.each(["no subagents", "native subagent", "a live thread in a subdirectory"] as const)(
    "cleans up a deleted thread's worktree with %s",
    (scenario) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* cleanupFixture({
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          worktreeAfterDays: null,
          worktreeOnDelete: true,
        });
        const owner = parent(fixture.worktree);
        fixture.setDeletedThreads([owner]);
        const shared = scenario === "a live thread in a subdirectory";
        if (shared) {
          const checkoutPath = `${fixture.worktree}/packages/app`;
          yield* fixture.fs.makeDirectory(checkoutPath, { recursive: true });
          yield* fixture.fs.writeFileString(`${checkoutPath}/app.txt`, "app\n");
          yield* fixture.command(fixture.worktree, ["add", "packages/app"]);
          yield* fixture.command(fixture.worktree, ["commit", "-m", "add app"]);
          const id = ThreadId.make("subdirectory-thread");
          fixture.setThreads([
            shell({
              id,
              worktreePath: checkoutPath,
              lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
            }),
          ]);
        } else {
          fixture.setThreads(scenario === "native subagent" ? [subagent(owner)] : []);
        }
        const report = yield* fixture.service.runNow;
        expect(report.entries.find((entry) => entry.threadId === owner.id)).toMatchObject({
          outcome: shared ? "kept" : "removed",
          reason: shared ? "Shared by 2 threads" : "Thread was deleted",
        });
        expect(yield* fixture.fs.exists(fixture.worktree)).toBe(shared);
      }).pipe(Effect.provide(cleanupTestLayer)),
  );

  // Releases one stopped-session event after the startup sweep and returns the snapshot reads it caused.
  const stopSessionAfterStartupSweep = (
    fixture: Effect.Success<ReturnType<typeof cleanupFixture>>,
    threadId: ThreadId,
    beforeStop: Effect.Effect<void> = Effect.void,
    cwd = fixture.worktree,
  ) =>
    Effect.gen(function* () {
      const startupSwept = yield* Deferred.make<void>();
      const delivered = yield* Deferred.make<void>();
      const stopped: OrchestrationV2DomainEvent = {
        id: EventId.make("event:session-stopped"),
        type: "provider-session.updated",
        threadId,
        occurredAt: at(0),
        payload: {
          id: ProviderSessionId.make("session-1"),
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          status: "stopped",
          cwd,
          model: null,
          capabilities: CodexProviderCapabilitiesV2,
          createdAt: at(-DAY_MS),
          updatedAt: at(0),
          lastError: null,
        },
      };
      yield* fixture.activate(
        Stream.fromEffect(Deferred.await(startupSwept)).pipe(
          Stream.flatMap(() => Stream.make(stopped)),
          Stream.concat(
            Stream.fromEffect(Deferred.succeed(delivered, undefined)).pipe(Stream.drain),
          ),
        ),
      );
      yield* fixture.service.reports.pipe(
        Stream.filter((report) => report !== null),
        Stream.take(1),
        Stream.runDrain,
      );
      yield* fixture.service.drain;
      yield* beforeStop;
      const readsBefore = fixture.snapshotReads();
      yield* Deferred.succeed(startupSwept, undefined);
      yield* Deferred.await(delivered);
      yield* fixture.service.drain;
      return fixture.snapshotReads() - readsBefore;
    });

  it.effect("does not sweep when a live thread's session stops and no deleted worktree waits", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture();
      const reads = yield* stopSessionAfterStartupSweep(fixture, ThreadId.make("thread-1"));
      expect(reads, "a live thread's stopped session re-read every thread").toBe(0);
    }).pipe(Effect.provide(cleanupTestLayer)),
  );

  it.effect("removes a deleted No project thread's scratch folder once it holds no files", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture({
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        worktreeAfterDays: null,
        worktreeOnDelete: true,
        worktreeKeepWhen: "tracked-changes",
      });
      const scratchRoot = `${fixture.config.baseDir}/scratch`;
      const folder = `${scratchRoot}/quiet-otter`;
      yield* fixture.fs.makeDirectory(`${folder}/node_modules`, { recursive: true });
      yield* fixture.fs.writeFileString(`${folder}/notes.md`, "scratch\n");
      fixture.setProjectRoots([scratchRoot]);
      fixture.setStoredWorktreePaths([]);
      fixture.setThreads([]);
      fixture.setDeletedThreads([
        shell({ worktreePath: folder, branch: null, deletedAt: at(-DAY_MS) }),
      ]);
      expect((yield* fixture.service.runNow).entries).toEqual([
        expect.objectContaining({ outcome: "kept", reason: "Has local files (notes.md)" }),
      ]);
      expect(yield* fixture.fs.readFileString(`${folder}/notes.md`)).toBe("scratch\n");
      yield* fixture.fs.remove(`${folder}/notes.md`);
      const report = yield* fixture.service.runNow;
      expect(report.entries).toEqual([
        expect.objectContaining({ path: folder, outcome: "removed" }),
      ]);
      expect(yield* fixture.fs.exists(folder)).toBe(false);
    }).pipe(Effect.provide(cleanupTestLayer)),
  );

  it.effect("never removes a bot's folder, where its main No project thread runs", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture({
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        worktreeAfterDays: null,
        worktreeOnDelete: true,
        worktreeKeepWhen: "tracked-changes",
      });
      const scratchRoot = `${fixture.config.baseDir}/scratch`;
      const botFolder = `${fixture.config.baseDir}/bots/hugo`;
      yield* fixture.fs.makeDirectory(scratchRoot, { recursive: true });
      yield* fixture.fs.makeDirectory(botFolder, { recursive: true });
      yield* fixture.fs.writeFileString(`${botFolder}/bot.json`, "{}\n");
      fixture.setProjectRoots([scratchRoot]);
      fixture.setStoredWorktreePaths([]);
      fixture.setThreads([]);
      // The main thread deleted: a scratch folder would go now, the bot's folder stays.
      fixture.setDeletedThreads([
        shell({ worktreePath: botFolder, branch: null, deletedAt: at(-DAY_MS) }),
      ]);
      const report = yield* fixture.service.runNow;
      expect(report.entries.filter((entry) => entry.outcome === "removed")).toEqual([]);
      expect(yield* fixture.fs.exists(`${botFolder}/bot.json`)).toBe(true);
    }).pipe(Effect.provide(cleanupTestLayer)),
  );

  it.effect("removes a deleted thread's worktree once its session stops", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture({
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        worktreeAfterDays: null,
        worktreeOnDelete: true,
      });
      const owner = parent(fixture.worktree);
      fixture.setDeletedThreads([owner]);
      fixture.setThreads([]);
      fixture.setOpenSessionCwd(fixture.worktree);
      const reads = yield* stopSessionAfterStartupSweep(
        fixture,
        owner.id,
        Effect.sync(() => fixture.setSessionLive(false)),
      );
      expect(reads).toBeGreaterThan(0);
      expect(yield* fixture.fs.exists(fixture.worktree)).toBe(false);
    }).pipe(Effect.provide(cleanupTestLayer)),
  );

  it.effect("waits out the settle grace of a subagent that just settled", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture({
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        worktreeAfterDays: null,
        worktreeOnDelete: true,
      });
      const owner = parent(fixture.worktree);
      fixture.setDeletedThreads([owner]);
      fixture.setThreads([subagent(owner, { settledAt: at(0), updatedAt: at(0) })]);
      const report = yield* fixture.service.runNow;
      expect(report.entries[0]).toMatchObject({
        threadId: owner.id,
        outcome: "kept",
        reason: "Settled moments ago",
      });
      expect(yield* fixture.fs.exists(fixture.worktree)).toBe(true);
    }).pipe(Effect.provide(cleanupTestLayer)),
  );
});

describe("orphan worktree reports", () => {
  it.live.each(["nested", "direct", "annexed"] as const)(
    "reports a linked orphan's size without removing its files (%s)",
    (location) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* cleanupFixture();
          fixture.setThreads([]);
          const orphan = `${fixture.config.worktreesDir}/${location === "nested" ? "repository/" : ""}orphan`;
          yield* fixture.command(fixture.repo, ["worktree", "add", "-b", "orphan", orphan]);
          if (location === "annexed") yield* annexWorktree(fixture, orphan);
          const sizes = yield* Effect.forEach(
            // Links are not measured, and the annexed `.git` is one.
            (yield* fixture.fs.readDirectory(orphan)).filter(
              (name) => location !== "annexed" || name !== ".git",
            ),
            (name) => allocatedBytes(fixture.fs, `${orphan}/${name}`),
          );
          const outside = yield* fixture.fs.makeTempDirectoryScoped();
          yield* fixture.fs.writeFileString(`${outside}/external`, "outside data");
          yield* fixture.fs.symlink(outside, `${orphan}/linked-directory`);
          yield* fixture.fs.symlink(`${outside}/missing`, `${orphan}/dangling-link`);
          yield* fixture.fs.utimes(orphan, 1, 1);
          const report = yield* fixture.service.runNow;
          expect(report.entries).toEqual([
            {
              kind: "worktree",
              outcome: "kept",
              reason: "No thread uses this worktree",
              path: orphan,
              projectPath: null,
              threadId: null,
              threadTitle: null,
              bytes: sizes.reduce((sum, size) => sum + size, 0),
              files: null,
            },
          ]);
          expect(report.bytesFreed).toBe(0);
          expect(yield* fixture.fs.readFileString(`${orphan}/tracked.txt`)).toBe("original\n");
          expect(yield* fixture.fs.readFileString(`${outside}/external`)).toBe("outside data");
          expect(
            (yield* fixture.command(orphan, ["rev-parse", "--is-inside-work-tree"])).stdout.trim(),
          ).toBe("true");
        }),
      ),
  );

  it.live.each([
    { home: "an installed", worktreeHome: undefined, customFolderOutcome: "removed" },
    { home: "a git worktree's dev", worktreeHome: ".yunoo", customFolderOutcome: "kept" },
  ] as const)(
    "on $home home, a custom worktrees folder ends $customFolderOutcome",
    ({ worktreeHome, customFolderOutcome }) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const config = yield* ServerConfig.ServerConfig;
          const checkout = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-dev-checkout-" });
          yield* fs.writeFileString(`${checkout}/.git`, "gitdir: /repo/.git/worktrees/dev\n");
          const baseDir = worktreeHome ? `${checkout}/${worktreeHome}` : config.baseDir;
          const fixture = yield* cleanupFixture().pipe(
            Effect.provideService(ServerConfig.ServerConfig, {
              ...config,
              baseDir,
              worktreesDir: `${baseDir}/worktrees`,
            }),
          );
          const customFolder = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-real-worktrees-" }),
          );
          const realWorktree = `${customFolder}/seeded`;
          yield* fixture.command(fixture.repo, ["worktree", "add", "-b", "seeded", realWorktree]);
          fixture.setSettings({ worktreesDirectory: customFolder });
          fixture.setThreads([
            shell({ branch: "feature", worktreePath: fixture.worktree }),
            shell({
              id: ThreadId.make("seeded"),
              lineage: {
                rootThreadId: ThreadId.make("seeded"),
                parentThreadId: null,
                relationshipToParent: null,
              },
              branch: "seeded",
              worktreePath: realWorktree,
            }),
          ]);

          const { entries } = yield* fixture.service.runNow;

          expect(entries.find((entry) => entry.path === realWorktree)?.outcome).toBe(
            customFolderOutcome,
          );
          expect(yield* fs.exists(realWorktree)).toBe(customFolderOutcome === "kept");
          expect(yield* fs.exists(fixture.worktree)).toBe(false);
        }),
      ),
  );

  it.live.each([["win32", "cwd"]] as const)(
    "matches a terminal at the worktree root with host casing rules (%s, %s)",
    ([platform, field]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* cleanupFixture().pipe(
            Effect.provideService(HostProcess.Platform, platform),
          );
          const upper = fixture.worktree.toUpperCase();
          yield* fixture.openTerminal(
            field === "cwd"
              ? { cwd: upper, worktreePath: null }
              : { cwd: fixture.repo, worktreePath: upper },
          );
          const report = yield* fixture.service.runNow;
          expect(report.entries[0]).toMatchObject(
            platform === "win32"
              ? { outcome: "kept", reason: "Open terminal" }
              : { outcome: "removed" },
          );
        }),
      ),
  );

  it.live("keeps a worktree while its thread's settle script is queued", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        fixture.setPendingSettleScripts([shell().id]);
        expect((yield* fixture.service.runNow).entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Settle script is queued",
        });
        fixture.setPendingSettleScripts([]);
        expect((yield* fixture.service.runNow).entries[0]).toMatchObject({ outcome: "removed" });
      }),
    ),
  );
});

describe("storage cleanup reports and local file policies", () => {
  it.effect("automatically removes an eligible archived thread checkout", () =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* cleanupFixture();
        fixture.setThreads([
          shell({
            branch: "feature",
            worktreePath: fixture.worktree,
            archivedAt: at(-DAY_MS),
          }),
        ]);
        yield* fixture.activate(Stream.empty);
        const [report] = yield* fixture.service.reports.pipe(
          Stream.filter((report) => report !== null),
          Stream.take(1),
          Stream.runCollect,
        );
        yield* fixture.service.drain;
        expect(report).toMatchObject({
          trigger: "automatic",
          counts: { removed: 1, kept: 0, failed: 0 },
          entries: [
            {
              threadId: "thread-1",
              path: fixture.worktree,
              outcome: "removed",
              reason: "Inactive for 30 days",
            },
          ],
        });
        expect(yield* fixture.fs.exists(fixture.worktree)).toBe(false);
      }),
    ),
  );
  it.effect("removes an idle No project thread's scratch folder past the retention", () =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* cleanupFixture();
        const scratchRoot = `${fixture.config.baseDir}/scratch`;
        const folder = `${scratchRoot}/quiet-otter`;
        yield* fixture.fs.makeDirectory(`${folder}/node_modules`, { recursive: true });
        fixture.setProjectRoots([scratchRoot]);
        fixture.setStoredWorktreePaths([]);
        fixture.setThreads([
          shell({ worktreePath: folder, settledAt: at(-20 * DAY_MS), status: "completed" }),
        ]);
        const report = yield* fixture.service.runNow;
        expect(report.entries).toEqual([
          expect.objectContaining({ path: folder, outcome: "removed" }),
        ]);
        expect(yield* fixture.fs.exists(folder)).toBe(false);
      }),
    ),
  );
  it.effect.each([
    {
      name: "a Git repository in a subfolder",
      content: "node_modules/clone/.git/config",
      reason: "Contains a nested Git repository",
    },
    { name: "files", content: "notes.md", reason: "Has local files (notes.md)" },
    {
      name: "files, whatever the older keep rule says",
      policy: "tracked-changes",
      content: "notes.md",
      reason: "Has local files (notes.md)",
    },
    {
      name: "a scheduled task",
      content: "node_modules/pkg.js",
      scheduled: true,
      reason: "Thread has a scheduled task",
    },
  ] as const)(
    "keeps an idle No project thread's scratch folder with $name",
    ({
      policy,
      content,
      scheduled,
      reason,
    }: {
      readonly policy?: WorktreeKeepWhen;
      readonly content: string;
      readonly scheduled?: boolean;
      readonly reason: string;
    }) =>
      runCleanupTest(
        Effect.gen(function* () {
          yield* TestClock.setTime(NOW_MS);
          const fixture = yield* cleanupFixture();
          const scratchRoot = `${fixture.config.baseDir}/scratch`;
          const folder = `${scratchRoot}/quiet-otter`;
          const file = `${folder}/${content}`;
          yield* fixture.fs.makeDirectory(file.slice(0, file.lastIndexOf("/")), {
            recursive: true,
          });
          yield* fixture.fs.writeFileString(file, "scratch\n");
          // No thread owns this one, so it is listed and never removed.
          const leftover = `${scratchRoot}/leftover`;
          yield* fixture.fs.makeDirectory(leftover);
          yield* fixture.fs.utimes(leftover, 1, 1);
          fixture.setProjectRoots([scratchRoot]);
          fixture.setStoredWorktreePaths([]);
          if (policy !== undefined) fixture.setPolicy(policy);
          if (scheduled) fixture.setScheduledThreadIds(["thread-1"]);
          fixture.setThreads([
            shell({ worktreePath: folder, settledAt: at(-20 * DAY_MS), status: "completed" }),
          ]);
          const report = yield* fixture.service.runNow;
          expect(
            report.entries.map(({ path, outcome, reason }) => ({ path, outcome, reason })),
          ).toEqual([
            { path: leftover, outcome: "kept", reason: "No thread uses this folder" },
            { path: folder, outcome: "kept", reason },
          ]);
          expect(yield* fixture.fs.exists(file)).toBe(true);
        }),
      ),
  );
  it.effect("keeps a thread's worktree folder that lost its .git link", () =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* cleanupFixture();
        fixture.setThreads([
          shell({ branch: "feature", worktreePath: fixture.worktree, archivedAt: at(-DAY_MS) }),
        ]);
        yield* fixture.fs.remove(`${fixture.worktree}/.git`);
        yield* fixture.fs.makeDirectory(`${fixture.worktree}/node_modules`);
        const report = yield* fixture.service.runNow;
        expect(report.entries).toEqual([
          expect.objectContaining({ path: fixture.worktree, outcome: "kept" }),
        ]);
        expect(yield* fixture.fs.exists(`${fixture.worktree}/node_modules`)).toBe(true);
      }),
    ),
  );
  it.live.each([
    ["before-check", "stored"],
    ["while-measuring", "stored"],
    ["before-check", "symlinked parent"],
    ["while-measuring", "symlinked parent"],
  ] as const)(
    "keeps a worktree protected by a missing project root (%s, %s spelling)",
    ([timing, spelling]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* pausedMeasurementFixture();
          let worktree = fixture.worktree;
          if (spelling === "symlinked parent") {
            const linkedParent = `${yield* fixture.fs.makeTempDirectoryScoped({ prefix: "cleanup-link-" })}/worktrees`;
            yield* fixture.fs.symlink(fixture.config.worktreesDir, linkedParent);
            worktree = `${linkedParent}/feature`;
            fixture.setThreads([shell({ branch: "feature", worktreePath: worktree })]);
          }
          if (timing === "before-check")
            fixture.setProjectRoots([fixture.repo, `${worktree}/removed-checkout`]);
          const cleanup = yield* fixture.service.runNow.pipe(Effect.forkChild);
          if (timing === "while-measuring") {
            yield* Deferred.await(fixture.measuring);
            fixture.setProjectRoots([fixture.repo, `${worktree}/removed-checkout`]);
          }
          yield* Deferred.succeed(fixture.resume, undefined);
          const report = yield* Fiber.join(cleanup);
          expect(report.entries[0]).toMatchObject({
            outcome: "kept",
            reason: "Contains a project checkout",
          });
          expect(yield* fixture.fs.readFileString(`${fixture.worktree}/tracked.txt`)).toBe(
            "original\n",
          );
        }),
      ),
  );
  // An agent can write this manifest. Statting its store sent the Windows
  // user's NTLM credentials to attacker.test during a background sweep.
  it.live.each([
    { storeDir: "\\\\attacker.test\\s" },
    { storeDir: "/local/store", virtualStoreDir: "//attacker.test/s" },
  ])("never stats a network pnpm store %o", (manifest) =>
    runCleanupTest(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const statted: Array<string> = [];
        const { service, worktree, setPolicy } = yield* cleanupFixture().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            stat: (target) => {
              statted.push(target);
              return fs.stat(target);
            },
          }),
        );
        setPolicy("tracked-changes");
        yield* fs.makeDirectory(`${worktree}/node_modules`);
        yield* fs.writeFileString(
          `${worktree}/node_modules/.modules.yaml`,
          JSON.stringify(manifest),
        );
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "removed" });
        expect(statted.filter((target) => target.includes("attacker.test"))).toEqual([]);
      }),
    ),
  );
  it.live("never probes a WSL share", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const sql = yield* SqlClient.SqlClient;
        const wslRoot = "\\\\wsl.localhost\\Ubuntu\\home\\dev\\app";
        const probed: Array<string> = [];
        const probe = <A>(target: string, result: A) =>
          Effect.sync(() => {
            probed.push(target);
            return result;
          });
        const { service, repo, setProjectRoots } = yield* cleanupFixture(undefined, sql).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            exists: (target) =>
              target.includes("wsl.localhost") ? probe(target, false) : fs.exists(target),
            realPath: (target) =>
              target.includes("wsl.localhost") ? probe(target, target) : fs.realPath(target),
          }),
        );
        setProjectRoots([repo, wslRoot]);
        const timestamp = DateTime.formatIso(at(0));
        yield* sql`INSERT INTO projection_projects ${sql.insert({
          project_id: "project-wsl",
          title: "app",
          workspace_root: wslRoot,
          scripts_json: "[]",
          created_at: timestamp,
          updated_at: timestamp,
          deleted_at: timestamp,
        })}`;
        yield* sql`INSERT INTO orchestration_v2_projection_threads ${sql.insert({
          thread_id: "thread-wsl",
          project_id: "project-wsl",
          title: "app",
          default_provider: "codex",
          runtime_mode: "full-access",
          interaction_mode: "default",
          created_at: timestamp,
          updated_at: timestamp,
          deleted_at: timestamp,
          payload_json: JSON.stringify(
            shell({
              id: ThreadId.make("thread-wsl"),
              branch: "wsl-feature",
              worktreePath: `${wslRoot}-worktree`,
            }),
          ),
        })}`;
        yield* sql`INSERT INTO orchestration_v2_projection_provider_sessions ${sql.insert({
          provider_session_id: "session-wsl",
          provider: "codex",
          status: "error",
          updated_at: timestamp,
          payload_json: JSON.stringify({
            id: "session-wsl",
            driver: "codex",
            providerInstanceId: "codex",
            status: "error",
            cwd: wslRoot,
            model: null,
            capabilities: CodexProviderCapabilitiesV2,
            createdAt: timestamp,
            updatedAt: timestamp,
            lastError: null,
          }),
        })}`;
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "removed" });
        expect(probed).toEqual([]);
      }).pipe(Effect.provide(Sqlite.layerMemory)),
    ),
  );
  it.effect.each([
    { days: 8, reason: "Inactive for 1 of 8 days" },
    { days: 1, reason: "Inactive for 1 of 1 day" },
    { days: null, reason: "No rules apply" },
  ])("keeps an ineligible age/delete-only worktree without Git ($days)", ({ days, reason }) =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* cleanupFixture({
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          worktreeAfterDays: days,
          worktreeOnDelete: true,
        });
        fixture.setThreads([
          shell({
            branch: "feature",
            worktreePath: fixture.worktree,
            latestUserMessageAt: at(-DAY_MS),
          }),
        ]);
        yield* fixture.fs.writeFileString(`${fixture.worktree}/tracked.txt`, "local edit\n");
        const report = yield* fixture.service.runNow;
        expect(report.entries[0]).toMatchObject({
          outcome: "kept",
          reason,
          bytes: null,
        });
        expect(fixture.gitInspections()).toBe(0);
        expect(yield* fixture.fs.exists(fixture.worktree)).toBe(true);
      }),
    ),
  );
  it.live("lets a turn acquire the checkout during accounting and protects its new activity", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* pausedMeasurementFixture();
        const cleanup = yield* fixture.service.runNow.pipe(Effect.forkChild);
        yield* Deferred.await(fixture.measuring);
        yield* withWorkspaceLease(
          fixture.worktree,
          Effect.sync(() => {
            fixture.setThreads([
              shell({
                branch: "feature",
                worktreePath: fixture.worktree,
                status: "running",
              }),
            ]);
          }),
        );
        yield* Deferred.succeed(fixture.resume, undefined);
        const report = yield* Fiber.join(cleanup);
        expect(report.entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Thread activity or shared worktree changed since check",
          bytes: null,
        });
        expect(yield* fixture.fs.exists(fixture.worktree)).toBe(true);
      }),
    ),
  );
  it.live("keeps a worktree when the inspection cannot read its directories", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { service, worktree } = yield* cleanupFixture().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            readDirectory: (directory) => fs.readDirectory(`${directory}/missing-directory`),
          }),
        );
        const report = yield* service.runNow;
        expect(report.entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Worktree could not be fully inspected",
          bytes: null,
          files: null,
        });
        expect(report.bytesFreed).toBe(0);
        expect(yield* fs.exists(worktree)).toBe(true);
      }),
    ),
  );
  it.effect("removes an eligible worktree whose ignored files take over 30 seconds to walk", () =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fs = yield* FileSystem.FileSystem;
        const walking = yield* Deferred.make<void>();
        let slowPath: string | undefined;
        // Stands in for a flat Bun or npm node_modules with hundreds of thousands of files.
        const fixture = yield* cleanupFixture().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            lstat: (target) =>
              Effect.gen(function* () {
                if (target === slowPath) {
                  yield* Deferred.succeed(walking, undefined);
                  yield* Effect.sleep("31 seconds");
                }
                return yield* fs.lstat(target);
              }),
          }),
        );
        yield* fs.makeDirectory(`${fixture.worktree}/node_modules/pkg`, { recursive: true });
        yield* fs.writeFileString(`${fixture.worktree}/node_modules/pkg/index.js`, "export {};\n");
        slowPath = `${yield* fs.realPath(fixture.worktree)}/node_modules`;
        const run = yield* fixture.service.runNow.pipe(Effect.forkChild);
        yield* Deferred.await(walking);
        yield* TestClock.adjust("31 seconds");
        expect((yield* Fiber.join(run)).entries[0]).toMatchObject({ outcome: "removed" });
        expect(yield* fs.exists(fixture.worktree)).toBe(false);
      }),
    ),
  );
  it.effect.each([
    [
      "another thread starts using it",
      (worktree: string) => [
        shell({ branch: "feature", worktreePath: worktree }),
        shell({ id: ThreadId.make("thread-2"), branch: "feature", worktreePath: worktree }),
      ],
    ],
  ] as const)("keeps a worktree when %s during size measurement", ([, threadsWhileMeasuring]) =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* pausedMeasurementFixture();
        const { fs, worktree } = fixture;
        const cleanup = yield* fixture.service.runNow.pipe(Effect.forkChild);
        yield* Deferred.await(fixture.measuring);
        fixture.setThreads(threadsWhileMeasuring(worktree));
        yield* Deferred.succeed(fixture.resume, undefined);
        const report = yield* Fiber.join(cleanup);
        expect(report.entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Thread activity or shared worktree changed since check",
          bytes: null,
        });
        expect(report.bytesFreed).toBe(0);
        expect(yield* fs.exists(worktree)).toBe(true);
      }),
    ),
  );
  it.live("follows a branch switched while nothing watched the worktree", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, worktree, command, threadBranches } = yield* cleanupFixture();
        yield* command(worktree, ["switch", "-c", "renamed"]);
        expect((yield* service.runNow).entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Repository or branch changed",
        });
        expect(threadBranches()).toEqual(["renamed"]);
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "removed" });
      }),
    ),
  );
  it.live("does not measure a worktree kept for an open provider session", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const walked: Array<string> = [];
        const fixture = yield* cleanupFixture().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            readDirectory: (directory, options) => {
              walked.push(directory);
              return fs.readDirectory(directory, options);
            },
          }),
        );
        const root = yield* fs.realPath(fixture.worktree);
        fixture.setOpenSessionCwd(fixture.worktree);
        const kept = yield* fixture.service.runNow;
        expect(kept.entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Provider session is still open",
          bytes: null,
        });
        expect(walked.filter((directory) => directory.startsWith(root))).toEqual([]);
        fixture.setSessionLive(false);
        const removed = yield* fixture.service.runNow;
        expect(removed.entries[0]).toMatchObject({ outcome: "removed" });
        expect(removed.entries[0]?.bytes).toBeGreaterThan(0);
        expect(walked).toContain(root);
      }),
    ),
  );
  it.live("removes a clean detached worktree only when every commit is on a branch", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, fs, worktree, command } = yield* cleanupFixture();
        yield* command(worktree, ["checkout", "--detach"]);
        yield* fs.writeFileString(`${worktree}/tracked.txt`, "unpushed\n");
        yield* command(worktree, ["commit", "-am", "unpushed"]);
        const unpushed = (yield* command(worktree, ["rev-parse", "HEAD"])).stdout.trim();
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "kept" });
        yield* command(worktree, ["checkout", "--detach", "main"]);
        yield* command(worktree, ["-c", "sequence.editor=echo break >>", "rebase", "-i", "HEAD"]);
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "kept" });
        yield* command(worktree, ["rebase", "--abort"]);
        yield* command(worktree, ["checkout", "-b", "topic", "main"]);
        yield* command(worktree, ["commit", "--allow-empty", "-m", "topic"]);
        yield* command(worktree, ["checkout", "--detach", "main"]);
        yield* fs.writeFileString(`${worktree}/tracked.txt`, "autostashed\n");
        yield* command(worktree, ["merge", "--autostash", "--no-ff", "--no-commit", "topic"]);
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "kept" });
        yield* command(worktree, ["merge", "--abort"]);
        expect(yield* fs.readFileString(`${worktree}/tracked.txt`)).toBe("autostashed\n");
        yield* command(worktree, ["checkout", "--", "tracked.txt"]);
        yield* command(worktree, ["bisect", "start"]);
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "kept" });
        yield* command(worktree, ["bisect", "reset"]);
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "kept" });
        yield* command(worktree, ["branch", "saved", unpushed]);
        expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "removed" });
      }),
    ),
  );
  it.live.each([
    ["any-local-files", ".env", "kept"],
    ["uncommitted-changes", ".env", "removed"],
    ["uncommitted-changes", "notes.txt", "kept"],
    ["tracked-changes", "notes.txt", "kept"],
    ["tracked-changes", "tracked.txt", "kept"],
  ] as const)("applies %j", ([policy, file, outcome]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, fs, worktree, setPolicy } = yield* cleanupFixture();
        setPolicy(policy);
        expect(yield* service.latestReport).toBeNull();
        yield* fs.writeFileString(`${worktree}/${file}`, "local data\n");
        const sizes = yield* Effect.forEach(yield* fs.readDirectory(worktree), (name) =>
          allocatedBytes(fs, `${worktree}/${name}`),
        );
        const bytes = sizes.reduce((sum, size) => sum + size, 0);
        const report = yield* service.runNow;
        yield* service.drain;
        expect(report.trigger).toBe("manual");
        expect(report.entries.filter((entry) => entry.kind === "worktree")).toMatchObject([
          {
            outcome,
            path: worktree,
            threadId: "thread-1",
            threadTitle: "Thread",
            bytes: outcome === "removed" ? bytes : null,
            files: null,
          },
        ]);
        expect(report.bytesFreed).toBe(outcome === "removed" ? bytes : 0);
        expect(yield* fs.exists(worktree)).toBe(outcome === "kept");
        expect(yield* service.latestReport).toEqual(report);
        if (outcome === "kept")
          expect(report.entries[0]?.reason).toContain(
            file === ".env" ? "ignored files (.env)" : "uncommitted changes (1 file)",
          );
      }),
    ),
  );
  it.effect.each([
    ["unchanged", "removed", "No commits beyond the project branch"],
    ["unmerged", "kept", "Has commits beyond the project branch"],
    ["detached", "kept", "Project branch is unavailable"],
    ["merged-only", "kept", "No remote is configured for merged-worktree cleanup"],
  ] as const)("cleans archived local-only worktrees: %s", ([state, outcome, reason]) =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const { service, fs, repo, worktree, command, setThreads, statusCommands } =
          yield* cleanupFixture({
            ...DEFAULT_SERVER_SETTINGS.storageCleanup,
            worktreeUnchanged: state !== "merged-only",
            worktreeOnMerge: true,
          });
        yield* command(repo, ["branch", "-m", "main", "trunk"]);
        setThreads([shell({ branch: "feature", worktreePath: worktree, archivedAt: at(-DAY_MS) })]);
        if (state === "unmerged") {
          yield* fs.writeFileString(`${worktree}/tracked.txt`, "unmerged work\n");
          yield* command(worktree, ["commit", "-am", "unmerged work"]);
        }
        if (state === "detached") yield* command(repo, ["checkout", "--detach"]);

        const report = yield* service.runNow;
        expect(report.entries[0]).toMatchObject({ outcome, reason });
        expect(yield* fs.exists(worktree)).toBe(outcome === "kept");
        // A full status walks the whole checkout; only a removable worktree pays for it.
        if (outcome === "kept") expect(statusCommands()).toBe(0);
        expect(
          (yield* command(repo, ["show-ref", "--verify", "refs/heads/feature"])).stdout,
        ).not.toBe("");
      }),
    ),
  );
  it.effect.each(["thread", "subagent"] as const)(
    "removes a settled %s worktree whose commits landed on the default branch by cherry-pick",
    (kind) =>
      runCleanupTest(
        Effect.gen(function* () {
          yield* TestClock.setTime(NOW_MS);
          const fixture = yield* cleanupFixture({
            ...DEFAULT_SERVER_SETTINGS.storageCleanup,
            worktreeOnMerge: true,
            worktreeUnchanged: true,
            worktreeAfterDays: null,
          });
          const { repo, worktree, command, fs } = fixture;
          const remote = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-remote-" });
          yield* command(remote, ["init", "--bare", "-b", "main"]);
          yield* command(repo, ["remote", "add", "origin", remote]);
          yield* fs.writeFileString(`${repo}/other.txt`, "someone else's work\n");
          yield* command(repo, ["add", "other.txt"]);
          yield* command(repo, ["commit", "-m", "other work"]);
          yield* command(repo, ["push", "origin", "main"]);
          yield* fs.writeFileString(`${worktree}/tracked.txt`, "landed work\n");
          yield* command(worktree, ["commit", "-am", "landed work"]);
          yield* command(repo, ["cherry-pick", "feature"]);
          yield* command(repo, ["push", "origin", "main"]);
          expect((yield* command(worktree, ["cherry", "origin/main", "HEAD"])).stdout).toMatch(
            /^- /,
          );
          const parent = shell({
            branch: "parent-branch",
            status: "completed",
            settledAt: at(-DAY_MS),
          });
          const thread = shell({
            id: ThreadId.make("landed"),
            branch: "feature",
            worktreePath: worktree,
            status: "completed",
            settledAt: at(-DAY_MS),
            ...(kind === "subagent"
              ? {
                  lineage: {
                    parentThreadId: parent.id,
                    rootThreadId: parent.id,
                    relationshipToParent: "subagent" as const,
                  },
                }
              : {}),
          });
          fixture.setThreads(kind === "subagent" ? [thread, parent] : [thread]);

          const report = yield* fixture.service.runNow;
          expect(report.entries.find((entry) => entry.threadId === thread.id)).toMatchObject({
            outcome: "removed",
          });
          expect(yield* fs.exists(worktree)).toBe(false);
        }),
      ),
  );
  it.live("keeps an unsettled new thread's unchanged worktree after its first turn", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, fs, worktree, setThreads } = yield* cleanupFixture({
          ...DEFAULT_SERVER_SETTINGS.storageCleanup,
          worktreeSettledAfterDays: 11,
          worktreeOnMerge: true,
          worktreeUnchanged: true,
        });
        const now = yield* DateTime.now;
        const minutesAgo = (minutes: number) => DateTime.subtract(now, { minutes });
        const thread = shell({
          branch: "feature",
          worktreePath: worktree,
          status: "completed",
          createdAt: minutesAgo(40),
          latestUserMessageAt: minutesAgo(40),
          latestRunRequestedAt: minutesAgo(40),
          latestRunStartedAt: minutesAgo(40),
          latestRunCompletedAt: minutesAgo(20),
          updatedAt: minutesAgo(20),
        });
        setThreads([thread]);

        const report = yield* service.runNow;
        expect(report.entries[0]).toMatchObject({ outcome: "kept" });
        expect(yield* fs.exists(worktree)).toBe(true);

        setThreads([{ ...thread, settledAt: minutesAgo(10), updatedAt: minutesAgo(10) }]);
        const settled = yield* service.runNow;
        expect(settled.entries[0]).toMatchObject({
          outcome: "removed",
          reason: "No commits beyond the project branch",
        });
      }),
    ),
  );
  it.live("preserves tracked edits written after the final status check", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        fixture.editBeforeRemoval();
        const report = yield* fixture.service.runNow;
        expect(report.entries[0]).toMatchObject({ outcome: "failed", bytes: null, files: null });
        expect(report.bytesFreed).toBe(0);
        expect(report.entries[0]?.reason).toContain("contains modified or untracked files");
        expect(yield* fixture.fs.readFileString(`${fixture.worktree}/tracked.txt`)).toBe(
          "late edit\n",
        );
      }),
    ),
  );
  it.live("keeps staged edits in tracked-only mode", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, fs, worktree, setPolicy, command } = yield* cleanupFixture();
        setPolicy("tracked-changes");
        yield* fs.writeFileString(`${worktree}/tracked.txt`, "staged\n");
        yield* command(worktree, ["add", "tracked.txt"]);
        expect((yield* service.runNow).entries[0]).toMatchObject({
          outcome: "kept",
          reason: "Has uncommitted changes (1 file)",
        });
        expect(yield* fs.exists(worktree)).toBe(true);
      }),
    ),
  );
  it.live.each(["--assume-unchanged", "--skip-worktree"] as const)(
    "keeps tracked edits that git status hides (%s)",
    (flag) =>
      runCleanupTest(
        Effect.gen(function* () {
          const { service, fs, worktree, command } = yield* cleanupFixture();
          yield* command(worktree, ["update-index", flag, "tracked.txt"]);
          yield* fs.writeFileString(`${worktree}/tracked.txt`, "hidden edit\n");
          expect((yield* service.runNow).entries[0]).toMatchObject({ outcome: "kept" });
          expect(yield* fs.readFileString(`${worktree}/tracked.txt`)).toBe("hidden edit\n");
        }),
      ),
  );
  it.live("aggregates expired artifacts and rotated logs while retaining current logs", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, fs, config, enableFiles, disable } = yield* cleanupFixture();
        disable();
        enableFiles();
        yield* fs.makeDirectory(config.browserArtifactsDir, { recursive: true });
        yield* fs.makeDirectory(config.logsDir, { recursive: true });
        for (const name of ["one.png", "two.webm"]) {
          const file = config.browserArtifactsDir + "/" + name;
          yield* fs.writeFileString(file, "capture");
          yield* fs.utimes(file, 1, 1);
        }
        for (const name of ["server.log.1", "server.log.2", "server.log"]) {
          const file = config.logsDir + "/" + name;
          yield* fs.writeFileString(file, "log");
          yield* fs.utimes(file, 1, 1);
        }
        const report = yield* service.runNow;
        expect(report.entries.filter((entry) => entry.kind !== "worktree")).toMatchObject([
          {
            kind: "browser-artifacts",
            outcome: "removed",
            reason: "Removed 2 browser artifacts",
            bytes: 14,
            files: 2,
          },
          {
            kind: "logs",
            outcome: "removed",
            reason: "Removed 2 rotated logs",
            bytes: 6,
            files: 2,
          },
        ]);
        expect(report.bytesFreed).toBe(20);
        expect(yield* fs.readDirectory(config.browserArtifactsDir)).toEqual([]);
        expect(yield* fs.exists(config.logsDir + "/server.log")).toBe(true);
        expect(yield* fs.exists(config.logsDir + "/server.log.1")).toBe(false);
        expect(yield* fs.exists(config.logsDir + "/server.log.2")).toBe(false);
      }),
    ),
  );
  it.live.each([
    { linked: "home", outcome: "removed", reason: "Removed 1 rotated log" },
    { linked: "logs folder", outcome: "kept", reason: "No expired files" },
  ] as const)(
    "rotated logs behind a symlinked $linked are $outcome",
    ({ linked, outcome, reason }) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const config = yield* ServerConfig.ServerConfig;
          const disk = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
          yield* fs.makeDirectory(`${disk}/real/logs`, { recursive: true });
          if (linked === "home") {
            yield* fs.symlink(`${disk}/real`, `${disk}/home`);
          } else {
            yield* fs.makeDirectory(`${disk}/home`);
            yield* fs.symlink(`${disk}/real/logs`, `${disk}/home/logs`);
          }
          yield* fs.writeFileString(`${disk}/real/logs/server.log.1`, "log");
          yield* fs.utimes(`${disk}/real/logs/server.log.1`, 1, 1);
          const { service, enableFiles, disable } = yield* cleanupFixture().pipe(
            Effect.provideService(ServerConfig.ServerConfig, {
              ...config,
              logsDir: `${disk}/home/logs`,
            }),
          );
          disable();
          enableFiles();
          const report = yield* service.runNow;
          expect(report.entries.filter((entry) => entry.kind === "logs")).toMatchObject([
            { outcome, reason },
          ]);
          expect(yield* fs.exists(`${disk}/real/logs/server.log.1`)).toBe(outcome === "kept");
        }),
      ),
  );
  it.live("reports git failures without aborting the remaining categories", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const { service, worktree, command, enableFiles } = yield* cleanupFixture();
        enableFiles();
        yield* command(worktree, ["worktree", "lock", worktree]);
        const report = yield* service.runNow;
        expect(report.entries[0]).toMatchObject({ outcome: "failed" });
        expect(report.entries[0]?.reason).toContain("git worktree remove: fatal:");
        expect(report.entries.map((entry) => entry.kind)).toEqual([
          "worktree",
          "browser-artifacts",
          "logs",
        ]);
      }),
    ),
  );
});

describe("settled worktree rechecks", () => {
  it.effect.each(["autoResumeLimitedThreads"] as const)(
    "keeps a usage-limited checkout when %s is enabled during measurement",
    (preference) =>
      runCleanupTest(
        Effect.gen(function* () {
          yield* TestClock.setTime(NOW_MS);
          const fixture = yield* pausedMeasurementFixture();
          fixture.setSettings({ autoResumeLimitedThreads: false, snoozeLimitedThreads: false });
          fixture.setThreads([
            shell({
              branch: "feature",
              worktreePath: fixture.worktree,
              status: "failed",
              latestRunId: RunId.make("limited-run"),
              lastErrorClass: "usage_limit",
              usageLimitResetAt: DateTime.formatIso(at(DAY_MS)),
            }),
          ]);
          const run = yield* fixture.service.runNow.pipe(Effect.forkChild);
          yield* Deferred.await(fixture.measuring);
          fixture.setSettings({ [preference]: true });
          yield* Deferred.succeed(fixture.resume, undefined);
          const report = yield* Fiber.join(run);
          expect(report.entries[0]).toMatchObject({
            outcome: "kept",
            reason: "Settings changed since check",
          });
          expect(yield* fixture.fs.exists(fixture.worktree)).toBe(true);
        }),
      ),
  );
  it.effect.each([{ settledAt: null }])(
    "keeps a checkout changed during measurement (%j)",
    (change) =>
      runCleanupTest(
        Effect.gen(function* () {
          yield* TestClock.setTime(NOW_MS);
          const fixture = yield* pausedMeasurementFixture();
          const thread = shell({
            branch: "feature",
            worktreePath: fixture.worktree,
            settledAt: at(0),
          });
          fixture.setSettings({
            storageCleanup: {
              ...DEFAULT_SERVER_SETTINGS.storageCleanup,
              worktreeSettledAfterDays: 0,
            },
          });
          fixture.setThreads([thread]);
          const run = yield* fixture.service.runNow.pipe(Effect.forkChild);
          yield* Deferred.await(fixture.measuring);
          fixture.setThreads([{ ...thread, ...change }]);
          yield* Deferred.succeed(fixture.resume, undefined);
          const report = yield* Fiber.join(run);
          expect(report.entries[0]?.reason).toBe(
            "Thread activity or shared worktree changed since check",
          );
          expect(yield* fixture.fs.exists(fixture.worktree)).toBe(true);
        }),
      ),
  );
});

describe("unsent work guard", () => {
  const NOTE = "yunoo-removal.json";
  const UNSENT = "Has commits that are not merged or pushed";
  const rules = {
    inactive: { worktreeAfterDays: 8 },
    settled: { worktreeSettledAfterDays: 8 },
    deleted: { worktreeOnDelete: true },
    merged: { worktreeOnMerge: true },
  } satisfies Record<string, Partial<StorageCleanupSettings>>;
  type Fixture = Effect.Success<ReturnType<typeof cleanupFixture>>;

  const useThread = (fixture: Fixture, rule: keyof typeof rules, branch = "feature") => {
    const thread = shell({
      branch,
      worktreePath: fixture.worktree,
      settledAt: at(-20 * DAY_MS),
      deletedAt: rule === "deleted" ? at(-DAY_MS) : null,
    });
    fixture.setThreads(rule === "deleted" ? [] : [thread]);
    fixture.setDeletedThreads(rule === "deleted" ? [thread] : []);
    return thread;
  };
  const ruleFixture = Effect.fnUntraced(function* (rule: keyof typeof rules) {
    yield* TestClock.setTime(NOW_MS);
    const fixture = yield* cleanupFixture({
      ...DEFAULT_SERVER_SETTINGS.storageCleanup,
      ...rules[rule],
    });
    useThread(fixture, rule);
    return fixture;
  });
  const addRemote = Effect.fnUntraced(function* ({ fs, repo, command }: Fixture) {
    const remote = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-remote-" });
    yield* command(remote, ["init", "--bare", "-b", "main"]);
    yield* command(repo, ["remote", "add", "origin", remote]);
    yield* command(repo, ["push", "origin", "main"]);
  });
  const commit = Effect.fnUntraced(function* (fixture: Fixture, contents: string) {
    yield* fixture.fs.writeFileString(`${fixture.worktree}/tracked.txt`, `${contents}\n`);
    yield* fixture.command(fixture.worktree, ["commit", "-am", contents]);
    return yield* headOf(fixture);
  });
  const headOf = ({ command, worktree }: Fixture) =>
    command(worktree, ["rev-parse", "HEAD"]).pipe(Effect.map(({ stdout }) => stdout.trim()));
  const pullRequest = (
    headSha: string,
    overrides: Partial<GitManager.GitBranchPullRequest> = {},
  ): GitManager.GitBranchPullRequest => ({
    number: 7,
    title: "Work",
    url: "https://github.com/example/repo/pull/7",
    baseRef: "main",
    headRef: "work",
    headSha,
    state: "merged",
    repositoryKey: null,
    updatedAt: "2026-06-08T12:00:00.000Z",
    ...overrides,
  });
  const mergedLink: NonNullable<OrchestrationV2ThreadShell["pullRequests"]>[number] = {
    host: "github.com",
    repository: "example/repo",
    number: 7,
    url: "https://github.com/example/repo/pull/7",
    source: "created",
    linkedAt: "2026-06-08T12:00:00.000Z",
    stack: null,
    snapshot: {
      state: "merged",
      title: "Work",
      headBranch: "feature",
      baseBranch: "main",
      isDraft: false,
      updatedAt: null,
      syncedAt: "2026-06-08T12:00:00.000Z",
    },
  };
  // Two commits, so the squash matches neither one's patch.
  const squashMerged = Effect.fnUntraced(function* (fixture: Fixture) {
    const { repo, command } = fixture;
    yield* addRemote(fixture);
    const first = yield* commit(fixture, "first");
    const second = yield* commit(fixture, "second");
    yield* command(repo, ["push", "origin", "feature"]);
    yield* command(repo, ["merge", "--squash", "feature"]);
    yield* command(repo, ["commit", "-m", "squash"]);
    yield* command(repo, ["push", "origin", "main"]);
    yield* command(repo, ["push", "origin", "--delete", "feature"]);
    yield* command(repo, ["fetch", "--prune", "origin"]);
    return { first, second };
  });
  const outcomeOf = Effect.fnUntraced(function* (fixture: Fixture) {
    const report = yield* fixture.service.runNow;
    const entry = report.entries.find(({ path }) => path === fixture.worktree);
    expect(yield* fixture.fs.exists(fixture.worktree)).toBe(entry?.outcome !== "removed");
    return { outcome: entry?.outcome, reason: entry?.reason };
  });

  it.effect.each([
    ["inactive", "a remote"],
    ["settled", "a remote"],
    ["deleted", "a remote"],
    ["inactive", "no remote"],
  ] as const)("keeps a commit only this machine has under the %s rule with %s", ([rule, remote]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture(rule);
        if (remote === "a remote") yield* addRemote(fixture);
        yield* commit(fixture, "unsent");
        expect(yield* outcomeOf(fixture)).toEqual({ outcome: "kept", reason: UNSENT });
        if (remote === "a remote")
          yield* fixture.command(fixture.worktree, ["push", "origin", "feature"]);
        else yield* fixture.command(fixture.repo, ["merge", "--ff-only", "feature"]);
        expect(yield* outcomeOf(fixture)).toMatchObject({ outcome: "removed" });
      }),
    ),
  );

  it.effect.each([
    ["at the head of the merged pull request", "removed"],
    ["one empty commit past the merged pull request", "kept"],
    ["on a pull request that is still open", "kept"],
    ["on a pull request merged into another branch", "kept"],
  ] as const)("treats an inactive squash-merged copy %s as %s", ([state, outcome]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("inactive");
        const { second } = yield* squashMerged(fixture);
        fixture.setBranchPullRequests({
          work: pullRequest(second, {
            state: state.includes("open") ? "open" : "merged",
            baseRef: state.includes("another branch") ? "release" : "main",
          }),
        });
        if (state.startsWith("one empty"))
          yield* fixture.command(fixture.worktree, ["commit", "--allow-empty", "-m", "more"]);
        expect(yield* outcomeOf(fixture)).toMatchObject(
          outcome === "kept" ? { outcome, reason: UNSENT } : { outcome },
        );
      }),
    ),
  );

  it.effect.each([
    ["at an earlier commit of the merged pull request", "removed"],
    ["at its head", "removed"],
    ["with one commit more", "kept"],
    ["while the pull request is open", "kept"],
    ["when only the branch name and title match", "kept"],
    ["on a commit of main an unrelated pull request started from", "kept"],
    ["when the host does not answer", "kept"],
  ] as const)("a review copy on no branch, %s, is %s", ([state, outcome]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("merged");
        const { repo, worktree, command } = fixture;
        const { first, second } = yield* squashMerged(fixture);
        const base = (yield* command(repo, ["rev-parse", "main~1"])).stdout.trim();
        yield* command(worktree, [
          "checkout",
          "--detach",
          state === "at its head" ? second : state.startsWith("on a commit of main") ? base : first,
        ]);
        if (state === "with one commit more")
          yield* command(worktree, ["commit", "--allow-empty", "-m", "more"]);
        useThread(fixture, "merged", "yunoo/review");
        fixture.setBranchPullRequests({
          // A pull request of the copy's own name would count as its own.
          [state.startsWith("on a commit of main") ? "work" : "yunoo/review"]: pullRequest(
            state.includes("only the branch name") ? base : second,
            {
              headRef: state.startsWith("on a commit of main") ? "work" : "yunoo/review",
              state: state.includes("open") ? "open" : "merged",
            },
          ),
        });
        if (state.includes("does not answer")) fixture.stopHost();
        expect(yield* outcomeOf(fixture)).toMatchObject({
          outcome: state.includes("does not answer") ? "failed" : outcome,
        });
        expect(yield* fixture.fs.exists(worktree)).toBe(outcome === "kept");
      }),
    ),
  );

  // The host merges main into the pull request, then squash-merges it: the copy has neither commit.
  const updatedThenMerged = Effect.fnUntraced(function* (fixture: Fixture) {
    const { fs, repo, worktree, command } = fixture;
    yield* addRemote(fixture);
    yield* commit(fixture, "first");
    const pushed = yield* commit(fixture, "second");
    yield* command(worktree, ["push", "origin", "feature"]);
    const url = (yield* command(repo, ["remote", "get-url", "origin"])).stdout.trim();
    const host = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-host-" });
    const onHost = (args: string[]) =>
      command(host, ["-c", "user.name=Host", "-c", "user.email=host@example.test", ...args]);
    yield* command(host, ["clone", "--quiet", url, "."]);
    yield* fs.writeFileString(`${host}/other.txt`, "someone else's work\n");
    yield* command(host, ["add", "other.txt"]);
    yield* onHost(["commit", "-m", "other work"]);
    yield* command(host, ["checkout", "feature"]);
    yield* onHost(["merge", "--no-ff", "-m", "Merge branch 'main' into feature", "main"]);
    const head = (yield* command(host, ["rev-parse", "HEAD"])).stdout.trim();
    yield* command(host, ["checkout", "main"]);
    yield* command(host, ["merge", "--squash", "feature"]);
    yield* onHost(["commit", "-m", "squash"]);
    yield* command(host, ["push", "origin", "main", `${head}:refs/pull/7/head`]);
    yield* command(host, ["push", "origin", "--delete", "feature"]);
    expect(head).not.toBe(pushed);
    return { head, onHost, host };
  });

  it.effect.each([
    ["merged", "as it was pushed", "removed", null],
    ["merged", "once its remote branch is pruned", "removed", null],
    ["merged", "with one commit more", "kept", "unsent-work"],
    ["merged", "with an edited file", "kept", "unsaved-changes"],
    ["merged", "with an untracked file", "kept", "unsaved-changes"],
    ["merged", "when the host's ref is gone", "kept", null],
    ["merged", "when the host's ref is another commit", "kept", null],
    ["merged", "when the pull request was rebased on the host", "kept", null],
    ["merged", "while the pull request is open", "kept", null],
    ["deleted", "once its remote branch is pruned", "removed", null],
    ["inactive", "once its remote branch is pruned", "removed", null],
    ["inactive", "with one commit more", "kept", "unsent-work"],
  ] as const)(
    "the %s rule on a copy whose pull request was updated on the host then squash-merged, %s: %s",
    ([rule, state, outcome, why]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* ruleFixture(rule);
          const { fs, repo, worktree, command, hostCalls } = fixture;
          const { head, host, onHost } = yield* updatedThenMerged(fixture);
          let headSha = head;
          if (state.includes("ref is gone"))
            yield* command(host, ["push", "origin", "--delete", "refs/pull/7/head"]);
          if (state.includes("another commit"))
            yield* command(host, ["push", "--force", "origin", "main:refs/pull/7/head"]);
          if (state.includes("rebased")) {
            yield* onHost(["commit", "--allow-empty", "-m", "rebased"]);
            headSha = (yield* command(host, ["rev-parse", "HEAD"])).stdout.trim();
            yield* command(host, ["push", "--force", "origin", "HEAD:refs/pull/7/head"]);
          }
          if (state.includes("pruned")) yield* command(repo, ["fetch", "--prune", "origin"]);
          if (state === "with one commit more") yield* commit(fixture, "after the merge");
          if (state === "with an edited file")
            yield* fs.writeFileString(`${worktree}/tracked.txt`, "edited\n");
          if (state === "with an untracked file")
            yield* fs.writeFileString(`${worktree}/notes.txt`, "notes\n");
          fixture.setBranchPullRequests({
            feature: pullRequest(headSha, {
              headRef: "feature",
              state: state.includes("is open") ? "open" : "merged",
            }),
          });
          expect(yield* outcomeOf(fixture)).toMatchObject({ outcome });
          if (state === "as it was pushed") expect(hostCalls).toContain("fetch #7");
          if (state.includes("is open")) expect(hostCalls).not.toContain("fetch #7");
          if (why !== null)
            expect(yield* fixture.service.worktreeStates.pipe(Stream.runHead)).toMatchObject({
              value: { kept: [{ reason: why }] },
            });
          // The branch stays, so the thread can go on from it.
          yield* command(repo, ["show-ref", "--verify", "refs/heads/feature"]);
        }),
      ),
  );

  describe("a task another bot asked for", () => {
    const mailTask = Effect.fnUntraced(function* (storageCleanup: Partial<StorageCleanupSettings>) {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture({
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        ...storageCleanup,
      });
      const { fs, repo, worktree, command } = fixture;
      yield* addRemote(fixture);
      // Someone else's pull request, still open.
      const author = yield* fs.makeTempDirectoryScoped({ prefix: "cleanup-author-" });
      const url = (yield* command(repo, ["remote", "get-url", "origin"])).stdout.trim();
      yield* command(author, ["clone", "--quiet", url, "."]);
      yield* command(author, ["checkout", "-b", "work"]);
      yield* command(author, [
        "-c",
        "user.name=Author",
        "-c",
        "user.email=author@example.test",
        "commit",
        "--allow-empty",
        "-m",
        "their work",
      ]);
      yield* command(author, ["push", "origin", "work"]);
      yield* command(worktree, ["fetch", "origin"]);
      const thread = shell({
        branch: "feature",
        worktreePath: worktree,
        settledAt: at(-60 * 60_000),
        updatedAt: at(-60 * 60_000),
      });
      fixture.setThreads([thread]);
      fixture.setMailTasks([thread.id]);
      return { fixture, thread };
    });

    it.effect.each([
      ["merged copies", { worktreeOnMerge: true }, "removed"],
      ["copies settled for days", { worktreeSettledAfterDays: 30 }, "removed"],
      ["unchanged copies", { worktreeUnchanged: true }, "removed"],
      ["inactive copies only", { worktreeAfterDays: 60 }, "kept"],
      ["deleted threads only", { worktreeOnDelete: true }, "kept"],
      ["nothing", {}, undefined],
    ] as const)("loses its unchanged copy when cleanup takes %s: %s", ([, rule, outcome]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture } = yield* mailTask(rule);
          yield* fixture.command(fixture.worktree, ["checkout", "--detach", "origin/work"]);
          expect(yield* outcomeOf(fixture)).toMatchObject({ outcome });
        }),
      ),
    );

    it.effect.each([
      ["nothing", {}, 1],
      ["it already", { worktreeSettledAfterDays: 30 }, 0],
    ] as const)(
      "counts in what the merge rule would add when cleanup takes %s: %#",
      ([, rule, count]) =>
        runCleanupTest(
          Effect.gen(function* () {
            const { fixture } = yield* mailTask(rule);
            yield* fixture.command(fixture.worktree, ["checkout", "--detach", "origin/work"]);
            const preview: StorageCleanup.MergedCleanupPreview = {
              checked: new Map(),
              checking: null,
            };
            yield* fixture.service.previewMergedCleanup(preview);
            const removable = [...preview.checked.values()].filter((found) => found.removable);
            expect(removable).toHaveLength(count);
          }),
        ),
    );

    it.effect.each([
      ["never moved", "removed"],
      ["on the branch it reviewed", "removed"],
      ["back on its own branch after a review", "removed"],
      ["with an edited file", "kept"],
      ["with an untracked file", "kept"],
      ["with a commit of its own", "kept"],
      ["with a pushed commit of its own", "kept"],
      ["made again on a branch it committed to", "kept"],
      ["on a commit no remote has", "kept"],
      ["without its log", "kept"],
      ["not settled", "kept"],
      ["opened by a person", "kept"],
    ] as const)("with a copy %s: %s", ([state, outcome]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture, thread } = yield* mailTask({ worktreeOnMerge: true });
          const { fs, repo, worktree, command } = fixture;
          if (state !== "never moved" && state !== "on the branch it reviewed")
            yield* command(worktree, ["checkout", "--detach", "origin/work"]);
          switch (state) {
            case "on the branch it reviewed":
              yield* command(worktree, ["checkout", "-b", "work", "--track", "origin/work"]);
              fixture.setThreads([{ ...thread, branch: "work" }]);
              break;
            case "back on its own branch after a review":
              yield* command(worktree, ["checkout", "feature"]);
              break;
            case "with an edited file":
              yield* fs.writeFileString(`${worktree}/tracked.txt`, "edited\n");
              break;
            case "with an untracked file":
              yield* fs.writeFileString(`${worktree}/notes.txt`, "notes\n");
              break;
            case "with a commit of its own":
              yield* command(worktree, ["commit", "--allow-empty", "-m", "own"]);
              break;
            case "with a pushed commit of its own":
            case "made again on a branch it committed to":
              yield* command(worktree, ["checkout", "feature"]);
              yield* command(worktree, ["commit", "--allow-empty", "-m", "own"]);
              yield* command(worktree, ["push", "origin", "feature"]);
              if (state.startsWith("made again")) {
                yield* command(repo, ["worktree", "remove", worktree]);
                yield* command(repo, ["worktree", "add", worktree, "feature"]);
              }
              break;
            case "on a commit no remote has": {
              const local = yield* command(repo, [
                "commit-tree",
                "-p",
                "main",
                "-m",
                "local",
                "main^{tree}",
              ]);
              yield* command(worktree, ["checkout", "--detach", local.stdout.trim()]);
              break;
            }
            case "without its log": {
              const admin = yield* command(worktree, ["rev-parse", "--absolute-git-dir"]);
              yield* fs.remove(`${admin.stdout.trim()}/logs/HEAD`);
              break;
            }
            case "not settled":
              fixture.setThreads([{ ...thread, settledAt: null }]);
              break;
            case "opened by a person":
              fixture.setMailTasks([]);
              break;
          }
          expect(yield* outcomeOf(fixture)).toMatchObject({ outcome });
        }),
      ),
    );
  });

  it.effect("removes a review copy whose commit is still on a remote branch once it merged", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("merged");
        const { repo, worktree, command } = fixture;
        yield* addRemote(fixture);
        const first = yield* commit(fixture, "first");
        const second = yield* commit(fixture, "second");
        yield* command(worktree, ["push", "origin", "feature"]);
        yield* command(worktree, ["checkout", "--detach", first]);
        useThread(fixture, "merged", "yunoo/review");
        fixture.setBranchPullRequests({ work: pullRequest(second, { state: "open" }) });
        expect(yield* outcomeOf(fixture)).toMatchObject({ outcome: "kept", reason: "Not merged" });
        yield* command(repo, ["merge", "--squash", "feature"]);
        yield* command(repo, ["commit", "-m", "squash"]);
        yield* command(repo, ["push", "origin", "main"]);
        fixture.setBranchPullRequests({ work: pullRequest(second) });
        expect(yield* outcomeOf(fixture)).toMatchObject({ outcome: "removed" });
      }),
    ),
  );

  it.effect("keeps a copy when the host cannot say its pull request merged", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("inactive");
        const { second } = yield* squashMerged(fixture);
        fixture.setBranchPullRequests({ work: pullRequest(second) });
        fixture.stopHost();
        expect(yield* outcomeOf(fixture)).toEqual({
          outcome: "kept",
          reason: expect.stringContaining("Could not check that its commits are pushed"),
        });
      }),
    ),
  );

  it.effect.each([
    ["a host that does not answer", ["heads"]],
    ["a pull request that is not merged", ["heads", "#7"]],
  ] as const)("asks about %s once for every copy in one cleanup", ([state, calls]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("inactive");
        const { fs, worktree, command, hostCalls } = fixture;
        const { second } = yield* squashMerged(fixture);
        const other = `${worktree}-other`;
        yield* command(worktree, ["worktree", "add", "-b", "other", other, second]);
        fixture.setThreads([
          shell({ branch: "feature", worktreePath: worktree }),
          { ...shell({ branch: "other", worktreePath: other }), id: ThreadId.make("other") },
        ]);
        fixture.setBranchPullRequests({ work: pullRequest(second, { state: "open" }) });
        if (state.startsWith("a host")) fixture.stopHost();
        for (const _cleanup of ["first", "second"]) {
          hostCalls.length = 0;
          const report = yield* fixture.service.runNow;
          expect(report.entries.map(({ outcome }) => outcome)).toEqual(["kept", "kept"]);
          expect(hostCalls).toEqual(calls);
        }
        expect(yield* fs.exists(other)).toBe(true);
      }),
    ),
  );

  it.effect("keeps a copy when Git cannot say where its commit is", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const git = yield* GitVcsDriver.GitVcsDriver;
        const fixture = yield* ruleFixture("inactive").pipe(
          Effect.provideService(GitVcsDriver.GitVcsDriver, {
            ...git,
            execute: (input) =>
              input.args[0] === "for-each-ref" && input.args.includes("--contains")
                ? Effect.fail(hostFailure)
                : git.execute(input),
          }),
        );
        expect(yield* outcomeOf(fixture)).toEqual({
          outcome: "kept",
          reason: expect.stringContaining("Could not check that its commits are pushed"),
        });
      }),
    ),
  );

  it.effect.each(["merge", "bisect", "rebase"] as const)(
    "keeps a copy with a %s in progress, even with a clean status",
    (operation) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* ruleFixture("inactive");
          const { repo, worktree, command } = fixture;
          if (operation === "merge") {
            yield* command(repo, ["checkout", "-b", "side"]);
            yield* command(repo, ["commit", "--allow-empty", "-m", "side"]);
            yield* command(repo, ["checkout", "main"]);
            yield* command(worktree, ["merge", "--no-ff", "--no-commit", "side"]);
          } else if (operation === "bisect") yield* command(worktree, ["bisect", "start"]);
          else
            yield* command(worktree, [
              "-c",
              "sequence.editor=echo break >>",
              "rebase",
              "-i",
              "--root",
            ]);
          expect((yield* command(worktree, ["status", "--porcelain"])).stdout).toBe("");
          expect(yield* outcomeOf(fixture)).toEqual({
            outcome: "kept",
            reason: "Has a rebase, merge or bisect in progress",
          });
        }),
      ),
  );

  it.effect("keeps a copy whose commit only the reflog still names", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("inactive");
        const { worktree, command } = fixture;
        yield* addRemote(fixture);
        const lost = yield* commit(fixture, "lost");
        yield* command(worktree, ["checkout", "--detach"]);
        yield* command(worktree, ["branch", "-f", "feature", "main"]);
        expect((yield* command(worktree, ["for-each-ref", "--contains", lost])).stdout.trim()).toBe(
          "",
        );
        expect(yield* outcomeOf(fixture)).toEqual({ outcome: "kept", reason: UNSENT });
      }),
    ),
  );

  const LEFT = "Has earlier commits on no branch that are not merged or pushed";
  const HOLE = "Could not read which commits it was on before";
  it.effect.each([
    ["left by a switch", LEFT],
    ["left by a reset", LEFT],
    ["left by a reset, then a switch", LEFT],
    ["left by a rebase of another branch", LEFT],
    ["left by a rebase of a branch with nothing to do", LEFT],
    ["left for a branch with no history", HOLE],
    ["left by moving the head by hand", LEFT],
    ["left by a tool with a message of its own", LEFT],
    ["amended, then taken back and left", LEFT],
    ["left, then put on a branch", null],
    ["left, then tagged", null],
    ["amended, then merged", null],
    ["rebased there, then merged", null],
  ] as const)("a commit made on no branch and %s: %s", ([state, reason]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("inactive");
        const { repo, worktree, command } = fixture;
        yield* addRemote(fixture);
        yield* command(worktree, ["checkout", "--detach"]);
        const made = yield* commit(fixture, "made here");
        const merge = Effect.fnUntraced(function* () {
          const replaced = yield* headOf(fixture);
          expect(replaced).not.toBe(made);
          yield* command(repo, ["merge", "--ff-only", replaced]);
          yield* command(repo, ["push", "origin", "main"]);
        });
        const steps: Record<typeof state, string[][]> = {
          "left by a switch": [["checkout", "feature"]],
          "left by a reset": [["reset", "--hard", "HEAD~1"]],
          "left by a reset, then a switch": [
            ["reset", "--hard", "HEAD~1"],
            ["checkout", "feature"],
          ],
          "left by a rebase of another branch": [["rebase", "main", "feature"]],
          "left by a rebase of a branch with nothing to do": [["rebase", "feature", "feature"]],
          "left for a branch with no history": [
            ["checkout", "--orphan", "fresh"],
            ["commit", "-m", "fresh"],
            ["checkout", "feature"],
          ],
          "left by moving the head by hand": [
            ["symbolic-ref", "HEAD", "refs/heads/feature"],
            ["reset", "--hard"],
          ],
          "left by a tool with a message of its own": [
            ["update-ref", "-m", "sometool: jump", "HEAD", "main"],
            ["reset", "--hard"],
            ["checkout", "feature"],
          ],
          "amended, then taken back and left": [["commit", "-a", "--amend", "-m", "amended"]],
          "rebased there, then merged": [["rebase", "main"]],
          "left, then put on a branch": [
            ["checkout", "feature"],
            ["branch", "kept", made],
          ],
          "left, then tagged": [
            ["checkout", "feature"],
            ["tag", "kept", made],
          ],
          "amended, then merged": [["commit", "-a", "--amend", "-m", "amended"]],
        };
        if (state.includes("rebase of another") || state.startsWith("rebased"))
          yield* command(repo, ["commit", "--allow-empty", "-m", "newer base"]);
        if (state.startsWith("left by a rebase of another"))
          yield* command(repo, ["push", "origin", "main"]);
        // Another change, so the amended commit landing says nothing of the first one.
        if (state.startsWith("amended"))
          yield* fixture.fs.writeFileString(`${worktree}/tracked.txt`, "amended\n");
        for (const step of steps[state]) yield* command(worktree, step);
        if (state.startsWith("amended") || state.startsWith("rebased")) yield* merge();
        if (state.includes("taken back")) yield* command(worktree, ["reset", "--hard", made]);
        if (state.startsWith("amended") || state.startsWith("rebased"))
          yield* command(worktree, ["checkout", "feature"]);
        expect(yield* outcomeOf(fixture)).toMatchObject(
          reason === null ? { outcome: "removed" } : { outcome: "kept", reason },
        );
      }),
    ),
  );

  it.effect.each([
    ["dropped by a reset", null],
    ["amended", null],
    ["rebased", null],
    ["folded into another by a rebase", null],
    ["renamed with its branch, then dropped by a reset", null],
    ["left on a branch deleted since", LEFT],
  ] as const)("a commit made on a branch and %s: %s", ([state, reason]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("inactive");
        const { repo, worktree, command } = fixture;
        yield* addRemote(fixture);
        if (state.includes("deleted")) yield* command(worktree, ["checkout", "-b", "topic"]);
        yield* commit(fixture, "first");
        yield* commit(fixture, "second");
        yield* command(repo, ["commit", "--allow-empty", "-m", "newer base"]);
        if (state.startsWith("renamed")) {
          yield* command(worktree, ["branch", "-m", "named"]);
          useThread(fixture, "inactive", "named");
        }
        if (state.includes("reset")) yield* command(worktree, ["reset", "--hard", "HEAD~2"]);
        if (state === "amended") {
          yield* fixture.fs.writeFileString(`${worktree}/tracked.txt`, "amended\n");
          yield* command(worktree, ["commit", "-a", "--amend", "-m", "amended"]);
        }
        if (state === "rebased") yield* command(worktree, ["rebase", "main"]);
        if (state.startsWith("folded"))
          yield* command(worktree, [
            "-c",
            "sequence.editor=sed -i.bak 2s/pick/fixup/",
            "rebase",
            "-i",
            "main",
          ]);
        if (state.includes("deleted")) {
          yield* command(worktree, ["checkout", "feature"]);
          yield* command(worktree, ["branch", "-D", "topic"]);
        }
        const head = yield* headOf(fixture);
        yield* command(repo, ["push", "origin", `${head}:refs/heads/pushed`]);
        expect(yield* outcomeOf(fixture)).toMatchObject(
          reason === null ? { outcome: "removed" } : { outcome: "kept", reason },
        );
      }),
    ),
  );

  it.effect.each([
    ["merged", "removed"],
    ["open", "kept"],
  ] as const)(
    "a review copy that left the head of another %s pull request is %s",
    ([state, outcome]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* ruleFixture("merged");
          const { repo, worktree, command } = fixture;
          const { second } = yield* squashMerged(fixture);
          // Another pull request, fetched by commit the way a review checkout is.
          yield* command(repo, ["checkout", "-b", "other", "main~1"]);
          yield* command(repo, ["commit", "--allow-empty", "-m", "other"]);
          const other = (yield* command(repo, ["rev-parse", "HEAD"])).stdout.trim();
          yield* command(repo, ["checkout", "main"]);
          yield* command(worktree, ["checkout", "--detach", other]);
          yield* command(worktree, ["checkout", "--detach", second]);
          yield* command(repo, ["branch", "-D", "other"]);
          useThread(fixture, "merged", "yunoo/review");
          fixture.setBranchPullRequests({
            work: pullRequest(second),
            other: pullRequest(other, { number: 8, headRef: "other", state }),
          });
          yield* command(repo, ["branch", "-D", "feature"]);
          expect(yield* outcomeOf(fixture)).toMatchObject(
            outcome === "kept" ? { outcome, reason: LEFT } : { outcome },
          );
        }),
      ),
  );

  it.effect.each(["missing", "empty", "garbled"] as const)(
    "keeps a copy whose log of earlier commits is %s",
    (state) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* ruleFixture("inactive");
          const { fs, worktree, command } = fixture;
          const adminDir = (yield* command(worktree, [
            "rev-parse",
            "--absolute-git-dir",
          ])).stdout.trim();
          const log = `${adminDir}/logs/HEAD`;
          if (state === "missing") yield* fs.remove(log);
          else
            yield* fs.writeFileString(
              log,
              state === "empty" ? "" : `${yield* fs.readFileString(log)}not a log\n`,
            );
          expect(yield* outcomeOf(fixture)).toEqual({
            outcome: "kept",
            reason: expect.stringMatching(/^Could not (read which|check that its) commits/),
          });
        }),
      ),
  );

  it.effect("leaves a stash made in the copy in the repository", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* ruleFixture("inactive");
        const { fs, repo, worktree, command } = fixture;
        yield* fs.writeFileString(`${worktree}/tracked.txt`, "stashed work\n");
        yield* command(worktree, ["stash", "push", "-m", "mine"]);
        expect(yield* outcomeOf(fixture)).toMatchObject({ outcome: "removed" });
        expect((yield* command(repo, ["stash", "list"])).stdout).toContain("mine");
        yield* command(repo, ["stash", "apply"]);
        expect(yield* fs.readFileString(`${repo}/tracked.txt`)).toBe("stashed work\n");
      }),
    ),
  );

  it.effect.each([
    ["a commit, even a pushed one", "Commit changed since check"],
    ["an edit", "Has uncommitted changes (1 file)"],
    ["a new file", "Has uncommitted changes (1 file)"],
    ["a terminal", "Open terminal"],
    ["another branch on the same commit", "Repository or branch changed since check"],
    ["its commit gone from the remote", UNSENT],
    [
      "a commit made on no branch and left",
      "Has earlier commits on no branch that are not merged or pushed",
    ],
  ] as const)("reads everything again under the lock: %s keeps the copy", ([change, reason]) =>
    runCleanupTest(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const fixture = yield* pausedMeasurementFixture();
        const { fs, worktree, command } = fixture;
        yield* addRemote(fixture);
        if (change.startsWith("its commit gone")) {
          yield* commit(fixture, "pushed");
          yield* command(worktree, ["push", "origin", "feature"]);
        }
        const run = yield* fixture.service.runNow.pipe(Effect.forkChild);
        yield* Deferred.await(fixture.measuring);
        if (change.startsWith("a commit made")) {
          yield* command(worktree, ["checkout", "--detach"]);
          yield* commit(fixture, "late");
          yield* command(worktree, ["checkout", "feature"]);
        } else if (change.startsWith("a commit")) {
          yield* commit(fixture, "late");
          yield* command(worktree, ["push", "origin", "feature"]);
        } else if (change === "a terminal")
          yield* fixture.openTerminal({ cwd: worktree, worktreePath: worktree });
        else if (change.startsWith("another branch"))
          yield* command(worktree, ["checkout", "-b", "other"]);
        else if (change.startsWith("its commit gone"))
          yield* command(worktree, ["push", "origin", "--delete", "feature"]);
        else
          yield* fs.writeFileString(
            `${worktree}/${change === "an edit" ? "tracked" : "new"}.txt`,
            "late\n",
          );
        yield* Deferred.succeed(fixture.resume, undefined);
        expect((yield* Fiber.join(run)).entries[0]).toMatchObject({ outcome: "kept", reason });
        expect(yield* fs.exists(`${worktree}/tracked.txt`)).toBe(true);
      }),
    ),
  );

  it.effect("keeps a copy that gains a commit after every other check", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const git = yield* GitVcsDriver.GitVcsDriver;
        let late: Effect.Effect<void> = Effect.void;
        const fixture = yield* ruleFixture("inactive").pipe(
          Effect.provideService(GitVcsDriver.GitVcsDriver, {
            ...git,
            // The last Git read before the checkout is deleted.
            execute: (input) =>
              input.operation === "StorageCleanup.worktreeRepository"
                ? late.pipe(Effect.andThen(git.execute(input)))
                : git.execute(input),
          }),
        );
        late = commit(fixture, "late").pipe(Effect.orDie, Effect.asVoid);
        expect(yield* outcomeOf(fixture)).toEqual({
          outcome: "kept",
          reason: "Commit changed since check",
        });
      }),
    ),
  );

  describe("a removal stopped partway", () => {
    // A defect ends the removal where a killed server would: no failure handler runs.
    const stoppedRemoval = Effect.fnUntraced(function* () {
      yield* TestClock.setTime(NOW_MS);
      const fs = yield* FileSystem.FileSystem;
      let stopping = true;
      let root = "";
      let noteAtFirstDelete: boolean | null = null;
      let notePath = "";
      let deletedCount = 0;
      const fixture = yield* cleanupFixture().pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          remove: (target, options) =>
            Effect.gen(function* () {
              if (!stopping || root === "" || !target.startsWith(`${root}/`))
                return yield* fs.remove(target, options);
              noteAtFirstDelete ??= yield* fs.exists(notePath);
              if (deletedCount === 2) return yield* Effect.die("server killed");
              deletedCount++;
              return yield* fs.remove(target, options);
            }),
        }),
      );
      const { worktree, repo, command } = fixture;
      for (const name of ["a", "b", "c", "d"])
        yield* fs.writeFileString(`${repo}/${name}.txt`, `${name}\n`);
      yield* command(repo, ["add", "."]);
      yield* command(repo, ["commit", "-m", "more files"]);
      yield* command(worktree, ["merge", "--ff-only", "main"]);
      yield* addRemote(fixture);
      root = yield* fs.realPath(worktree);
      const adminDir = (yield* command(worktree, [
        "rev-parse",
        "--absolute-git-dir",
      ])).stdout.trim();
      notePath = `${adminDir}/${NOTE}`;
      yield* fixture.service.runNow.pipe(Effect.exit);
      expect(noteAtFirstDelete, "the note is on disk before the first delete").toBe(true);
      const deleted = (yield* command(worktree, ["status", "--porcelain"])).stdout;
      expect(deleted).toMatch(/^ D /);
      stopping = false;
      yield* TestClock.adjust("1 hour");
      return { ...fixture, notePath, deleted };
    });
    const present = ({ fs, worktree }: Fixture) =>
      Effect.map(fs.readDirectory(worktree), (names) => names.toSorted());

    it.effect("finishes on the next cleanup", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* stoppedRemoval();
          expect(yield* outcomeOf(fixture)).toMatchObject({ outcome: "removed" });
          expect(yield* fixture.fs.exists(fixture.notePath)).toBe(false);
          expect((yield* fixture.command(fixture.repo, ["worktree", "list"])).stdout).not.toContain(
            fixture.worktree,
          );
        }),
      ),
    );

    it.effect.each([
      "an edited file",
      "a new file",
      "a staged deletion",
      "an unreadable note",
      "a note for another commit",
      "a commit since",
      "a turn since",
    ] as const)("keeps the copy with %s, exactly as it is", (doubt) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* stoppedRemoval();
          const { fs, worktree, command, notePath, deleted } = fixture;
          const left = (yield* present(fixture)).find((name) => name.endsWith(".txt"))!;
          if (doubt === "an edited file")
            yield* fs.writeFileString(`${worktree}/${left}`, "my work\n");
          else if (doubt === "a new file")
            yield* fs.writeFileString(`${worktree}/new.txt`, "new\n");
          else if (doubt === "a staged deletion") yield* command(worktree, ["rm", left]);
          else if (doubt === "an unreadable note") yield* fs.writeFileString(notePath, '{"head":');
          else if (doubt === "a note for another commit")
            yield* fs.writeFileString(
              notePath,
              (yield* fs.readFileString(notePath)).replace(/"head":"[0-9a-f]+/, `$&0`),
            );
          else if (doubt === "a commit since") {
            yield* command(worktree, ["commit", "--allow-empty", "-m", "since"]);
            yield* command(worktree, ["push", "origin", "feature"]);
          } else
            fixture.setThreads([
              shell({
                branch: "feature",
                worktreePath: worktree,
                settledAt: null,
                latestUserMessageAt: at(60_000),
              }),
            ]);
          if (doubt === "a turn since") yield* TestClock.adjust("20 days");
          const before = yield* present(fixture);
          for (const _run of ["first", "second"]) {
            expect(yield* outcomeOf(fixture)).toMatchObject({
              outcome: "kept",
              reason: expect.stringContaining("uncommitted changes"),
            });
            expect(yield* present(fixture)).toEqual(before);
          }
          expect(deleted).not.toBe("");
        }),
      ),
    );

    it.effect.each(["by Git", "by copying"] as const)(
      "never takes a folder made again at the same path %s for its own",
      (how) =>
        runCleanupTest(
          Effect.gen(function* () {
            const fixture = yield* stoppedRemoval();
            const { fs, repo, worktree, command } = fixture;
            if (how === "by Git") {
              yield* fs.remove(worktree, { recursive: true });
              yield* command(repo, ["worktree", "prune"]);
              yield* command(repo, ["worktree", "add", worktree, "feature"]);
              yield* fs.remove(`${worktree}/tracked.txt`);
            } else {
              yield* fs.copy(worktree, `${worktree}-copy`);
              yield* fs.remove(worktree, { recursive: true });
              yield* fs.rename(`${worktree}-copy`, worktree);
            }
            const before = yield* present(fixture);
            expect(yield* outcomeOf(fixture)).toMatchObject({
              outcome: "kept",
              reason: expect.stringContaining("uncommitted changes"),
            });
            expect(yield* present(fixture)).toEqual(before);
          }),
        ),
    );

    it.effect("deletes nothing when its note cannot be written", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const fixture = yield* ruleFixture("inactive").pipe(
            Effect.provideService(FileSystem.FileSystem, {
              ...fs,
              rename: (from, to) =>
                fs.rename(from, to.endsWith(NOTE) ? `${to}/missing/folder` : to),
            }),
          );
          const before = yield* present(fixture);
          expect(yield* outcomeOf(fixture)).toMatchObject({ outcome: "failed" });
          expect(yield* present(fixture)).toEqual(before);
        }),
      ),
    );

    it.effect("leaves no note behind a removal refused before it deleted anything", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* ruleFixture("inactive");
          const { fs, worktree, command } = fixture;
          yield* command(worktree, ["worktree", "lock", worktree]);
          expect(yield* outcomeOf(fixture)).toMatchObject({ outcome: "failed" });
          yield* command(worktree, ["worktree", "unlock", worktree]);
          yield* fs.remove(`${worktree}/tracked.txt`);
          yield* TestClock.adjust("1 hour");
          expect(yield* outcomeOf(fixture)).toMatchObject({ outcome: "kept" });
          expect(yield* fs.exists(`${worktree}/tracked.txt`)).toBe(false);
        }),
      ),
    );
  });

  it.live.each([
    ["an unsent commit", "kept"],
    ["a removal stopped partway", "removed"],
    ["a removal stopped partway, then an edit", "kept"],
    ["an edit while it is measured", "kept"],
    ["a commit after its last status", "kept"],
  ] as const)("a task folder checkout with %s is %s", ([state, outcome]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const git = yield* GitVcsDriver.GitVcsDriver;
        // Cleanup reads the status before it measures the checkout, and once more after.
        const lateStatus = state.startsWith("an edit while") ? 1 : 2;
        let late: { readonly cwd: string; readonly change: Effect.Effect<void> } | null = null;
        let statuses = 0;
        const { service, fs, repo, command, setTaskFolders, setThreads } =
          yield* cleanupFixture().pipe(
            Effect.provideService(GitVcsDriver.GitVcsDriver, {
              ...git,
              execute: (input) =>
                git
                  .execute(input)
                  .pipe(
                    Effect.tap(() =>
                      late !== null &&
                      input.cwd === late.cwd &&
                      input.operation === "StorageCleanup.localChanges" &&
                      ++statuses === lateStatus
                        ? late.change
                        : Effect.void,
                    ),
                  ),
            }),
          );
        const folder = `${repo}/dist/api`;
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* command(folder, ["init", "-b", "main"]);
        yield* command(folder, ["config", "user.email", "cleanup@example.test"]);
        yield* command(folder, ["config", "user.name", "Cleanup test"]);
        yield* fs.writeFileString(`${folder}/tracked.txt`, "original\n");
        yield* fs.writeFileString(`${folder}/other.txt`, "original\n");
        yield* command(folder, ["add", "."]);
        yield* command(folder, ["commit", "-m", "initial"]);
        const context = yield* Layer.build(
          layerTaskFoldersWithGit({
            workspaceRoot: repo,
            trackedFolders: [{ name: "api", path: folder }],
            thread: null,
          }).pipe(Layer.provide(NodeCrypto.layer)),
        );
        const taskFolders = Context.get(context, TaskFolders.TaskFolders);
        const plan = yield* taskFolders.plan({ projectId: ProjectId.make("project-1") });
        const { taskFolder } = yield* taskFolders.create({
          plan: plan!,
          branch: "task",
          projectStart: { refName: "main", baseRefName: "main" },
          startFromOrigin: false,
          projectCommands: "permitted",
        });
        setTaskFolders(taskFolders);
        setThreads([shell({ branch: "task", worktreePath: taskFolder.root })]);
        const checkout = taskFolder.repositories[0]!.worktreePath;
        if (state === "an unsent commit") {
          yield* fs.writeFileString(`${checkout}/tracked.txt`, "unsent\n");
          yield* command(checkout, ["commit", "-am", "unsent"]);
        } else if (state.includes("while") || state.includes("after")) {
          const edit = fs.writeFileString(`${checkout}/tracked.txt`, "late\n");
          late = {
            cwd: checkout,
            change: (state.startsWith("a commit")
              ? edit.pipe(Effect.andThen(command(checkout, ["commit", "-am", "late"])))
              : edit
            ).pipe(Effect.orDie, Effect.asVoid),
          };
        } else {
          const read = (args: string[]) =>
            command(checkout, args).pipe(Effect.map(({ stdout }) => stdout.trim()));
          const info = yield* fs.stat(checkout);
          yield* fs.writeFileString(
            `${yield* read(["rev-parse", "--absolute-git-dir"])}/${NOTE}`,
            JSON.stringify({
              head: yield* read(["rev-parse", "HEAD"]),
              folder: `${info.dev}:${Option.getOrThrow(info.ino)}:${Option.getOrThrow(info.birthtime).getTime()}`,
              startedAt: (yield* DateTime.now).epochMilliseconds,
            }),
          );
          yield* fs.remove(`${checkout}/tracked.txt`);
          if (outcome === "kept") yield* fs.writeFileString(`${checkout}/other.txt`, "my work\n");
        }
        const report = yield* service.runNow;
        expect(report.entries.find((entry) => entry.path === checkout)).toMatchObject({
          outcome,
          ...(state.startsWith("an edit while") && { reason: "Has uncommitted changes (1 file)" }),
        });
        expect(yield* fs.exists(`${checkout}/other.txt`)).toBe(outcome === "kept");
        if (late !== null) {
          expect(statuses).toBeGreaterThanOrEqual(lateStatus);
          expect(yield* fs.readFileString(`${checkout}/tracked.txt`)).toBe("late\n");
        }
        if (state.endsWith("edit"))
          expect(yield* fs.readFileString(`${checkout}/other.txt`)).toBe("my work\n");
      }),
    ),
  );

  describe("turning cleanup of merged pull requests on", () => {
    const mergedOn = {
      storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeOnMerge: true },
    };
    const mergedFixture = Effect.fnUntraced(function* (
      overrides: Partial<StorageCleanupSettings> = {},
    ) {
      yield* TestClock.setTime(NOW_MS);
      const fixture = yield* cleanupFixture({
        ...DEFAULT_SERVER_SETTINGS.storageCleanup,
        ...overrides,
      });
      const { second } = yield* squashMerged(fixture);
      fixture.setBranchPullRequests({ feature: pullRequest(second, { headRef: "feature" }) });
      return { fixture, second };
    });
    const stateOf = ({ service }: Fixture) =>
      Stream.runHead(service.worktreeStates).pipe(Effect.map(Option.getOrThrow));
    const newPreview = (): StorageCleanup.MergedCleanupPreview => ({
      checked: new Map(),
      checking: null,
    });
    const removableOf = ({ checked }: StorageCleanup.MergedCleanupPreview) =>
      [...checked].flatMap(([key, { removable }]) => (removable ? [key] : []));
    const previewOf = Effect.fnUntraced(function* ({ service }: Fixture) {
      const preview = newPreview();
      expect(yield* service.previewMergedCleanup(preview)).toBe(true);
      return removableOf(preview);
    });
    /** Everything a cleanup could touch: files, refs, logs and the notes kept beside them. */
    const snapshotOf = Effect.fnUntraced(function* ({ fs, repo, worktree, command }: Fixture) {
      const files = Effect.fnUntraced(function* (root: string) {
        const names = (yield* fs.readDirectory(root, { recursive: true })).toSorted();
        return yield* Effect.forEach(names, (name) =>
          fs.stat(`${root}/${name}`).pipe(
            Effect.map((info) => [
              name,
              info.type === "File" ? String(info.size) : info.type,
              // Reading status refreshes the index and a fetch touches its own files.
              info.type === "File" && !/(^|\/)(index|FETCH_HEAD)$/.test(name)
                ? Option.getOrNull(info.mtime)?.getTime()
                : null,
            ]),
          ),
        );
      });
      return {
        worktree: yield* files(worktree),
        admin: yield* files(`${repo}/.git/worktrees`),
        refs: (yield* command(repo, ["for-each-ref"])).stdout,
      };
    });

    it.effect("tells what it would remove without touching anything, then removes just that", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture } = yield* mergedFixture();
          const before = yield* snapshotOf(fixture);
          const preview = newPreview();
          expect(yield* fixture.service.previewMergedCleanup(preview)).toBe(true);
          const measured = yield* fixture.service.measureFolder(fixture.worktree);
          expect(yield* snapshotOf(fixture)).toEqual(before);
          const key = yield* fixture.fs.realPath(fixture.worktree);
          const activityAt = at(-30 * DAY_MS).epochMilliseconds;
          expect([...preview.checked]).toEqual([[key, { removable: true, activityAt }]]);
          expect(yield* fixture.service.listWorktrees).toMatchObject([
            { key, activityAt, running: false },
          ]);

          expect((yield* fixture.service.runNow).counts.removed).toBe(0);
          expect((yield* stateOf(fixture)).lastCleanup).toBeNull();
          fixture.setSettings(mergedOn);
          const report = yield* fixture.service.runNow;
          expect(yield* fixture.fs.exists(fixture.worktree)).toBe(false);
          expect(measured).toEqual({ bytes: report.bytesFreed, holdsRepository: false });
          expect(yield* fixture.service.listWorktrees).toEqual([]);
        }),
      ),
    );

    it.effect.each([
      ["a later commit nothing else has", "unsent-work"],
      ["an edited file", "unsaved-changes"],
      ["a new file", "unsaved-changes"],
      ["an ignored file it was told to keep", "unsaved-changes"],
      ["a merge left unfinished", "unfinished-operation"],
      ["an agent session still open", "in-use"],
      ["a terminal still open", "in-use"],
      ["an unanswered check", "unchecked"],
    ] as const)("keeps a merged copy with %s and says so: %s", ([state, reason]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture } = yield* mergedFixture(
            state.startsWith("an ignored") ? { worktreeKeepWhen: "any-local-files" } : {},
          );
          const { fs, worktree, command } = fixture;
          const merged = pullRequest(yield* headOf(fixture), { headRef: "feature" });
          if (state.startsWith("a later commit")) yield* commit(fixture, "later");
          if (state === "an edited file") yield* fs.writeFileString(`${worktree}/tracked.txt`, "x");
          if (state === "a new file") yield* fs.writeFileString(`${worktree}/new.txt`, "x");
          if (state.startsWith("an ignored")) yield* fs.writeFileString(`${worktree}/.env`, "x");
          if (state.startsWith("a merge left"))
            yield* fs.writeFileString(
              (yield* command(worktree, [
                "rev-parse",
                "--path-format=absolute",
                "--git-path",
                "MERGE_HEAD",
              ])).stdout.trim(),
              `${merged.headSha}\n`,
            );
          if (state.startsWith("an agent")) fixture.setOpenSessionCwd(worktree);
          if (state.startsWith("a terminal")) {
            yield* fixture.openTerminal({ cwd: worktree, worktreePath: worktree });
            fixture.setThreads([
              shell({
                branch: "feature",
                worktreePath: worktree,
                pullRequests: [mergedLink],
              }),
            ]);
          }
          if (state.startsWith("an unanswered"))
            yield* fs.writeFileString(
              (yield* command(worktree, [
                "rev-parse",
                "--path-format=absolute",
                "--git-path",
                "logs/HEAD",
              ])).stdout.trim(),
              "not a log\n",
            );
          const before = yield* snapshotOf(fixture);
          expect(yield* previewOf(fixture)).toEqual([]);
          expect(yield* snapshotOf(fixture)).toEqual(before);

          fixture.setSettings({
            storageCleanup: {
              ...mergedOn.storageCleanup,
              ...(state.startsWith("an ignored") && { worktreeKeepWhen: "any-local-files" }),
            },
          });
          yield* fixture.service.runNow;
          expect(yield* fs.exists(`${worktree}/tracked.txt`)).toBe(true);
          expect((yield* stateOf(fixture)).kept).toEqual([
            {
              key: yield* fs.realPath(worktree),
              threadId: "thread-1",
              threadTitle: "Thread",
              projectTitle: fixture.repo.split("/").at(-1),
              reason,
            },
          ]);
        }),
      ),
    );

    it.effect("does not list a copy still being worked on, or one no rule wants gone yet", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture } = yield* mergedFixture({ worktreeAfterDays: 3650 });
          yield* fixture.service.runNow;
          expect((yield* stateOf(fixture)).kept).toEqual([]);
          fixture.setSettings(mergedOn);
          fixture.setBranchPullRequests({
            feature: pullRequest(yield* headOf(fixture), { headRef: "feature", state: "open" }),
          });
          yield* fixture.service.runNow;
          expect((yield* stateOf(fixture)).kept).toEqual([]);
        }),
      ),
    );

    it.effect.each([
      ["keeps its copies", { mode: "off" }, 0],
      ["already removes them", { mode: "custom", merge: true }, 0],
      ["has rules of its own without this one", { mode: "custom", merge: false }, 0],
      ["follows the machine", null, 1],
    ] as const)("previews nothing it would not change: a project that %s", ([, policy, count]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture } = yield* mergedFixture();
          const { worktreeOnMerge: _, ...rules } = DEFAULT_SERVER_SETTINGS.storageCleanup;
          if (policy !== null)
            fixture.setSettings({
              projectSettingsOverrides: {
                [ProjectId.make("project-1")]: {
                  worktreeCleanup:
                    policy.mode === "off"
                      ? { mode: "off" }
                      : { mode: "custom", rules: { ...rules, worktreeOnMerge: policy.merge } },
                },
              },
            });
          expect(yield* previewOf(fixture)).toHaveLength(count);
        }),
      ),
    );

    it.effect("previews without following a branch or restoring a half-removed copy", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture } = yield* mergedFixture();
          const { fs, worktree, command } = fixture;
          const adminDir = (yield* command(worktree, [
            "rev-parse",
            "--absolute-git-dir",
          ])).stdout.trim();
          const info = yield* fs.stat(worktree);
          const note = JSON.stringify({
            head: yield* headOf(fixture),
            folder: `${info.dev}:${Option.getOrThrow(info.ino)}:${Option.getOrThrow(info.birthtime).getTime()}`,
            startedAt: NOW_MS,
          });
          yield* fs.writeFileString(`${adminDir}/${NOTE}`, note);
          yield* fs.remove(`${worktree}/tracked.txt`);
          expect(yield* previewOf(fixture)).toEqual([]);
          expect(yield* fs.exists(`${worktree}/tracked.txt`)).toBe(false);
          expect(yield* fs.readFileString(`${adminDir}/${NOTE}`)).toBe(note);

          yield* command(worktree, ["checkout", "-f", "-b", "other"]);
          expect(yield* previewOf(fixture)).toEqual([]);
          expect(fixture.threadBranches()).toEqual(["feature"]);
        }),
      ),
    );

    it.effect("measures a copy holding another repository, and says that cleanup keeps it", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture } = yield* mergedFixture();
          const { fs, service, worktree, command } = fixture;
          const before = yield* service.measureFolder(worktree);
          expect(before.holdsRepository).toBe(false);
          yield* fs.makeDirectory(`${worktree}/dist/own`, { recursive: true });
          yield* command(`${worktree}/dist/own`, ["init"]);
          yield* fs.writeFileString(`${worktree}/dist/own/large.txt`, "x".repeat(100_000));
          const after = yield* service.measureFolder(worktree);
          expect(after.holdsRepository).toBe(true);
          expect(after.bytes).toBeGreaterThan(before.bytes! + 100_000);
          fixture.setSettings(mergedOn);
          yield* service.runNow;
          expect(yield* fs.exists(`${worktree}/dist/own/large.txt`)).toBe(true);
        }),
      ),
    );

    /** Two merged copies, and a preview held on the second. */
    const heldPreview = Effect.fnUntraced(function* () {
      const { fixture, second } = yield* mergedFixture();
      const other = `${fixture.config.worktreesDir}/other`;
      yield* fixture.command(fixture.repo, ["worktree", "add", "-b", "other", other, second]);
      fixture.setThreads([
        shell({ branch: "feature", worktreePath: fixture.worktree }),
        shell({ id: ThreadId.make("thread-2"), branch: "other", worktreePath: other }),
      ]);
      fixture.setBranchPullRequests({
        feature: pullRequest(second, { headRef: "feature" }),
        other: pullRequest(second, { headRef: "other", number: 8 }),
      });
      const held = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      fixture.setOnBranchAsked((branch) =>
        branch === "other"
          ? Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(resume)))
          : Effect.void,
      );
      const preview = newPreview();
      const fiber = yield* fixture.service.previewMergedCleanup(preview).pipe(Effect.forkChild);
      yield* Deferred.await(held);
      const keys = yield* Effect.forEach([fixture.worktree, other], (folder) =>
        fixture.fs.realPath(folder),
      );
      return { fixture, preview, fiber, resume, keys };
    });

    it.effect("goes on with a preview while a cleanup without a rule runs", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture, preview, fiber, resume, keys } = yield* heldPreview();
          yield* fixture.service.runNow;
          yield* Deferred.succeed(resume, undefined);
          expect(yield* Fiber.join(fiber)).toBe(true);
          expect(removableOf(preview)).toEqual(keys);
          expect(fixture.askedBranches).toEqual(["feature", "other"]);
        }),
      ),
    );

    it.effect("stops a preview for a cleanup that deletes, then goes on from there", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture, preview, fiber, resume, keys } = yield* heldPreview();
          fixture.setSettings({
            storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeAfterDays: 3650 },
          });
          // Never resumed, so this only ends if the preview gives way.
          yield* fixture.service.runNow;
          expect(yield* Fiber.join(fiber)).toBe(false);
          expect(removableOf(preview)).toEqual(keys.slice(0, 1));
          // Would keep the first one if it were checked again.
          yield* fixture.fs.writeFileString(`${fixture.worktree}/new.txt`, "x");
          yield* Deferred.succeed(resume, undefined);
          expect(yield* fixture.service.previewMergedCleanup(preview)).toBe(true);
          expect(removableOf(preview)).toEqual(keys);
          expect(fixture.askedBranches).toEqual(["feature", "other", "other"]);
        }),
      ),
    );

    it.effect("asks the host about a commit once a day to preview, and each time to delete", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const { fixture } = yield* mergedFixture();
          expect(yield* previewOf(fixture)).toHaveLength(1);
          yield* TestClock.adjust("23 hours");
          expect(yield* previewOf(fixture)).toHaveLength(1);
          expect(fixture.askedBranches).toEqual(["feature"]);
          yield* TestClock.adjust("1 hour");
          expect(yield* previewOf(fixture)).toHaveLength(1);
          expect(fixture.askedBranches).toHaveLength(2);
          // Another commit is another question.
          yield* commit(fixture, "later");
          expect(yield* previewOf(fixture)).toEqual([]);
          expect(fixture.askedBranches).toHaveLength(3);
          fixture.setSettings(mergedOn);
          yield* fixture.service.runNow;
          expect(fixture.askedBranches).toHaveLength(4);
        }),
      ),
    );

    it.effect("remembers the last cleanup that removed something, across restarts", () =>
      runCleanupTest(
        Effect.gen(function* () {
          const config = yield* ServerConfig.ServerConfig;
          const fs = yield* FileSystem.FileSystem;
          const file = `${config.stateDir}/storage-cleanup-last.json`;
          const earlier = { finishedAt: "2026-06-01T12:00:00.000Z", removed: 6, bytesFreed: 42 };
          yield* fs.writeFileString(file, JSON.stringify(earlier));
          const { fixture } = yield* mergedFixture();
          yield* fixture.service.runNow;
          expect((yield* stateOf(fixture)).lastCleanup).toEqual(earlier);
          fixture.setSettings(mergedOn);
          const report = yield* fixture.service.runNow;
          const last = {
            finishedAt: report.finishedAt,
            removed: 1,
            bytesFreed: report.bytesFreed,
          };
          expect(yield* stateOf(fixture)).toEqual({ cleaning: false, kept: [], lastCleanup: last });
          expect(JSON.parse(yield* fs.readFileString(file))).toEqual(last);
          yield* fixture.service.runNow;
          expect((yield* stateOf(fixture)).lastCleanup).toEqual(last);
        }),
      ),
    );
  });
});

describe("the working copies of threads about to be deleted", () => {
  const settingsWith = (worktreeOnDelete: boolean): StorageCleanupSettings => ({
    ...DEFAULT_SERVER_SETTINGS.storageCleanup,
    worktreeOnDelete,
  });
  const threadOf = (fixture: { readonly worktree: string }) =>
    shell({ branch: "feature", worktreePath: fixture.worktree });

  it.effect.each([
    ["with nothing to lose", null],
    ["with an edited file", "unsaved-changes"],
    ["with an untracked file", "unsaved-changes"],
    ["with a commit never sent", "unsent-work"],
    ["on no branch, with a commit never sent on its own", "unsent-work"],
    ["with a merge in progress", "unfinished-operation"],
    ["shared with a thread that stays", "shared"],
    ["shared with a side chat deleted with it", null],
    ["outside the managed folder", "unmanaged"],
    ["that Git cannot read", "unchecked"],
    // Cleanup cannot read such a project from its folder yet, so its copies stay.
    ["of a bare project", "unchecked"],
    ["already gone", "gone"],
  ] as const)("says what becomes of a copy %s, and changes nothing", ([state, kept]) =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture(settingsWith(true));
        const { fs, repo, command, service } = fixture;
        let worktree = fixture.worktree;
        if (state === "outside the managed folder") {
          worktree = `${yield* fs.realPath(yield* fs.makeTempDirectoryScoped())}/elsewhere`;
          yield* command(repo, ["worktree", "move", fixture.worktree, worktree]);
        }
        const thread = threadOf({ worktree });
        const other = {
          ...thread,
          id: ThreadId.make("other"),
          lineage: state.includes("side chat")
            ? { ...thread.lineage, parentThreadId: thread.id, sideChat: true }
            : thread.lineage,
        };
        fixture.setThreads(state.startsWith("shared") ? [thread, other] : [thread]);
        if (state === "with an edited file")
          yield* fs.writeFileString(`${worktree}/tracked.txt`, "edited\n");
        if (state === "with an untracked file")
          yield* fs.writeFileString(`${worktree}/notes.txt`, "notes\n");
        if (state.endsWith("with a commit never sent") || state.startsWith("on no branch"))
          yield* command(worktree, ["commit", "--allow-empty", "-m", "own"]);
        if (state.startsWith("on no branch"))
          yield* command(worktree, ["checkout", "--detach", "main"]);
        if (state === "with a merge in progress") {
          yield* command(repo, ["commit", "--allow-empty", "-m", "main moves on"]);
          yield* command(worktree, ["merge", "--no-ff", "--no-commit", "main"]);
        }
        if (state === "that Git cannot read")
          yield* fs.writeFileString(`${worktree}/.git`, "gitdir: /nowhere\n");
        if (state === "of a bare project") {
          for (const entry of yield* fs.readDirectory(`${repo}/.git`))
            yield* fs.rename(`${repo}/.git/${entry}`, `${repo}/${entry}`);
          yield* fs.remove(`${repo}/.git`);
          yield* command(repo, ["--git-dir=.", "config", "core.bare", "true"]);
          yield* command(repo, ["--git-dir=.", "worktree", "repair", worktree]);
        }
        if (state === "already gone")
          yield* command(repo, ["worktree", "remove", "--force", worktree]);

        for (const automatic of [true, false]) {
          fixture.setSettings({ storageCleanup: settingsWith(automatic) });
          const { copies } = yield* service.workingCopiesOf([thread.id]);
          expect(copies).toEqual(
            kept === "gone"
              ? []
              : [
                  {
                    threadIds: state.includes("side chat") ? [thread.id, other.id] : [thread.id],
                    path: worktree,
                    automatic,
                    kept,
                  },
                ],
          );
          expect(yield* fs.exists(worktree)).toBe(kept !== "gone");
          expect(yield* fs.exists(`${fixture.config.stateDir}/storage-cleanup-requests.json`)).toBe(
            false,
          );
        }
      }),
    ),
  );

  it.live.each([
    ["with nothing to lose", "removed"],
    ["with an edited file", "kept"],
    ["with an untracked file", "kept"],
    ["with a commit never sent", "kept"],
    ["a thread joined since", "kept"],
  ] as const)(
    "deletes the copy it is asked for on a machine that keeps copies, %s: %s",
    ([state, outcome]) =>
      runCleanupTest(
        Effect.gen(function* () {
          const fixture = yield* cleanupFixture(settingsWith(false));
          const { fs, repo, worktree, command, service } = fixture;
          const thread = threadOf(fixture);
          // Another deleted thread nobody asked about.
          const other = `${worktree}-other`;
          yield* command(repo, ["worktree", "add", "-b", "other", other]);
          const gone = { ...thread, deletedAt: at(-DAY_MS) };
          fixture.setDeletedThreads([
            { ...gone, id: ThreadId.make("other"), branch: "other", worktreePath: other },
          ]);
          // Still live, so there is nothing to delete yet.
          yield* service.deleteWorkingCopiesOf([thread.id]);
          yield* service.drain;
          expect(yield* fs.exists(worktree)).toBe(true);

          fixture.setThreads([]);
          fixture.setDeletedThreads([
            gone,
            { ...gone, id: ThreadId.make("other"), branch: "other", worktreePath: other },
          ]);
          if (state === "with an edited file")
            yield* fs.writeFileString(`${worktree}/tracked.txt`, "edited\n");
          if (state === "with an untracked file")
            yield* fs.writeFileString(`${worktree}/notes.txt`, "notes\n");
          if (state === "with a commit never sent")
            yield* command(worktree, ["commit", "--allow-empty", "-m", "own"]);
          if (state === "a thread joined since")
            fixture.setThreads([{ ...thread, id: ThreadId.make("joined") }]);
          yield* service.deleteWorkingCopiesOf([thread.id]);
          yield* service.drain;
          expect(yield* fs.exists(worktree)).toBe(outcome === "kept");
          expect(yield* fs.exists(other)).toBe(true);
          // One request, one try: the machine keeps copies otherwise.
          yield* command(repo, ["show-ref", "--verify", "refs/heads/feature"]);
          if (outcome === "kept") {
            yield* command(worktree, ["reset", "--hard", "main"]);
            yield* command(worktree, ["clean", "-fd"]);
            yield* service.runNow;
            expect(yield* fs.exists(worktree)).toBe(true);
          }
        }),
      ),
  );

  it.live("keeps a copy for unsent work on the branch of any thread deleted with it", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture(settingsWith(true));
        const { fs, repo, worktree, command, service } = fixture;
        const thread = { ...threadOf(fixture), deletedAt: at(-DAY_MS) };
        yield* command(worktree, ["commit", "--allow-empty", "-m", "own"]);
        yield* command(worktree, ["checkout", "--detach", "main"]);
        fixture.setThreads([]);
        fixture.setDeletedThreads([
          { ...thread, id: ThreadId.make("sent"), branch: "main" },
          thread,
        ]);
        yield* service.runNow;
        expect(yield* fs.exists(worktree)).toBe(true);

        yield* command(repo, ["merge", "--ff-only", "feature"]);
        yield* service.runNow;
        expect(yield* fs.exists(worktree)).toBe(false);
      }),
    ),
  );

  it.live("does not promise that a task folder stays when some of its repositories may go", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture(settingsWith(true));
        const { repo, worktree, command, service } = fixture;
        const second = `${worktree}-second`;
        yield* command(repo, ["worktree", "add", "-b", "second", second]);
        yield* command(second, ["commit", "--allow-empty", "-m", "own"]);
        fixture.setTaskFolders({
          find: () =>
            Effect.succeed({
              root: fixture.config.worktreesDir,
              projectId: ProjectId.make("project-1"),
              projectRoot: repo,
              anchor: repo,
              projectPath: worktree,
              projectIsWorktree: true,
              repositories: [{ repositoryPath: repo, worktreePath: second, name: "second" }],
            }),
          remove: () => Effect.succeed({ removed: [], kept: [] }),
        });
        fixture.setThreads([threadOf(fixture)]);
        for (const [automatic, kept] of [
          [true, "unchecked"],
          [false, "unsent-work"],
        ] as const) {
          fixture.setSettings({ storageCleanup: settingsWith(automatic) });
          const { copies } = yield* service.workingCopiesOf([ThreadId.make("thread-1")]);
          expect(copies).toEqual([expect.objectContaining({ automatic, kept })]);
        }
      }),
    ),
  );

  it.live("goes on after a restart with a copy that waited for its agent to stop", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture(settingsWith(false));
        const { fs, worktree, service, config } = fixture;
        const requests = `${config.stateDir}/storage-cleanup-requests.json`;
        const thread = { ...threadOf(fixture), deletedAt: at(-DAY_MS) };
        fixture.setThreads([]);
        fixture.setDeletedThreads([thread]);
        fixture.setOpenSessionCwd(worktree);
        yield* service.deleteWorkingCopiesOf([thread.id]);
        yield* service.drain;
        expect(yield* fs.exists(worktree)).toBe(true);
        expect(yield* fs.readFileString(requests)).toBe(`["${thread.id}"]\n`);

        yield* fixture.command(fixture.repo, ["worktree", "remove", worktree]);
        const restarted = yield* cleanupFixture(settingsWith(false));
        expect(yield* fs.exists(requests)).toBe(true);
        restarted.setThreads([]);
        restarted.setDeletedThreads([{ ...thread, worktreePath: restarted.worktree }]);
        yield* restarted.service.runNow;
        expect(yield* fs.exists(restarted.worktree)).toBe(false);
        expect(yield* fs.exists(requests)).toBe(false);
      }),
    ),
  );
});

describe("the check for work that exists only here", () => {
  const inspect = Effect.fnUntraced(function* (
    fixture: Effect.Success<ReturnType<typeof cleanupFixture>>,
    copy: Partial<StorageCleanup.ThreadWorkingCopy> = {},
  ) {
    const unsentWork = yield* fixture.service.unsentWorkInspector;
    return yield* unsentWork({
      worktreePath: fixture.worktree,
      branch: "feature",
      projectId: ProjectId.make("project-1"),
      projectRoot: fixture.repo,
      ...copy,
    });
  });
  const commit = Effect.fnUntraced(function* (
    { fs, command }: Effect.Success<ReturnType<typeof cleanupFixture>>,
    cwd: string,
  ) {
    yield* fs.writeFileString(`${cwd}/tracked.txt`, "new work\n");
    yield* command(cwd, ["commit", "-am", "work"]);
  });

  it.live("passes a clean worktree whose commits landed, and says when that changes", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        const work = yield* inspect(fixture);
        expect(work.reason).toBeNull();
        expect(yield* work.recheck).toBeNull();
        yield* fixture.fs.writeFileString(`${fixture.worktree}/new.txt`, "late\n");
        expect(yield* work.recheck).toBe("has uncommitted changes (1 file)");
        yield* fixture.fs.remove(`${fixture.worktree}/new.txt`);
        yield* commit(fixture, fixture.worktree);
        expect(yield* work.recheck).toBe("commit changed since check");
      }),
    ),
  );

  it.live("keeps a worktree outside the managed folder with commits that are not sent", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        const outside = `${yield* fixture.fs.realPath(yield* fixture.fs.makeTempDirectoryScoped())}/outside`;
        yield* fixture.command(fixture.repo, ["worktree", "add", "-b", "outside", outside]);
        yield* commit(fixture, outside);
        const copy = { worktreePath: outside, branch: "outside" };
        expect((yield* inspect(fixture, copy)).reason).toBe(
          "has commits that are not merged or pushed",
        );
        yield* fixture.command(fixture.repo, ["merge", "--ff-only", "outside"]);
        expect((yield* inspect(fixture, copy)).reason).toBeNull();
      }),
    ),
  );

  it.live("keeps the thread's own branch when the worktree moved to another", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        const { command, repo, worktree } = fixture;
        yield* command(repo, ["branch", "own"]);
        const other = `${worktree}-own`;
        yield* command(repo, ["worktree", "add", other, "own"]);
        yield* commit(fixture, other);
        yield* command(repo, ["worktree", "remove", other]);
        expect((yield* inspect(fixture, { branch: "own" })).reason).toBe(
          "has commits that are not merged or pushed",
        );
      }),
    ),
  );

  it.live("goes by the branch once the worktree is removed", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        const { command, fs, repo, worktree } = fixture;
        yield* commit(fixture, worktree);
        yield* fs.rename(worktree, `${worktree}-unmounted`);
        // Git still counts on it, as when its disk is not there.
        expect((yield* inspect(fixture)).reason).toBe("worktree is missing");
        yield* fs.rename(`${worktree}-unmounted`, worktree);
        yield* command(repo, ["worktree", "remove", worktree]);
        expect((yield* inspect(fixture)).reason).toBe("has commits that are not merged or pushed");
        yield* command(repo, ["merge", "--ff-only", "feature"]);
        const work = yield* inspect(fixture);
        expect(work.reason).toBeNull();
        expect(yield* work.recheck).toBeNull();
        yield* fs.makeDirectory(worktree);
        expect(yield* work.recheck).toBe("worktree came back since check");
      }),
    ),
  );

  it.live("keeps what Git cannot answer for", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        const plain = yield* fixture.fs.realPath(yield* fixture.fs.makeTempDirectoryScoped());
        expect((yield* inspect(fixture, { worktreePath: plain })).reason).toContain(
          "could not be checked",
        );
      }),
    ),
  );

  it.live("keeps a No project folder until it holds no files", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        const scratchRoot = `${fixture.config.baseDir}/scratch`;
        const folder = `${scratchRoot}/quiet-otter`;
        const copy = { worktreePath: folder, branch: null, projectRoot: scratchRoot };
        yield* fixture.fs.makeDirectory(folder, { recursive: true });
        yield* fixture.fs.writeFileString(`${folder}/notes.md`, "scratch\n");
        expect((yield* inspect(fixture, copy)).reason).toBe("has local files (notes.md)");
        yield* fixture.fs.remove(folder, { recursive: true });
        expect((yield* inspect(fixture, copy)).reason).toBeNull();
      }),
    ),
  );

  it.live("checks every repository of a task folder", () =>
    runCleanupTest(
      Effect.gen(function* () {
        const fixture = yield* cleanupFixture();
        const { command, repo, worktree } = fixture;
        const second = `${worktree}-second`;
        yield* command(repo, ["worktree", "add", "-b", "second", second]);
        fixture.setTaskFolders({
          find: () =>
            Effect.succeed({
              root: fixture.config.worktreesDir,
              projectId: ProjectId.make("project-1"),
              projectRoot: repo,
              anchor: repo,
              projectPath: worktree,
              projectIsWorktree: true,
              repositories: [{ repositoryPath: repo, worktreePath: second, name: "second" }],
            }),
          remove: () => Effect.succeed({ removed: [], kept: [] }),
        });
        expect((yield* inspect(fixture)).reason).toBeNull();
        yield* fixture.fs.writeFileString(`${second}/new.txt`, "work\n");
        expect((yield* inspect(fixture)).reason).toBe("has uncommitted changes (1 file)");
      }),
    ),
  );
});
