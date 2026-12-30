// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import {
  CheckpointScopeId,
  GitCommandError,
  OrchestrationV2AppThreadJson,
  OrchestrationV2ProviderSessionJson,
  StorageCleanupError,
  StorageCleanupReportEntry,
  ThreadId,
  trimAsciiWhitespace,
  WorktreeLastCleanup,
} from "@yunoo/contracts";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type {
  GitManagerServiceError,
  OrchestrationV2ThreadShell,
  ProjectId,
  ServerSettings,
  ServerSettingsError,
  WorktreeCleanupRules,
  StorageCleanupReport,
  TaskFolder,
  ThreadWorkingCopies,
  WorktreeKeptReason,
  WorktreeUsage,
} from "@yunoo/contracts";
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import { resolveWorktreeCleanup } from "@yunoo/shared/projectSettings";
import { applyServerSettingsPatch } from "@yunoo/shared/serverSettings";
import { resolveGitWorktreePath } from "@yunoo/shared/devHome";
import { makeDrainableWorker } from "@yunoo/shared/DrainableWorker";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Layer from "effect/Layer";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import type { PlatformError } from "effect/PlatformError";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { parse as parseYaml } from "yaml";

import * as ServerConfig from "./config.ts";
import * as GitManager from "./git/GitManager.ts";
import * as GitWorkflowService from "./git/GitWorkflowService.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import { scratchFolderRoot } from "./project/ManagedProjectFolders.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "./orchestration-v2/ProviderSessionManager.ts";
import { checkpointRefForScopeOrdinal } from "./orchestration-v2/CheckpointService.ts";
import { isBotsFolder, opensBotsFolder } from "./protect/botsCommand.ts";
import { providerThreadLogPath } from "./provider/EventNdjsonLogger.ts";
import * as PendingSettleScripts from "./orchestration-v2/PendingSettleScripts.ts";
import { threadHasQueuedTurnStart } from "./orchestration-v2/ThreadSettlementService.ts";
import { MAX_OVERDUE_ARM_MS } from "./orchestration-v2/UsageLimitRecoveryWorker.ts";
import * as WorktreeBranchSync from "./orchestration-v2/WorktreeBranchSync.ts";
import { forkParked } from "./serverActivation.ts";
import * as Settings from "./serverSettings.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import { isFilesystemRoot, managedWorktreesDirectories } from "./worktreesDirectory.ts";
import * as CheckpointCaptureIndex from "./vcs/checkpointCaptureIndex.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import { isNonRepositoryGitStderr } from "./vcs/GitVcsDriverCore.ts";
import { CHECKPOINT_REF_ROOT, CHECKPOINT_REFS_PREFIX } from "./vcs/VcsDriver.ts";
import { isLinkedWorktree, removeLinkedWorktree } from "./vcs/worktreeRemoval.ts";
import * as TaskFolders from "./workspace/TaskFolders.ts";
import { withWorkspaceLease } from "./workspace/workspaceLease.ts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import { isNetworkPath, isWslSharePath } from "@yunoo/shared/path";

const decodeCleanupThread = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2AppThreadJson),
);
const decodeCleanupSession = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ProviderSessionJson),
);
const RequestedCopies = Schema.fromJsonString(Schema.Array(ThreadId));
const decodeRequestedCopies = Schema.decodeUnknownEffect(RequestedCopies);
const encodeRequestedCopies = Schema.encodeEffect(RequestedCopies);
const decodeWorktreeLeftovers = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ adminDir: Schema.String, entry: StorageCleanupReportEntry })),
  ),
);
// Left in a worktree's Git admin folder right before cleanup starts deleting the checkout, so it
// leaves with the worktree and a worktree Git makes again at the same path never has it.
const REMOVAL_NOTE = "yunoo-removal.json";
const REMOVAL_STATUS_MAX_BYTES = 64 * 1024 * 1024;
const RemovalNote = Schema.fromJsonString(
  Schema.Struct({
    head: Schema.String,
    /** The checkout folder itself, not its path; null where the disk cannot tell folders apart. */
    folder: Schema.NullOr(Schema.String),
    startedAt: Schema.Number,
  }),
);
const decodeRemovalNote = Schema.decodeUnknownEffect(RemovalNote);
const encodeRemovalNote = Schema.encodeEffect(RemovalNote);
const PAUSED_OPERATION = "has a rebase, merge or bisect in progress";
const UNSENT_COMMITS = "has commits that are not merged or pushed";
const UNSENT_EARLIER_COMMITS = "has earlier commits on no branch that are not merged or pushed";
const RUNNING_THREAD = "thread is running or has pending work";
const OPEN_TERMINAL = "open terminal";
const SETTLE_SCRIPT_QUEUED = "settle script is queued";
const SETTLED_MOMENTS_AGO = "settled moments ago";
const OPEN_SESSION = "provider session is still open";
const ACTIVE_SINCE_CHECK = "thread activity or shared worktree changed since check";
/**
 * What Git writes in a log when it only moves to a commit made elsewhere. Anything else counts as a
 * commit of the checkout's own.
 */
const REFLOG_MOVE =
  /^(?:$|checkout: |reset: |clone: |fetch\b|branch: (?:Created from|Reset to) |Branch: renamed |(?:merge|pull)\b.*: Fast-forward$)/;
const REFLOG_LINE = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) [^\t]*(?:\t(.*))?$/;
// pnpm 11 writes this file as JSON, older versions as YAML.
const LastCleanupJson = Schema.fromJsonString(WorktreeLastCleanup);
const decodeLastCleanup = Schema.decodeUnknownEffect(LastCleanupJson);
const encodeLastCleanup = Schema.encodeEffect(LastCleanupJson);

const decodePnpmModulesManifest = Schema.decodeUnknownEffect(
  Schema.Struct({
    storeDir: Schema.String,
    virtualStoreDir: Schema.optional(Schema.String),
  }),
);

class PnpmModulesManifestParseError extends Schema.TaggedError<PnpmModulesManifestParseError>()(
  "PnpmModulesManifestParseError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not parse the pnpm modules manifest.";
  }
}

class WorktreeDirectoryReadError extends Schema.TaggedError<WorktreeDirectoryReadError>()(
  "WorktreeDirectoryReadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read a worktree directory.";
  }
}

const DAY_MS = 86_400_000;
const formatDays = (count: number | null) => (count === 1 ? "1 day" : `${count} days`);
// Give settle scripts time to open terminals that protect the worktree.
const SETTLE_SCRIPT_GRACE_MS = 60_000;
// Worktree creation can precede its thread row, including review-guide checkouts.
const ORPHAN_WORKTREE_GRACE_MS = 60 * 60 * 1_000;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const REPORT_ENTRY_LIMIT = 200;
const isGitCommandError = Schema.is(GitCommandError);
const errorCode = (error: PlatformError) =>
  error.cause instanceof Error && "code" in error.cause ? error.cause.code : undefined;

function cleanupFailureReason(error: { readonly message: string }) {
  return isGitCommandError(error)
    ? `${error.command}: ${error.detail.split(/\r?\n/)[0]}${error.reason ? ` (${error.reason})` : ""}`
    : (error.message.split(/\r?\n/)[0] ?? error.message);
}

const worktreeCleanupEnabled = (rules: WorktreeCleanupRules) =>
  rules.worktreeAfterDays !== null ||
  rules.worktreeSettledAfterDays !== null ||
  rules.worktreeOnMerge ||
  rules.worktreeOnDelete ||
  rules.worktreeUnchanged;

const removesFinishedMailTasks = (rules: WorktreeCleanupRules) =>
  rules.worktreeOnMerge || rules.worktreeSettledAfterDays !== null || rules.worktreeUnchanged;

/** Untracked files are never deleted, whatever an older "tracked-changes" setting asked for. */
function cleanupRules(settings: ServerSettings, projectId: ProjectId): WorktreeCleanupRules {
  const rules = resolveWorktreeCleanup(settings, projectId);
  return rules.worktreeKeepWhen === "tracked-changes"
    ? { ...rules, worktreeKeepWhen: "uncommitted-changes" }
    : rules;
}

/** Only what turning on cleanup of merged pull requests would add to what already runs. */
function mergeRuleTurnedOn(settings: ServerSettings, projectId: ProjectId): WorktreeCleanupRules {
  const next = cleanupRules(
    applyServerSettingsPatch(settings, { storageCleanup: { worktreeOnMerge: true } }),
    projectId,
  );
  return {
    worktreeKeepWhen: next.worktreeKeepWhen,
    worktreeOnMerge: next.worktreeOnMerge && !cleanupRules(settings, projectId).worktreeOnMerge,
    worktreeAfterDays: null,
    worktreeSettledAfterDays: null,
    worktreeOnDelete: false,
    worktreeUnchanged: false,
  };
}

const NESTED_REPOSITORY = "contains a nested Git repository";

const IN_USE_REASONS: ReadonlySet<string> = new Set([
  RUNNING_THREAD,
  OPEN_TERMINAL,
  SETTLE_SCRIPT_QUEUED,
  SETTLED_MOMENTS_AGO,
  OPEN_SESSION,
  ACTIVE_SINCE_CHECK,
]);

/** The report's reason as a code clients can translate. Anything else is a check that failed. */
function worktreeKeptReason(reason: string): WorktreeKeptReason {
  const own = reason.replace(/^submodule /, "");
  if (own === PAUSED_OPERATION) return "unfinished-operation";
  if (own === UNSENT_COMMITS || own === UNSENT_EARLIER_COMMITS || own.startsWith("has commits "))
    return "unsent-work";
  if (/^has (?:uncommitted changes|ignored files|local files)/.test(own)) return "unsaved-changes";
  if (IN_USE_REASONS.has(own) || own.startsWith("shared by ")) return "in-use";
  return "unchecked";
}

/** Known without asking the host, for a worktree whose agent or terminal is still there. */
const hasMergedPullRequest = (thread: Pick<OrchestrationV2ThreadShell, "pullRequests">) =>
  thread.pullRequests?.some(
    ({ source, snapshot }) => source !== "stack-dismissed" && snapshot?.state === "merged",
  ) === true;

function anyWorktreePolicy(
  settings: ServerSettings,
  predicate: (rules: WorktreeCleanupRules) => boolean,
): boolean {
  return (
    predicate(resolveWorktreeCleanup(settings, null)) ||
    Object.keys(settings.projectSettingsOverrides).some((projectId) =>
      predicate(resolveWorktreeCleanup(settings, projectId as ProjectId)),
    )
  );
}

/** Whether both ask the same of every cleanup. */
export const sameCleanupRules = (left: ServerSettings, right: ServerSettings): boolean =>
  Equal.equals(left.storageCleanup, right.storageCleanup) &&
  Equal.equals(left.worktreeCleanup, right.worktreeCleanup) &&
  sameProjectWorktreePolicies(left, right);

function sameProjectWorktreePolicies(left: ServerSettings, right: ServerSettings): boolean {
  return [
    ...new Set([
      ...Object.keys(left.projectSettingsOverrides),
      ...Object.keys(right.projectSettingsOverrides),
    ]),
  ].every((projectId) =>
    Equal.equals(
      left.projectSettingsOverrides[projectId as ProjectId]?.worktreeCleanup,
      right.projectSettingsOverrides[projectId as ProjectId]?.worktreeCleanup,
    ),
  );
}

type LimitRecoverySettings = Pick<
  ServerSettings,
  "autoResumeLimitedThreads" | "snoozeLimitedThreads"
>;

export function storageCleanupThreadIdle(
  thread: OrchestrationV2ThreadShell,
  now: number,
  settings: LimitRecoverySettings,
): boolean {
  return thread.worktreePath !== null && threadIdle(thread, now, settings);
}

export function threadIdle(
  thread: OrchestrationV2ThreadShell,
  now: number,
  settings: LimitRecoverySettings,
): boolean {
  return (
    thread.activeRunId === null &&
    // It has not started: its folder and its prompt still have their work ahead.
    thread.queue == null &&
    (thread.status === "idle" ||
      thread.status === "completed" ||
      thread.status === "interrupted" ||
      thread.status === "failed" ||
      thread.status === "cancelled" ||
      thread.status === "rolled_back") &&
    (thread.pendingBackgroundTasks?.length ?? 0) === 0 &&
    thread.pendingRuntimeRequest === null &&
    !threadHasQueuedTurnStart(thread, now) &&
    !heldForLimitRecovery(thread, now, settings)
  );
}

// A run held for its usage-limit reset has its work still ahead of it, and a
// fresh worktree would otherwise look unchanged and be removed before it runs.
function heldForLimitRecovery(
  thread: OrchestrationV2ThreadShell,
  now: number,
  settings: LimitRecoverySettings,
): boolean {
  if (
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.usageLimitResetAt ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled"
  )
    return false;
  const resetMs = Date.parse(thread.usageLimitResetAt);
  const recovery = thread.limitRecovery;
  if (recovery?.runId === thread.latestRunId && recovery.resetAt === thread.usageLimitResetAt)
    // An auto-resume holds until its continuation replaces the failed run.
    return recovery.autoResume || (recovery.snooze === true && resetMs > now);
  // The recovery worker arms this failure on a later tick; hold it until then.
  // Like the worker, skip a reset that had already passed when the run ended
  // or that is too overdue to arm.
  if (
    !Number.isFinite(resetMs) ||
    resetMs <= DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt) ||
    now - resetMs > MAX_OVERDUE_ARM_MS
  )
    return false;
  return settings.autoResumeLimitedThreads || (settings.snoozeLimitedThreads && resetMs > now);
}

/** PR metadata refreshes must not reset the inactivity clock. */
export function storageCleanupActivityAt(thread: OrchestrationV2ThreadShell): number {
  return Math.max(
    ...[
      thread.createdAt,
      thread.latestUserMessageAt,
      thread.latestRunRequestedAt,
      thread.latestRunStartedAt,
      thread.latestRunCompletedAt,
    ].flatMap((value) => (value == null ? [] : [DateTime.toEpochMillis(value)])),
  );
}

/** Only a complete subagent or side chat chain within this worktree shares ownership. */
function worktreeOwner<T extends Pick<OrchestrationV2ThreadShell, "id" | "lineage">>(
  threads: ReadonlyArray<T>,
) {
  if (threads.length === 1) return threads[0];
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const tops = threads.filter((thread) => !byId.has(thread.lineage.parentThreadId!));
  if (tops.length !== 1) return undefined;
  const owner = tops[0]!;
  for (const thread of threads) {
    let current = thread;
    const seen = new Set<string>();
    while (current.id !== owner.id) {
      if (
        seen.has(current.id) ||
        (current.lineage.relationshipToParent !== "subagent" &&
          current.lineage.sideChat !== true) ||
        current.lineage.rootThreadId !== owner.lineage.rootThreadId
      )
        return undefined;
      seen.add(current.id);
      const parent = byId.get(current.lineage.parentThreadId!);
      if (parent === undefined) return undefined;
      current = parent;
    }
  }
  return owner;
}

function worktreeSettlementChain(
  thread: OrchestrationV2ThreadShell,
  byId: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>,
  now: number,
  settings: LimitRecoverySettings,
) {
  const chain = [thread];
  let current = thread;
  while (current.settledAt === null) {
    if (
      current.lineage.relationshipToParent !== "subagent" ||
      current.settledOverride === "active" ||
      current.pinnedAt != null
    )
      return [];
    const parent = byId.get(current.lineage.parentThreadId!);
    if (
      parent === undefined ||
      chain.some((member) => member.id === parent.id) ||
      parent.projectId !== thread.projectId ||
      parent.lineage.rootThreadId !== thread.lineage.rootThreadId ||
      !threadIdle(parent, now, settings)
    )
      return [];
    chain.push(parent);
    current = parent;
  }
  return chain;
}

/** Squash/rebase merges require the merged PR to hold this head commit. */
export function storageCleanupPullRequestMerged(
  pullRequest: Pick<
    GitManager.GitBranchPullRequest,
    "state" | "headRef" | "baseRef" | "headSha"
  > | null,
  worktree: {
    readonly branch: string;
    readonly defaultBranch: string;
    readonly headSha: string;
    readonly integrated: boolean;
    /** The pull request's head descends from this commit: "Update branch" on the host adds one. */
    readonly contained?: boolean;
    /** yunoo checked this pull request out onto the branch, under a fork-safe name. */
    readonly checkedOut?: boolean;
  },
): boolean {
  return (
    pullRequest?.state === "merged" &&
    (worktree.integrated ||
      ((pullRequest.headRef === worktree.branch || worktree.checkedOut === true) &&
        pullRequest.baseRef === worktree.defaultBranch &&
        (pullRequest.headSha === worktree.headSha || worktree.contained === true)))
  );
}

export interface ThreadWorktree {
  /** Names the worktree whatever symlinked spelling its threads store. */
  readonly key: string;
  /** The task folder holding it, if any, else the worktree. */
  readonly folder: string;
  readonly activityAt: number;
  readonly running: boolean;
}

/** What turning on cleanup of merged pull requests would remove. Cut short, it goes on from there. */
export interface MergedCleanupPreview {
  /** By worktree key: whether cleanup would remove it, and its thread's activity at that time. */
  readonly checked: Map<string, { readonly removable: boolean; readonly activityAt: number }>;
  checking: string | null;
}

export interface MeasuredFolder {
  /** Allocated bytes that deleting this folder would free, or null when it can't be read. */
  readonly bytes: number | null;
  /** It may hold a repository of its own, which cleanup keeps. */
  readonly holdsRepository: boolean;
}

export interface WorktreeCleanupState extends Pick<WorktreeUsage, "cleaning" | "lastCleanup"> {
  readonly kept: ReadonlyArray<Omit<WorktreeUsage["kept"][number], "bytes"> & { key: string }>;
}

export interface ThreadWorkingCopy {
  readonly worktreePath: string;
  readonly branch: string | null;
  readonly projectId: ProjectId;
  readonly projectRoot: string;
}

interface SentCheckout {
  readonly worktreePath: string;
  readonly repositoryPath: string;
  /** The thread's branch, whose pull request may hold the commits. */
  readonly branch?: string | null;
}

export interface UnsentWork {
  /** Why work may exist only here, or could not be checked. Null once all of it is elsewhere. */
  readonly reason: string | null;
  /** Reads the disk again, and no host: what changed since `reason` was null. */
  readonly recheck: Effect.Effect<string | null>;
}

export class StorageCleanup extends Context.Service<
  StorageCleanup,
  {
    readonly runNow: Effect.Effect<StorageCleanupReport, ServerSettingsError>;
    readonly latestReport: Effect.Effect<StorageCleanupReport | null>;
    readonly reports: Stream.Stream<StorageCleanupReport | null>;
    readonly drain: Effect.Effect<void>;
    readonly worktreeStates: Stream.Stream<WorktreeCleanupState>;
    /** The managed worktrees of every thread, deleted ones included, that are still on disk. */
    readonly listWorktrees: Effect.Effect<ReadonlyArray<ThreadWorktree>, Cause.UnknownError>;
    readonly measureFolder: (folder: string) => Effect.Effect<MeasuredFolder>;
    /**
     * What becomes of the working copies of these threads, and of those deleted with them, once
     * they are deleted. It changes nothing.
     */
    readonly workingCopiesOf: (
      threadIds: ReadonlyArray<ThreadId>,
    ) => Effect.Effect<ThreadWorkingCopies, StorageCleanupError>;
    /**
     * Deletes the copies of threads already deleted, whatever the machine's rules say. They pass
     * every check a cleanup makes, or they stay.
     */
    readonly deleteWorkingCopiesOf: (
      threadIds: ReadonlyArray<ThreadId>,
    ) => Effect.Effect<void, StorageCleanupError>;
    /**
     * Checks the worktrees the preview has not checked yet, as cleanup would and without deleting
     * anything. It walks no folder: whether one holds a repository is for `measureFolder` to say.
     * False when it stopped before the last one, for a cleanup that deletes.
     */
    readonly previewMergedCleanup: (preview: MergedCleanupPreview) => Effect.Effect<boolean>;
    /**
     * Checks a thread's own copy of its project as cleanup would, whatever folder it is in, and
     * changes nothing. One inspector keeps what hosts said, so it serves one round of checks.
     */
    readonly unsentWorkInspector: Effect.Effect<
      (copy: ThreadWorkingCopy) => Effect.Effect<UnsentWork>
    >;
  }
>()("yunoo/storageCleanup") {}

/** The threads a scheduled task goes on in: each of its runs works on what the others left there. */
export const scheduledThreadIds = (sql: SqlClient.SqlClient) =>
  sql<{ readonly threadId: string }>`
    SELECT t.thread_id AS "threadId"
    FROM automation_tasks t JOIN automations a ON a.automation_id = t.automation_id
    WHERE a.enabled = 1 AND t.thread_id IS NOT NULL
    -- One no automation could take is still there alone.
    UNION SELECT thread_id FROM scheduled_tasks WHERE enabled = 1 AND thread_id IS NOT NULL
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) => rows.map(({ threadId }) => threadId)),
  );

/** The tasks a bot's message opened, such as a review or a trial. */
const botMailTaskIds = (sql: SqlClient.SqlClient) =>
  sql<{ readonly threadId: string }>`
    SELECT DISTINCT to_thread_id AS "threadId" FROM bot_messages
    WHERE type != 'reply' AND to_thread_id IS NOT NULL
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) => new Set(rows.map(({ threadId }) => threadId))),
  );

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const settingsService = yield* Settings.ServerSettingsService;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const sql = yield* SqlClient.SqlClient;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const gitManager = yield* GitManager.GitManager;
  const gitWorkflow = yield* GitWorkflowService.GitWorkflowService;
  const reconcileBranch = yield* WorktreeBranchSync.makeReconcile;
  const terminals = yield* TerminalManager.TerminalManager;
  const pendingSettleScripts = yield* PendingSettleScripts.PendingSettleScripts;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const taskFolders = yield* TaskFolders.TaskFolders;
  const orphanSizes = new Map<string, number | null>();

  const isWindows = yield* HostProcess.isWindows;
  const pathKey = (target: string) => {
    const resolved = path.resolve(target);
    return isWindows ? resolved.toLowerCase() : resolved;
  };
  const inside = (root: string, target: string) => {
    const relative = path.relative(pathKey(root), pathKey(target));
    return (
      relative !== "" &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    );
  };
  // pnpm imports packages by clone or reflink when its store shares a device
  // with the worktree. Those files have one link but share blocks with the
  // store, so removing them frees almost nothing. A store on another device
  // forces real copies, which still count.
  const sharedPnpmVirtualStore = Effect.fnUntraced(
    function* (root: string) {
      const nodeModules = path.join(root, "node_modules");
      const text = yield* fs.readFileString(path.join(nodeModules, ".modules.yaml"));
      const manifest = yield* decodePnpmModulesManifest(
        yield* Effect.try({
          try: () => parseYaml(text),
          catch: (cause) => new PnpmModulesManifestParseError({ cause }),
        }),
      );
      // An agent can write this manifest, and statting a network path makes
      // Windows sign in to its host with the user's NTLM credentials.
      if (isNetworkPath(manifest.storeDir) || isNetworkPath(manifest.virtualStoreDir ?? "")) {
        return null;
      }
      const virtualStore = path.resolve(nodeModules, manifest.virtualStoreDir ?? ".pnpm");
      const [store, virtual] = yield* Effect.all([
        fs.stat(manifest.storeDir),
        fs.stat(virtualStore),
      ]);
      return store.dev === virtual.dev ? virtualStore : null;
    },
    Effect.orElseSucceed(() => null),
  );

  const measureWorktree = Effect.fn("storageCleanup.measureWorktree")(
    function* (
      worktreePath: string,
      /** "note" says a repository is there and still counts everything. */
      inspectRepositories: boolean | "plain-folder" | "note" = false,
      /** Relative paths of checkouts inspected and measured on their own; the walk skips them. */
      nestedCheckouts: ReadonlySet<string> = new Set(),
    ) {
      const root = yield* fs.realPath(worktreePath);
      const skipped = yield* sharedPnpmVirtualStore(root);
      const incomplete = { bytes: null, reason: "worktree could not be fully inspected" };
      // A plain folder is not a checkout, so a repository at its root counts like one below it.
      const repositories = new Set(inspectRepositories === "plain-folder" ? [] : [pathKey(root)]);
      const ownCheckouts = new Set(
        Array.from(nestedCheckouts, (checkout) => pathKey(path.join(root, checkout))),
      );
      const moduleStores: string[] = [];
      const noting = inspectRepositories === "note";
      let holdsRepository = false;
      if (
        (noting || inspectRepositories === true) &&
        (yield* fs.exists(path.join(root, ".gitmodules")))
      ) {
        const listed = git.execute({
          operation: "StorageCleanup.nestedRepositories",
          cwd: root,
          args: [
            "submodule",
            "foreach",
            "--recursive",
            "--quiet",
            'printf "%s\\0" "$toplevel/$sm_path"',
          ],
          maxOutputBytes: 64 * 1024,
        });
        const submodules = yield* noting ? Effect.orElseSucceed(listed, () => null) : listed;
        const unknown =
          submodules === null || submodules.stdoutTruncated || submodules.stderrTruncated;
        if (unknown && !noting) return incomplete;
        holdsRepository = unknown;
        for (const submodule of submodules?.stdout.split("\0").filter(Boolean) ?? []) {
          repositories.add(pathKey(path.resolve(submodule)));
          repositories.add(pathKey(path.resolve(submodule, ".git")));
          moduleStores.push(pathKey(path.resolve(submodule, ".git", "modules")));
        }
      }
      // Git status omits ignored repositories, and worktree remove deletes them.
      // Registered submodules have their own recursive safety checks.
      const isNestedRepository = (target: string, names: ReadonlyArray<string>) => {
        const key = pathKey(target);
        if (
          repositories.has(key) ||
          moduleStores.some((store) => key === store || inside(store, key))
        )
          return false;
        const markers = new Set(names.map((name) => name.toLowerCase()));
        return (
          markers.has(".git") ||
          (markers.has("head") && markers.has("objects") && markers.has("refs"))
        );
      };
      // A gitfile whose target is missing holds no repository data. An unreadable one counts.
      // Parsed and joined as Git does: only trailing CR/LF is stripped, and `..` is left to the
      // kernel so a symlinked parent resolves the same way.
      const isDanglingGitfile = Effect.fn("storageCleanup.isDanglingGitfile")(
        function* (directory: string, name: string) {
          const gitPath = path.join(directory, name);
          if ((yield* fs.lstat(gitPath)).type !== "File") return false;
          const contents = (yield* fs.readFileString(gitPath)).replace(/[\r\n]+$/u, "");
          if (!contents.startsWith("gitdir: ") || contents.length === 8) return false;
          const gitDir = contents.slice(8);
          // Statting a network path makes Windows sign in to its host with the user's credentials.
          if (isNetworkPath(gitDir)) return false;
          return !(yield* fs.exists(path.isAbsolute(gitDir) ? gitDir : `${directory}/${gitDir}`));
        },
        Effect.orElseSucceed(() => false),
      );
      const pending = [root];
      let entries = 1;
      let bytes = 0;
      while (pending.length > 0) {
        const inspected = yield* Effect.forEach(
          pending.splice(-8),
          // Untraced: this runs once per entry, and a worktree can hold millions.
          Effect.fnUntraced(function* (target) {
            const empty = { target, bytes: 0, names: [], children: [] };
            const inStore = skipped !== null && (target === skipped || inside(skipped, target));
            if (inStore && (noting || !inspectRepositories)) return empty;
            const stat = yield* fs.lstat(target);
            if (stat.type === "SymbolicLink") return empty;
            if ((yield* fs.realPath(target)) !== target) return null;
            if (stat.type === "Directory") {
              if (!inStore) {
                const names = yield* fs.readDirectory(target);
                return { target, bytes: 0, names, children: names };
              }
              // The store is excluded from reclaimed bytes; only walk its directories.
              const dirents = yield* Effect.tryPromise({
                try: () => NodeFSP.readdir(target, { withFileTypes: true }),
                catch: (cause) => new WorktreeDirectoryReadError({ cause }),
              });
              return {
                target,
                bytes: 0,
                names: dirents.map((entry) => entry.name),
                children: dirents.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
              };
            }
            // Removing a shared hardlink leaves its blocks allocated.
            if (stat.type !== "File" || Option.getOrElse(stat.nlink, () => 1n) !== 1n) return empty;
            const bytes = Option.match(stat.blocks, {
              onNone: () => Number(stat.size),
              onSome: (blocks) => Number(blocks * 512n),
            });
            return { ...empty, bytes };
          }),
          { concurrency: "unbounded" },
        );
        for (const result of inspected) {
          if (result === null) return incomplete;
          if (
            inspectRepositories &&
            !holdsRepository &&
            isNestedRepository(result.target, result.names)
          ) {
            const names = yield* Effect.filter(result.names, (name) =>
              name.toLowerCase() === ".git"
                ? Effect.map(isDanglingGitfile(result.target, name), (dangling) => !dangling)
                : Effect.succeed(true),
            );
            if (isNestedRepository(result.target, names)) {
              if (!noting) return { bytes: null, reason: NESTED_REPOSITORY };
              holdsRepository = true;
            }
          }
          bytes += result.bytes;
          entries += result.names.length;
          if (entries > 2_000_000) return incomplete;
          for (const name of result.children) {
            const child = path.join(result.target, name);
            if (!inside(root, child)) return incomplete;
            if (ownCheckouts.size === 0 || !ownCheckouts.has(pathKey(child))) pending.push(child);
          }
        }
      }
      return { bytes, reason: holdsRepository ? NESTED_REPOSITORY : null };
    },
    // No time limit: the entry cap bounds the walk, and a removal that timed out would
    // repeat the whole walk on every sweep without ever deleting the worktree.
    Effect.orElseSucceed(() => ({ bytes: null, reason: "worktree could not be fully inspected" })),
  );
  // For walks under a workspace lease, which provider startup waits on, or repeated under one.
  const measureWorktreeBounded = (...args: Parameters<typeof measureWorktree>) =>
    measureWorktree(...args).pipe(
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () =>
          Effect.succeed({ bytes: null, reason: "worktree could not be fully inspected" }),
      }),
    );

  // Large snapshots take seconds; use the reader worker instead of blocking the event loop.
  const readThreads = Effect.fn("StorageCleanup.readThreads")(function* () {
    const snapshot = yield* projections.getShellSnapshot().pipe(NodeSqliteClient.readOnly);
    const projects = yield* projectStore.listShells();
    return { projects, threads: [...snapshot.threads, ...snapshot.archivedThreads] };
  });

  const containsProjectRoot = Effect.fn("StorageCleanup.containsProjectRoot")(function* (
    worktreePaths: ReadonlyArray<string>,
    projects: ReadonlyArray<{ readonly workspaceRoot: string }>,
  ) {
    const contains = (projectPath: string) =>
      worktreePaths.some(
        (worktreePath) =>
          pathKey(projectPath) === pathKey(worktreePath) || inside(worktreePath, projectPath),
      );
    for (const project of projects) {
      const projectPath = path.resolve(project.workspaceRoot);
      if (contains(projectPath)) return true;
      // Touching a WSL share from Windows goes through WSL, and opens its install prompt once WSL is removed.
      if (isWslSharePath(project.workspaceRoot)) continue;
      const realPath = yield* fs
        .realPath(projectPath)
        .pipe(Effect.orElseSucceed(() => projectPath));
      if (contains(realPath)) return true;
    }
    return false;
  });

  const reportOrphanWorktrees = Effect.fn("StorageCleanup.reportOrphanWorktrees")(function* (
    roots: ReadonlyArray<string>,
    projects: ReadonlyArray<{ readonly workspaceRoot: string }>,
    entries: StorageCleanupReportEntry[],
    scratchRoot: string | null,
    trigger: StorageCleanupReport["trigger"],
  ) {
    const rows = yield* sql<{ worktreePath: string }>`
      SELECT DISTINCT json_extract(payload_json, '$.worktreePath') AS "worktreePath"
      FROM orchestration_v2_projection_threads
      WHERE json_extract(payload_json, '$.worktreePath') IS NOT NULL
    `.pipe(NodeSqliteClient.readOnly);
    const referenced = new Set<string>();
    for (const row of rows) {
      const resolved = path.resolve(row.worktreePath);
      referenced.add(pathKey(resolved));
      if (isWslSharePath(row.worktreePath)) continue;
      referenced.add(
        pathKey(yield* fs.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved))),
      );
    }
    const referencedAncestors = new Set<string>();
    for (let ancestor of referenced) {
      while (roots.some((root) => inside(root, ancestor))) {
        ancestor = pathKey(path.dirname(ancestor));
        referencedAncestors.add(ancestor);
      }
    }
    const resolvedProjects = yield* Effect.forEach(
      yield* Effect.filter(
        projects.filter((project) => !isWslSharePath(project.workspaceRoot)),
        (project) =>
          fs.exists(path.resolve(project.workspaceRoot)).pipe(Effect.orElseSucceed(() => true)),
      ),
      (project) => {
        const resolved = path.resolve(project.workspaceRoot);
        return fs.realPath(resolved).pipe(
          Effect.orElseSucceed(() => resolved),
          Effect.map((realPath) => ({ resolved, realPath })),
        );
      },
    );
    const projectRoots = resolvedProjects.flatMap(({ resolved, realPath }) => [resolved, realPath]);
    const inProject = (target: string, managedRoot: string) =>
      projectRoots.some(
        (root) =>
          !inside(root, managedRoot) && (pathKey(root) === pathKey(target) || inside(root, target)),
      );
    // The scratch root is itself a project, so its folders skip the project check.
    const directories = Effect.fnUntraced(function* (parent: string, managedRoot: string | null) {
      const skipped = (target: string) => managedRoot !== null && inProject(target, managedRoot);
      if (skipped(parent)) return [];
      const result: string[] = [];
      for (const name of yield* fs.readDirectory(parent).pipe(Effect.orElseSucceed(() => []))) {
        const target = path.join(parent, name);
        if (!inside(parent, target) || skipped(target)) continue;
        const directory = yield* Effect.gen(function* () {
          if (pathKey(yield* fs.realPath(target)) !== pathKey(target)) return false;
          return (yield* fs.stat(target)).type === "Directory";
        }).pipe(Effect.orElseSucceed(() => false));
        if (directory) result.push(target);
      }
      return result;
    });
    const now = yield* Clock.currentTimeMillis;
    const reported = new Map<string, { path: string; reason: string }>();
    const report = Effect.fnUntraced(
      function* (worktreePath: string, scratch = false) {
        const key = pathKey(worktreePath);
        if (
          reported.has(key) ||
          referenced.has(key) ||
          referencedAncestors.has(key) ||
          projectRoots.some((root) => pathKey(root) === key || inside(worktreePath, root))
        )
          return;
        const modified = Option.getOrNull((yield* fs.stat(worktreePath)).mtime);
        if (modified !== null && modified.getTime() > now - ORPHAN_WORKTREE_GRACE_MS) return;
        const gitPath = path.join(worktreePath, ".git");
        const linked = (yield* fs.exists(gitPath)) && (yield* isLinkedWorktree(worktreePath));
        reported.set(key, {
          path: worktreePath,
          reason: linked
            ? "No thread uses this worktree"
            : scratch
              ? "No thread uses this folder"
              : "No thread uses this folder, and it isn't a git worktree",
        });
      },
      Effect.orElseSucceed(() => undefined),
    );
    // Git runs with safe.bareRepository=explicit, so a project without a `.git` entry at its
    // root or any ancestor cannot list worktrees and only records not_a_repository failures.
    const gitRepositoryRoot = Effect.fnUntraced(function* (root: string) {
      let current = path.resolve(root);
      while (true) {
        if (yield* fs.exists(path.join(current, ".git")).pipe(Effect.orElseSucceed(() => false))) {
          return current;
        }
        const parent = path.dirname(current);
        if (parent === current) return null;
        current = parent;
      }
    });
    // Linked worktrees can sit deeper inside a plain folder, like <repository>/replay/<n>. Ask
    // the projects' Git for them rather than walking folders that may hold large non-git trees.
    let registered: ReadonlyArray<string> | undefined;
    const nestedWorktrees = Effect.fnUntraced(function* (folder: string, managedRoot: string) {
      if (yield* fs.exists(path.join(folder, ".git"))) return [];
      if (registered === undefined) {
        const gitRoots = new Map<string, string>();
        for (const { realPath } of resolvedProjects) {
          const gitRoot = yield* gitRepositoryRoot(realPath);
          if (gitRoot === null) continue;
          const key = pathKey(gitRoot);
          if (!gitRoots.has(key)) gitRoots.set(key, realPath);
        }
        registered = (yield* Effect.forEach(gitRoots.values(), (root) =>
          git.listWorktreePaths(root).pipe(Effect.orElseSucceed((): string[] => [])),
        )).flat();
      }
      // Locked registrations outlive their directory, whose path may since hold something else.
      return yield* Effect.filter(
        registered.filter(
          (worktree) => inside(folder, worktree) && !inProject(worktree, managedRoot),
        ),
        (worktree) =>
          Effect.gen(function* () {
            if (pathKey(yield* fs.realPath(worktree)) !== pathKey(worktree)) return false;
            return yield* isLinkedWorktree(worktree);
          }).pipe(Effect.orElseSucceed(() => false)),
      );
    });
    for (const root of roots) {
      // Worktrees can be <root>/<repository>/<branch> or explicitly <root>/<name>.
      for (const projectDirectory of yield* directories(root, root)) {
        yield* Effect.gen(function* () {
          if (referenced.has(pathKey(projectDirectory))) return;
          const gitPath = path.join(projectDirectory, ".git");
          if (yield* fs.exists(gitPath)) {
            if (yield* isLinkedWorktree(projectDirectory)) yield* report(projectDirectory);
            return;
          }
          for (const worktreePath of yield* directories(projectDirectory, root)) {
            const nested = yield* nestedWorktrees(worktreePath, root);
            for (const target of nested.length > 0 ? nested : [worktreePath]) yield* report(target);
          }
        }).pipe(Effect.orElseSucceed(() => undefined));
      }
    }
    if (scratchRoot !== null)
      for (const folder of yield* directories(scratchRoot, null)) yield* report(folder, true);

    // Discovery runs git probes, so the measurement budget starts after it.
    const measurementDeadline = (yield* Clock.currentTimeMillis) + 30_000;
    // Give the first new folder a full walk so every sweep can make progress.
    let firstMeasurement = true;
    const refresh = trigger === "manual" ? [...orphanSizes] : [];
    for (const [key, { path }] of reported) {
      if (orphanSizes.has(key)) continue;
      const remaining = measurementDeadline - (yield* Clock.currentTimeMillis);
      if (!firstMeasurement && remaining <= 0) break;
      const measured = yield* firstMeasurement
        ? measureWorktreeBounded(path).pipe(Effect.asSome)
        : measureWorktree(path).pipe(Effect.timeoutOption(remaining));
      firstMeasurement = false;
      if (Option.isSome(measured)) orphanSizes.set(key, measured.value.bytes);
    }
    for (const [key, bytes] of refresh) {
      const orphan = reported.get(key);
      if (orphan === undefined || bytes === null) continue;
      const remaining = measurementDeadline - (yield* Clock.currentTimeMillis);
      if (remaining <= 0) break;
      const measured = yield* measureWorktree(orphan.path).pipe(Effect.timeoutOption(remaining));
      // A slow or failed refresh moves to the end too, so it cannot starve the next orphan.
      orphanSizes.delete(key);
      orphanSizes.set(key, Option.getOrUndefined(measured)?.bytes ?? bytes);
    }
    for (const [key, orphan] of reported) {
      entries.push({
        ...orphan,
        kind: "worktree",
        outcome: "kept",
        projectPath: null,
        threadId: null,
        threadTitle: null,
        bytes: orphanSizes.get(key) ?? null,
        files: null,
      });
    }
    for (const key of orphanSizes.keys()) {
      if (!reported.has(key)) orphanSizes.delete(key);
    }
  });

  // Use two small Git reads: statusDetailsLocal also diffs and counts for every worktree.
  // Task-folder checkouts pass undefined to accept any branch: no thread branch follows them,
  // and removal keeps branches. "detached" is a HEAD on no branch; whether its commit is held
  // elsewhere is for unsentWorkReason to say.
  const branchChanged = Effect.fn("StorageCleanup.branchChanged")(function* (
    cwd: string,
    branch: string | null | undefined,
  ) {
    const failure = (detail: string) =>
      new GitCommandError({
        operation: "StorageCleanup.branchChanged",
        command: "git",
        cwd,
        detail,
      });
    // Return null for missing/non-repository cwd; force untranslated git diagnostics for matching.
    const read = Effect.fnUntraced(function* (args: string[], allowedExitCode?: number) {
      const result = yield* git
        .execute({
          operation: "StorageCleanup.branchChanged",
          cwd,
          args,
          env: { LC_ALL: "C" },
          allowNonZeroExit: true,
        })
        .pipe(
          Effect.catch((error) =>
            Effect.flatMap(fs.exists(cwd), (exists) =>
              exists ? Effect.fail(error) : Effect.succeed(null),
            ),
          ),
        );
      if (result === null) return null;
      if (result.exitCode === 0 || result.exitCode === allowedExitCode) return result;
      if (isNonRepositoryGitStderr(result.stderr)) return null;
      return yield* failure(
        result.stderr.trim().split(/\r?\n/)[0]?.slice(0, 1000) || "command failed",
      );
    });
    const index = yield* read(["rev-parse", "--git-path", "index"]);
    if (index === null) return true;
    if (yield* fs.exists(`${path.resolve(cwd, index.stdout.trim())}.lock`))
      return yield* failure(
        "Git index is locked. Status will resume when the index lock is removed.",
      );
    // Detached HEAD exits 1; full refs avoid shortening when a tag shares the branch name.
    const head = yield* read(["symbolic-ref", "--quiet", "HEAD"], 1);
    if (head === null) return true;
    if (head.exitCode !== 0) return "detached";
    const ref = trimAsciiWhitespace(head.stdout);
    const name = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
    return branch !== undefined && name !== branch;
  });

  // Nothing watches an idle worktree, so its threads still record the branch it left.
  // Record the checked-out one so the next sweep can apply the rules to it.
  const followBranch = Effect.fn("StorageCleanup.followBranch")(
    function* (worktreePath: string) {
      const cwd = yield* fs.realPath(worktreePath);
      yield* reconcileBranch({ cwd, refName: yield* gitWorkflow.currentBranch(cwd) });
    },
    (effect, worktreePath) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Failed to reconcile worktree branch", { cwd: worktreePath, cause }),
        ),
      ),
  );

  // Git status and non-forced worktree removal both skip assume-unchanged and skip-worktree files.
  const hiddenTrackedChange = Effect.fn("StorageCleanup.hiddenTrackedChange")(function* (
    cwd: string,
  ) {
    const inspect = (args: string[], stdin?: string) =>
      git.execute({
        operation: "StorageCleanup.hiddenTrackedChanges",
        cwd,
        args,
        ...(stdin === undefined ? {} : { stdin }),
        maxOutputBytes: 1024 * 1024,
      });
    const sparse = yield* inspect([
      "config",
      "--type=bool",
      "--default=false",
      "core.sparseCheckout",
    ]);
    // Sparse checkouts flag every file outside the cone; Git 2.37+ unflags those it finds on disk.
    const hiddenTag = sparse.stdout.trim() === "true" ? /^[a-z]$/ : /^(?:S|[a-z])$/;
    const flagged: Array<{ readonly mode: string; readonly id: string; readonly file: string }> =
      [];
    let overflow = false;
    yield* git.execute({
      operation: "StorageCleanup.hiddenTrackedChanges",
      cwd,
      args: ["-c", "core.quotePath=false", "ls-files", "-s", "-v"],
      maxOutputBytes: 64 * 1024,
      appendTruncationMarker: true,
      keepLineCallbacksAfterTruncation: true,
      progress: {
        onStdoutLine: (line) =>
          Effect.sync(() => {
            const match = /^(\S) (\d+) ([0-9a-f]+) \d\t(.*)$/s.exec(line);
            if (match === null || !hiddenTag.test(match[1]!) || match[2] === "160000") return;
            if (flagged.length < 10_000)
              flagged.push({ mode: match[2]!, id: match[3]!, file: match[4]! });
            else overflow = true;
          }),
      },
    });
    if (overflow) return "hidden tracked files exceed the inspection limit";
    const reason = (file: string) => `has uncommitted changes hidden from git status (${file})`;
    // Quoted names (control characters, quotes, backslashes) and names that are not valid UTF-8
    // decode to text that is not the path on disk.
    const unreadable = flagged.find(({ file }) => file.startsWith('"') || file.includes("\uFFFD"));
    if (unreadable !== undefined) return reason(unreadable.file);
    const onDisk = yield* Effect.forEach(
      flagged,
      (entry) => {
        const file = path.join(cwd, entry.file);
        return fs.readLink(file).pipe(
          Effect.map((target) => ({ ...entry, type: "SymbolicLink", target })),
          Effect.catchIf(
            (error) => errorCode(error) === "EINVAL",
            () => fs.stat(file).pipe(Effect.map((info) => ({ ...entry, type: info.type }))),
          ),
          Effect.catchIf(
            (error) => errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR",
            () => Effect.succeed(null),
          ),
        );
      },
      { concurrency: 16 },
    );
    const files: Array<{ readonly id: string; readonly file: string }> = [];
    // Without core.symlinks a tracked link is a regular file holding its target, compared unfiltered.
    const linkFiles: typeof files = [];
    for (const entry of onDisk) {
      if (entry === null) continue;
      if (entry.type === "File") (entry.mode === "120000" ? linkFiles : files).push(entry);
      else if (!("target" in entry) || entry.mode !== "120000") return reason(entry.file);
      // Hashing a link's path would hash the file it points to.
      else if (
        (yield* inspect(["hash-object", "--stdin"], entry.target)).stdout.trim() !== entry.id
      )
        return reason(entry.file);
    }
    const hashPaths = (entries: ReadonlyArray<{ readonly file: string }>, flags: string[]) =>
      entries.length === 0
        ? Effect.succeed([])
        : inspect(
            ["hash-object", ...flags, "--stdin-paths"],
            entries.map(({ file }) => `${file}\n`).join(""),
          ).pipe(Effect.map((result) => result.stdout.split("\n")));
    const worktreeIds = yield* hashPaths(files, []);
    const linkIds = yield* hashPaths(linkFiles, ["--no-filters"]);
    const changed =
      files.find(({ id }, i) => worktreeIds[i] !== id) ??
      linkFiles.find(({ id }, i) => linkIds[i] !== id);
    return changed === undefined ? null : reason(changed.file);
  });

  // A worktree can outlive its project moving to another clone. Git removes a
  // worktree through the repository that registered it, not through the
  // project's current checkout, so resolve the owning repository first.
  const worktreeRepository = Effect.fn("StorageCleanup.worktreeRepository")(function* (
    worktreePath: string,
  ) {
    const commonDir = yield* git.execute({
      operation: "StorageCleanup.worktreeRepository",
      cwd: worktreePath,
      args: ["rev-parse", "--git-common-dir"],
    });
    const resolved = path.resolve(worktreePath, commonDir.stdout.trim());
    // A bots' worktree names its repository as the bots wrote it: only one of theirs counts.
    const outside = yield* Effect.gen(function* () {
      return (
        (yield* opensBotsFolder({ command: "git", args: [], cwd: worktreePath })) &&
        !(yield* isBotsFolder(resolved))
      );
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    if (outside) {
      return yield* new GitCommandError({
        operation: "StorageCleanup.worktreeRepository",
        command: "git",
        cwd: worktreePath,
        detail: "A protected bots' worktree names a repository outside their folders.",
      });
    }
    return path.basename(resolved) === ".git" ? path.dirname(resolved) : resolved;
  });

  // Removal would lose a paused operation's progress and any autostash. Status can be clean then.
  const pausedOperation = Effect.fn("StorageCleanup.pausedOperation")(function* (cwd: string) {
    const states = yield* git.execute({
      operation: "StorageCleanup.pausedOperation",
      cwd,
      args: [
        "rev-parse",
        ...[
          "rebase-merge",
          "rebase-apply",
          "MERGE_HEAD",
          "MERGE_AUTOSTASH",
          "CHERRY_PICK_HEAD",
          "REVERT_HEAD",
          "BISECT_LOG",
        ].flatMap((state) => ["--git-path", state]),
      ],
    });
    for (const state of states.stdout.trim().split(/\r?\n/)) {
      if (yield* fs.exists(path.resolve(cwd, state))) return true;
    }
    return false;
  });

  const localChangesReason = Effect.fn("StorageCleanup.localChangesReason")(function* (
    cwd: string,
    rules: WorktreeCleanupRules,
    /** Paths of checkouts inspected on their own; a gitlink there may differ only on disk. */
    nestedCheckouts: ReadonlySet<string> = new Set(),
  ) {
    if (yield* pausedOperation(cwd)) return PAUSED_OPERATION;
    const status = yield* git.execute({
      operation: "StorageCleanup.localChanges",
      cwd,
      args: ["status", "--porcelain=v1", "-z", "--ignore-submodules=none", "--untracked-files=all"],
      maxOutputBytes: 64 * 1024,
      appendTruncationMarker: true,
    });
    if (status.stdoutTruncated) return "local changes exceed the inspection limit";
    const records = status.stdout.split("\0").filter(Boolean);
    let count = 0;
    for (let i = 0; i < records.length; i++) {
      const record = records[i]!;
      if (record[0] === " " && nestedCheckouts.has(record.slice(3))) continue;
      count++;
      if (/^[RC]|^.[RC]/.test(record)) i++;
    }
    if (count > 0) return `has uncommitted changes (${count} ${count === 1 ? "file" : "files"})`;
    const hidden = yield* hiddenTrackedChange(cwd);
    if (hidden !== null) return hidden;
    if (rules.worktreeKeepWhen !== "any-local-files") return null;
    const ignored = yield* git.execute({
      operation: "StorageCleanup.ignoredFiles",
      cwd,
      args: ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"],
      maxOutputBytes: 64 * 1024,
      appendTruncationMarker: true,
    });
    if (ignored.stdoutTruncated) return "ignored files exceed the inspection limit";
    const file = ignored.stdout
      .split("\0")
      .find((entry) => entry !== "" && !/(^|\/)node_modules\/$/.test(entry));
    return file === undefined ? null : `has ignored files (${file})`;
  });

  // Git removes a worktree whose nested checkout's gitlink is gone only with force. Force only
  // then: status cannot see files inside any other gitlink directory.
  const nestedGitlinksOnly = Effect.fn("StorageCleanup.nestedGitlinksOnly")(function* (
    cwd: string,
    nestedCheckouts: ReadonlySet<string>,
  ) {
    if (nestedCheckouts.size === 0) return false;
    const index = yield* git.execute({
      operation: "StorageCleanup.nestedGitlinks",
      cwd,
      args: ["ls-files", "--stage", "-z"],
      maxOutputBytes: 16 * 1024 * 1024,
    });
    if (index.stdoutTruncated) return false;
    let nested = false;
    for (const entry of index.stdout.split("\0")) {
      if (!entry.startsWith("160000 ")) continue;
      const file = entry.slice(entry.indexOf("\t") + 1);
      if (nestedCheckouts.has(file)) nested = true;
      else if (yield* fs.exists(path.join(cwd, file))) return false;
    }
    return nested;
  });

  const submoduleRemoval = Effect.fn("StorageCleanup.submoduleRemoval")(
    function* (cwd: string, rules: WorktreeCleanupRules) {
      const inspect = (args: string[], maxOutputBytes = 64 * 1024) =>
        git.execute({
          operation: "StorageCleanup.submodules",
          cwd,
          args,
          maxOutputBytes,
        });
      const admin = yield* inspect(["rev-parse", "--absolute-git-dir"]);
      if (admin.stdoutTruncated || admin.stderrTruncated)
        return { force: false, reason: "submodule inspection exceeded the limit" };
      const modules = path.join(admin.stdout.replace(/\n$/, ""), "modules");
      const stored = yield* fs.exists(modules);
      if (!stored && !(yield* fs.exists(path.join(cwd, ".gitmodules"))))
        return { force: false, reason: null };
      const populated = yield* inspect([
        "submodule",
        "foreach",
        "--recursive",
        "--quiet",
        'printf "%s\\0" "$toplevel/$sm_path"',
      ]);
      if (populated.stdoutTruncated || populated.stderrTruncated)
        return { force: false, reason: "submodule inspection exceeded the limit" };
      const paths = populated.stdout.split("\0").filter(Boolean);
      const pending = [modules];
      for (const submodule of paths) {
        const directory = yield* inspect(["-C", submodule, "rev-parse", "--absolute-git-dir"]);
        if (directory.stdoutTruncated || directory.stderrTruncated)
          return { force: false, reason: "submodule inspection exceeded the limit" };
        pending.push(directory.stdout.replace(/\n$/, ""));
      }
      const visited = new Set<string>();
      while (pending.length > 0) {
        const directory = pending.pop()!;
        if (!(yield* fs.exists(directory))) continue;
        const canonical = yield* fs.realPath(directory);
        if (visited.has(canonical)) continue;
        visited.add(canonical);
        if (visited.size > 10_000)
          return { force: false, reason: "submodule inspection exceeded the limit" };
        if ((yield* fs.stat(directory)).type !== "Directory")
          return { force: false, reason: "submodule repository could not be inspected" };
        if (yield* fs.exists(path.join(directory, "HEAD"))) {
          const unpushed = yield* inspect([
            "--git-dir",
            directory,
            "--work-tree",
            cwd,
            "rev-list",
            "--max-count=1",
            "HEAD",
            // Checkpoint refs hold workspace snapshots, not commits a user could lose.
            `--exclude=${CHECKPOINT_REF_ROOT}/*`,
            "--all",
            "--reflog",
            "--not",
            "--remotes",
          ]);
          if (unpushed.stdoutTruncated || unpushed.stderrTruncated)
            return { force: false, reason: "submodule inspection exceeded the limit" };
          if (unpushed.stdout.trim() !== "")
            return { force: false, reason: "submodule has commits not on a remote-tracking ref" };
          pending.push(path.join(directory, "modules"));
        } else {
          for (const name of yield* fs.readDirectory(directory))
            pending.push(path.join(directory, name));
        }
      }
      // Check files after walking stored history to shorten the gap before forced removal.
      for (const submodule of paths) {
        const changes = yield* localChangesReason(submodule, rules);
        if (changes !== null) return { force: false, reason: `submodule ${changes}` };
      }
      const force = stored || paths.length > 0;
      if (force) {
        const root = yield* fs.realPath(cwd);
        // Git status and foreach omit files inside deinitialized gitlink directories.
        const populatedPaths = new Set(paths.map(pathKey));
        const unchecked: string[] = [];
        for (const repository of [root, ...paths]) {
          const index = yield* inspect(
            ["-C", repository, "ls-files", "--stage", "-z"],
            16 * 1024 * 1024,
          );
          if (index.stdoutTruncated || index.stderrTruncated)
            return { force: false, reason: "submodule inspection exceeded the limit" };
          for (const entry of index.stdout.split("\0")) {
            if (!entry.startsWith("160000 ")) continue;
            const submodule = path.resolve(repository, entry.slice(entry.indexOf("\t") + 1));
            if (!inside(root, submodule))
              return { force: false, reason: "submodules could not be inspected" };
            if (!populatedPaths.has(pathKey(submodule)) && (yield* fs.exists(submodule)))
              unchecked.push(submodule);
          }
        }
        let inspected = unchecked.length;
        while (unchecked.length > 0) {
          if (inspected > 10_000)
            return { force: false, reason: "submodule inspection exceeded the limit" };
          const target = unchecked.pop()!;
          if (
            (yield* fs.realPath(target)) !== path.resolve(target) ||
            (yield* fs.stat(target)).type !== "Directory"
          )
            return { force: false, reason: "submodule has local files" };
          if (path.basename(target) === "node_modules") continue;
          const names = yield* fs.readDirectory(target);
          inspected += names.length;
          for (const name of names) unchecked.push(path.join(target, name));
        }
      }
      return { force, reason: null };
    },
    Effect.orElseSucceed(() => ({ force: false, reason: "submodules could not be inspected" })),
  );

  const cleanupGit = Effect.fn("StorageCleanup.cleanupGit")(function* (
    cwd: string,
    args: string[],
    command: string,
  ) {
    const result = yield* git.execute({
      operation: "StorageCleanup.cleanupGit",
      cwd,
      args,
      allowNonZeroExit: true,
      timeoutMs: 300_000,
    });
    if (result.exitCode !== 0)
      return yield* new GitCommandError({
        operation: "StorageCleanup.cleanupGit",
        command,
        cwd,
        detail: result.stderr.trim().split(/\r?\n/)[0]?.slice(0, 1000) || "command failed",
      });
  });

  // Git deletes a checkout before its metadata under `<repository>/.git/worktrees`. When the
  // metadata then cannot be deleted, no checkout is left for a sweep to find and Git may no longer
  // list the worktree, so the leftover is written down here and retried until it is gone.
  const leftoversPath = path.join(config.stateDir, "storage-cleanup-leftovers.json");
  // Only a missing file is empty: an unreadable one may hold records a write would replace.
  const readLeftovers = fs.readFileString(leftoversPath).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("[]")),
    Effect.flatMap(decodeWorktreeLeftovers),
  );
  const writeLeftovers = (
    leftovers: ReadonlyArray<{
      readonly adminDir: string;
      readonly entry: StorageCleanupReportEntry;
    }>,
  ) =>
    leftovers.length === 0
      ? fs.remove(leftoversPath, { force: true })
      : writeFileStringAtomically({
          filePath: leftoversPath,
          contents: `${JSON.stringify(leftovers, null, 2)}\n`,
        });
  const worktreeAdminDir = Effect.fn("StorageCleanup.worktreeAdminDir")(function* (
    worktreePath: string,
  ) {
    const gitDir = yield* git.execute({
      operation: "StorageCleanup.worktreeAdminDir",
      cwd: worktreePath,
      args: ["rev-parse", "--absolute-git-dir"],
    });
    return gitDir.stdout.trim();
  });
  const noteLeftover = Effect.fn("StorageCleanup.noteLeftover")(
    function* (adminDir: string, entry: StorageCleanupReportEntry) {
      if (entry.path === null || path.basename(path.dirname(adminDir)) !== "worktrees") return;
      // A removal Git refused keeps its checkout, and the next sweep looks at it again.
      if (yield* fs.exists(entry.path).pipe(Effect.orElseSucceed(() => true))) return;
      if (!(yield* fs.exists(adminDir).pipe(Effect.orElseSucceed(() => true)))) return;
      const others = (yield* readLeftovers).filter((leftover) => leftover.adminDir !== adminDir);
      yield* writeLeftovers([...others, { adminDir, entry }]);
    },
    Effect.catch((error) =>
      Effect.logWarning("storage cleanup could not record leftover git metadata", { error }),
    ),
  );
  const removeLeftover = Effect.fn("StorageCleanup.removeLeftover")(function* (adminDir: string) {
    // Pruning by hand frees the name, and a worktree recreated since may have taken it.
    const gitFile = yield* fs.readFileString(path.join(adminDir, "gitdir")).pipe(
      Effect.map((gitdir) => path.resolve(adminDir, gitdir.trim())),
      Effect.option,
    );
    if (Option.isSome(gitFile) && (yield* fs.exists(gitFile.value))) {
      const current = yield* worktreeAdminDir(path.dirname(gitFile.value));
      if ((yield* fs.realPath(current)) === (yield* fs.realPath(adminDir))) return false;
    }
    yield* fs.remove(adminDir, { recursive: true });
    return true;
  });
  const retryLeftovers = Effect.fn("StorageCleanup.retryLeftovers")(function* (
    entries: StorageCleanupReportEntry[],
  ) {
    const leftovers = yield* readLeftovers;
    const remaining: Array<(typeof leftovers)[number]> = [];
    for (const leftover of leftovers) {
      const { adminDir, entry } = leftover;
      if (!(yield* fs.exists(adminDir).pipe(Effect.orElseSucceed(() => true)))) continue;
      const failure = yield* removeLeftover(adminDir).pipe(
        Effect.map((removed) => {
          if (removed)
            entries.push({
              ...entry,
              outcome: "removed",
              reason: "Deleted git metadata an earlier cleanup left behind",
            });
          return null;
        }),
        Effect.catch((error) => Effect.succeed(error)),
      );
      if (failure === null) continue;
      remaining.push(leftover);
      entries.push({
        ...entry,
        outcome: "failed",
        reason: `Git metadata at ${adminDir} could not be deleted: ${cleanupFailureReason(failure)}`,
      });
      yield* Effect.logWarning("storage cleanup failed for leftover git metadata", {
        threadId: entry.threadId,
        error: failure,
      });
    }
    if (remaining.length !== leftovers.length)
      yield* writeLeftovers(remaining).pipe(
        Effect.catch((error) =>
          Effect.logWarning("storage cleanup could not update leftover git metadata", { error }),
        ),
      );
  });

  /** A checkout's own HEAD log, which goes with it. Null when it cannot be read or has a hole. */
  const headLog = Effect.fn("StorageCleanup.headLog")(function* (cwd: string, head: string) {
    const log = yield* fs.readFileString(path.join(yield* worktreeAdminDir(cwd), "logs", "HEAD"));
    const moves: Array<{ readonly from: string; readonly message: string }> = [];
    let current: string | null = null;
    for (const line of log.split("\n").filter((line) => line !== "")) {
      const [, from, to, message = ""] = REFLOG_LINE.exec(line) ?? [];
      if (from === undefined || to === undefined) return null;
      if (current !== null && from !== current) return null;
      moves.push({ from, message });
      current = to;
    }
    return current === head ? moves : null;
  });
  /** Every commit this checkout was ever on, whatever moved it off. Null when its log cannot say. */
  const earlierCommits = Effect.fn("StorageCleanup.earlierCommits")(function* (
    cwd: string,
    head: string,
  ) {
    const moves = yield* headLog(cwd, head);
    if (moves === null) return null;
    const commits = new Set(
      moves
        // Git wrote these with the commit that replaces the one it was on.
        .filter(({ message }) => !/^(commit \(amend\)|rebase \((fixup|squash)\)): /.test(message))
        .map(({ from }) => from),
    );
    return [...commits].filter((commit) => !/^0+$/.test(commit));
  });
  /**
   * Whether this checkout and its thread's branch only ever moved to commits made elsewhere, as a
   * review or a trial does. False when a log is missing, cut short or says anything else.
   */
  const madeNoCommit = Effect.fn("StorageCleanup.madeNoCommit")(
    function* (cwd: string, head: string, branch: string) {
      const moves = yield* headLog(cwd, head);
      if (!moves?.[0] || !/^0+$/.test(moves[0].from)) return false;
      if (!moves.every(({ message }) => REFLOG_MOVE.test(message))) return false;
      // A checkout made again starts a new log of its own; its branch's log says what came before.
      const branchLog = yield* git.execute({
        operation: "StorageCleanup.branchLog",
        cwd,
        args: ["log", "-g", "--format=%gs", `refs/heads/${branch}`, "--"],
        maxOutputBytes: 1024 * 1024,
        appendTruncationMarker: true,
      });
      const messages = branchLog.stdout.replace(/\n$/, "").split("\n");
      return (
        !branchLog.stdoutTruncated &&
        messages.at(-1)?.startsWith("branch: Created from ") === true &&
        messages.every((message) => REFLOG_MOVE.test(message))
      );
    },
    Effect.orElseSucceed(() => false),
  );
  /** The newest of the commits that nothing but this checkout holds, or null once there is none. */
  const unheldCommit = Effect.fn("StorageCleanup.unheldCommit")(function* (
    cwd: string,
    commits: ReadonlyArray<string>,
    held: ReadonlyArray<string>,
  ) {
    if (commits.length === 0) return null;
    // A branch's own log outlives the checkout, and proves the commit was made or put on it.
    const branchLogs = yield* git.execute({
      operation: "StorageCleanup.branchLogs",
      cwd,
      args: ["rev-list", "-g", "--branches"],
      maxOutputBytes: 16 * 1024 * 1024,
    });
    const newest = yield* git.execute({
      operation: "StorageCleanup.unheldCommit",
      cwd,
      args: [
        "rev-list",
        "--topo-order",
        "--max-count=1",
        "--stdin",
        "--not",
        "HEAD",
        "--branches",
        "--tags",
        "--remotes",
      ],
      stdin: [
        ...commits,
        ...[...held, ...branchLogs.stdout.split("\n").filter(Boolean)].map(
          (commit) => `^${commit}`,
        ),
        "",
      ].join("\n"),
    });
    return newest.stdout.trim() || null;
  });

  // A folder made again at the same path can reuse the inode, so its birth time counts too.
  const folderIdentity = (folder: string) =>
    fs
      .stat(folder)
      .pipe(
        Effect.map((info) =>
          Option.isSome(info.ino) && Option.isSome(info.birthtime)
            ? `${info.dev}:${info.ino.value}:${info.birthtime.value.getTime()}`
            : null,
        ),
      );
  const deletedFiles = Effect.fn("StorageCleanup.deletedFiles")(function* (
    cwd: string,
    /** Checkouts of a task folder, removed on their own before the one that records them. */
    nestedCheckouts: ReadonlySet<string>,
  ) {
    const status = yield* git.execute({
      operation: "StorageCleanup.deletedFiles",
      cwd,
      args: ["status", "--porcelain=v1", "-z", "--ignore-submodules=none", "--untracked-files=all"],
      maxOutputBytes: REMOVAL_STATUS_MAX_BYTES,
      appendTruncationMarker: true,
    });
    const records = status.stdout
      .split("\0")
      .filter((record) => record !== "" && !nestedCheckouts.has(record.slice(3)));
    return {
      files: records.flatMap((record) => (record.startsWith(" D ") ? [record.slice(3)] : [])),
      only: !status.stdoutTruncated && records.every((record) => record.startsWith(" D ")),
    };
  });
  /** The last look before deleting: on disk before the first file goes, or nothing is deleted. */
  const noteRemoval = Effect.fn("StorageCleanup.noteRemoval")(function* (
    cwd: string,
    adminDir: string,
    head: string,
  ) {
    const contents = yield* encodeRemovalNote({
      head,
      folder: yield* folderIdentity(cwd),
      startedAt: yield* Clock.currentTimeMillis,
    });
    yield* writeFileStringAtomically({
      filePath: path.join(adminDir, REMOVAL_NOTE),
      contents: `${contents}\n`,
    });
  });
  // A removal refused before it deleted anything leaves no note, or files the user deletes later
  // would pass for the cleanup's own.
  const dropUnusedRemovalNote = Effect.fn("StorageCleanup.dropUnusedRemovalNote")(
    function* (cwd: string, adminDir: string, nestedCheckouts: ReadonlySet<string> = new Set()) {
      const note = path.join(adminDir, REMOVAL_NOTE);
      if (!(yield* fs.exists(note)) || !(yield* fs.exists(cwd))) return;
      if ((yield* deletedFiles(cwd, nestedCheckouts)).files.length === 0) yield* fs.remove(note);
    },
    Effect.catch((error) =>
      Effect.logWarning("storage cleanup could not clear a removal note", { error }),
    ),
  );
  /**
   * An earlier removal stopped partway leaves deletions that read as uncommitted changes. Puts
   * those files back, so the checkout goes through every check again as a whole one. Nothing is
   * deleted or overwritten here, and any doubt leaves the checkout as it is, to be kept.
   */
  const restorePartialRemoval = Effect.fn("StorageCleanup.restorePartialRemoval")(function* (
    cwd: string,
    activityAt: number,
    nestedCheckouts: ReadonlySet<string> = new Set(),
  ) {
    const notePath = path.join(yield* worktreeAdminDir(cwd), REMOVAL_NOTE);
    if (!(yield* fs.exists(notePath))) return;
    const note = yield* fs
      .readFileString(notePath)
      .pipe(Effect.flatMap(decodeRemovalNote), Effect.option);
    const deleted = yield* deletedFiles(cwd, nestedCheckouts);
    if (
      Option.isSome(note) &&
      deleted.files.length > 0 &&
      deleted.only &&
      note.value.folder !== null &&
      note.value.folder === (yield* folderIdentity(cwd)) &&
      note.value.head === (yield* git.resolveCommit({ cwd, revision: "HEAD" })).commitSha &&
      // Work since then may have deleted files too.
      activityAt < note.value.startedAt
    ) {
      yield* git.execute({
        operation: "StorageCleanup.restorePartialRemoval",
        cwd,
        args: ["checkout-index", "-q", "-u", "-z", "--stdin"],
        stdin: deleted.files.map((file) => `${file}\0`).join(""),
        timeoutMs: 300_000,
      });
      yield* Effect.logInfo("storage cleanup restored a partly removed worktree", { cwd });
    }
    yield* fs.remove(notePath);
  });

  const managedRoots = Effect.fn("StorageCleanup.managedRoots")(function* (
    serverSettings: ServerSettings,
  ) {
    const roots: Array<string> = [];
    // A git worktree's dev home is seeded from real data, so its threads and any
    // copied settings can point at the developer's real worktrees.
    const worktree = yield* resolveGitWorktreePath(config.baseDir);
    const isWorktreeDevHome =
      worktree !== undefined && path.join(worktree, ".yunoo") === path.resolve(config.baseDir);
    for (const directory of isWorktreeDevHome
      ? [config.worktreesDir]
      : managedWorktreesDirectories(
          serverSettings,
          config.worktreesDir,
          path,
          yield* HostProcess.HomeDirectory,
        )) {
      const root = yield* fs.exists(directory).pipe(
        Effect.flatMap((exists) => (exists ? fs.realPath(directory) : Effect.succeed(null))),
        Effect.orElseSucceed(() => null),
      );
      if (root !== null && !isFilesystemRoot(root, path)) roots.push(root);
    }
    return roots;
  });
  const realScratchRoot = fs
    .realPath(scratchFolderRoot(config.baseDir, path))
    .pipe(Effect.orElseSucceed(() => null));
  const readDeletedThreads = Effect.fn("StorageCleanup.readDeletedThreads")(function* () {
    const rows = yield* sql<{ payload_json: string; workspaceRoot: string }>`
          SELECT t.payload_json, p.workspace_root AS "workspaceRoot"
          FROM orchestration_v2_projection_threads t
          JOIN projection_projects p ON p.project_id = t.project_id
          WHERE t.deleted_at IS NOT NULL
        `.pipe(NodeSqliteClient.readOnly);
    return yield* Effect.forEach(rows, (row) =>
      decodeCleanupThread(row.payload_json).pipe(
        Effect.map((thread) => ({ ...thread, workspaceRoot: row.workspaceRoot })),
      ),
    );
  });

  const scratchFilesReason = Effect.fn("StorageCleanup.scratchFilesReason")(function* (
    folder: string,
  ) {
    const realParent = yield* fs.realPath(path.dirname(folder));
    if ((yield* fs.realPath(folder)) !== path.join(realParent, path.basename(folder)))
      return "folder is a symbolic link";
    // Every file here is untracked.
    const file = (yield* fs.readDirectory(folder)).find((name) => name !== "node_modules");
    if (file !== undefined) return `has local files (${file})`;
    return null;
  });

  /** What hosts and remotes said. A cleanup asks again each time; a preview only once a day. */
  const newHostAnswers = () => ({
    // Failures are cached too, so one broken repository costs one fetch per sweep.
    refreshedDefaultRefs: new Map<string, Map<string, Exit.Exit<void, GitCommandError>>>(),
    defaultBranches: new Map<string, string | null>(),
    // A failure is kept for the sweep too, or every worktree would wait for the same silent host.
    pullRequestHeads: new Map<
      string,
      Exit.Exit<ReadonlyMap<string, ReadonlyArray<number>>, GitManagerServiceError>
    >(),
    // Pull requests found not merged. One merged since is seen by the next sweep.
    notMerged: new Set<string>(),
    // Commits a merged pull request was found to hold: it cannot stop holding them.
    mergedCommits: new Set<string>(),
    /** By repository, branch and commit. */
    branchPullRequests: new Map<string, GitManager.GitBranchPullRequest | null>(),
  });
  const branchTip = Effect.fnUntraced(function* (cwd: string, branch: string | null) {
    if (branch === null) return null;
    const { stdout } = yield* git.execute({
      operation: "StorageCleanup.branchTip",
      cwd,
      args: ["for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`],
    });
    return trimAsciiWhitespace(stdout) || null;
  });
  /** Whether work left this machine, for one round of host and remote answers. */
  const sentWorkChecks = (
    answers: ReturnType<typeof newHostAnswers>,
    /** Also ask again a host whose last failure is recent, for work the user started. */
    retryFailure: boolean,
  ) => {
    const {
      refreshedDefaultRefs,
      defaultBranches,
      pullRequestHeads,
      notMerged,
      mergedCommits,
      branchPullRequests,
    } = answers;
    /** What a repository's work lands on: its remote's default branch, freshly fetched, or
     * without a remote the branch its own checkout is on. */
    const landingBranch = Effect.fn("StorageCleanup.landingBranch")(function* (
      repositoryCwd: string,
    ) {
      const remotes = yield* git.execute({
        operation: "StorageCleanup.listRemotes",
        cwd: repositoryCwd,
        args: ["remote"],
      });
      if (remotes.stdout.trim() === "") {
        const checkedOut = yield* git.execute({
          operation: "StorageCleanup.resolveProjectBranch",
          cwd: repositoryCwd,
          args: ["symbolic-ref", "--quiet", "HEAD"],
          allowNonZeroExit: true,
        });
        return checkedOut.exitCode === 0
          ? { remote: null, branch: null, ref: trimAsciiWhitespace(checkedOut.stdout) }
          : { remote: null, branch: null, ref: null };
      }
      const remote = yield* git.resolvePrimaryRemoteName(repositoryCwd);
      const defaultBranchKey = `${repositoryCwd}\0${remote}`;
      let branch = defaultBranches.get(defaultBranchKey);
      if (branch === undefined) {
        branch = yield* git.resolveDefaultBranchName(repositoryCwd, remote);
        // Without a local HEAD ref, only the remote can identify its default;
        // a conventional name may be a feature branch.
        if (branch === null) {
          branch = yield* git
            .execute({
              operation: "StorageCleanup.resolveDefaultBranch",
              cwd: repositoryCwd,
              args: ["ls-remote", "--symref", "--", remote, "HEAD"],
              timeoutMs: 20_000,
            })
            .pipe(
              Effect.map(
                (result) => /^ref: refs\/heads\/(.+)\tHEAD\r?$/m.exec(result.stdout)?.[1] ?? null,
              ),
              Effect.orElseSucceed(() => null),
            );
        }
        defaultBranches.set(defaultBranchKey, branch);
      }
      if (branch === null) return { remote, branch: null, ref: null };
      const ref = `refs/remotes/${remote}/${branch}`;
      const refreshed =
        refreshedDefaultRefs.get(repositoryCwd) ??
        new Map<string, Exit.Exit<void, GitCommandError>>();
      let refresh = refreshed.get(ref);
      if (refresh === undefined) {
        refresh = yield* Effect.exit(
          git.fetchRemoteTrackingBranch({
            cwd: repositoryCwd,
            remoteName: remote,
            remoteBranch: branch,
          }),
        );
        refreshed.set(ref, refresh);
        refreshedDefaultRefs.set(repositoryCwd, refreshed);
      }
      yield* refresh;
      return { remote, branch, ref };
    });
    const landedOn = Effect.fn("StorageCleanup.landedOn")(function* (
      cwd: string,
      commit: string,
      ref: string,
    ) {
      const base = (yield* git.resolveCommit({ cwd, revision: ref })).commitSha;
      const ancestor = yield* git.execute({
        operation: "StorageCleanup.integratedBranch",
        cwd,
        args: ["merge-base", "--is-ancestor", commit, base],
        allowNonZeroExit: true,
      });
      if (ancestor.exitCode === 0) return true;
      // A rebase or cherry-pick land rewrites SHAs; patch-equivalent commits still count.
      // Merge commits have no patch id, so `--cherry-pick` never drops them.
      const missing = yield* git.execute({
        operation: "StorageCleanup.integratedPatches",
        cwd,
        args: ["rev-list", "--cherry-pick", "--right-only", `${base}...${commit}`],
        allowNonZeroExit: true,
      });
      return missing.exitCode === 0 && trimAsciiWhitespace(missing.stdout) === "";
    });
    const branchPullRequest = Effect.fnUntraced(function* (
      checkout: { readonly worktreePath: string; readonly repositoryPath: string },
      branch: string,
      commit: string,
    ) {
      const key = [checkout.repositoryPath, branch, commit].join("\0");
      const known = branchPullRequests.get(key);
      if (known !== undefined) return known;
      const pullRequest = yield* gitManager.branchPullRequest(
        { cwd: checkout.worktreePath, branch },
        { refresh: true, retryFailure, includeHeadRepository: true },
      );
      branchPullRequests.set(key, pullRequest);
      return pullRequest;
    });
    /**
     * Whether a pull request's head is this commit or descends from it. The host adds commits this
     * repository never fetched ("Update branch"), so a missing head is asked for. One that cannot
     * be read proves nothing.
     */
    const pullRequestHolds = Effect.fn("StorageCleanup.pullRequestHolds")(function* (
      cwd: string,
      commit: string,
      pullRequest: GitManager.GitBranchPullRequest,
    ) {
      const { headSha } = pullRequest;
      if (typeof headSha !== "string" || !/^[0-9a-f]{40,64}$/i.test(headSha)) return false;
      if (headSha === commit) return true;
      const known = yield* git.execute({
        operation: "StorageCleanup.pullRequestHeadKnown",
        cwd,
        args: ["cat-file", "-e", `${headSha}^{commit}`],
        allowNonZeroExit: true,
      });
      if (known.exitCode !== 0) {
        const fetched = yield* gitManager
          .fetchPullRequestHead({ cwd, number: pullRequest.number, headSha })
          .pipe(
            Effect.catch((error) =>
              Effect.logInfo("storage cleanup could not fetch a pull request's head", {
                cwd,
                error,
              }).pipe(Effect.as(false)),
            ),
          );
        if (!fetched) return false;
      }
      const held = yield* git.execute({
        operation: "StorageCleanup.pullRequestHolds",
        cwd,
        args: ["merge-base", "--is-ancestor", commit, headSha],
        allowNonZeroExit: true,
      });
      return held.exitCode === 0;
    });
    /** Whether the pull request of a checkout's own branch merged with this commit in it. */
    const branchMerged = Effect.fn("StorageCleanup.branchMerged")(function* (
      checkout: { readonly worktreePath: string; readonly repositoryPath: string },
      branch: string,
      commit: string,
      defaultBranch: string,
      integrated: boolean,
    ) {
      const cwd = checkout.worktreePath;
      const pullRequest = yield* branchPullRequest(checkout, branch, commit);
      if (pullRequest?.state !== "merged") return { merged: false, holds: false };
      const checkedOut =
        pullRequest.headRef !== branch &&
        (yield* gitManager.checkedOutPullRequest({ cwd, branch, url: pullRequest.url }));
      const holdsWhen = (contained: boolean) =>
        storageCleanupPullRequestMerged(pullRequest, {
          branch,
          defaultBranch,
          headSha: commit,
          integrated,
          contained,
          checkedOut,
        });
      const holds =
        holdsWhen(false) ||
        (holdsWhen(true) && (yield* pullRequestHolds(cwd, commit, pullRequest)));
      if (holds) mergedCommits.add(commit);
      return { merged: true, holds };
    });
    /**
     * Whether a pull request merged into the default branch holds this commit: its head on the
     * host is the commit or descends from it. Names and titles prove nothing.
     */
    const mergedPullRequestHolds = Effect.fn("StorageCleanup.mergedPullRequestHolds")(function* (
      cwd: string,
      repositoryCwd: string,
      commit: string,
      landing: { readonly branch: string; readonly ref: string },
    ) {
      if (mergedCommits.has(commit)) return true;
      let listed = pullRequestHeads.get(repositoryCwd);
      if (listed === undefined) {
        listed = yield* Effect.exit(gitManager.pullRequestHeads({ cwd }));
        pullRequestHeads.set(repositoryCwd, listed);
      }
      const heads = yield* listed;
      const candidates = heads.has(commit) ? [commit] : [];
      const landed = yield* git.execute({
        operation: "StorageCleanup.commitLanded",
        cwd,
        args: ["merge-base", "--is-ancestor", commit, landing.ref],
        allowNonZeroExit: true,
      });
      // Every later pull request holds a commit of the default branch, which says nothing.
      if (heads.size > 0 && landed.exitCode === 1) {
        // Heads this repository never fetched are missing here, so they prove nothing.
        const descendants = yield* git.execute({
          operation: "StorageCleanup.pullRequestsHolding",
          cwd,
          args: ["rev-list", "--ignore-missing", "--ancestry-path", "--stdin"],
          stdin: `^${commit}\n${[...heads.keys()].join("\n")}\n`,
          maxOutputBytes: 16 * 1024 * 1024,
        });
        for (const line of descendants.stdout.split("\n"))
          if (heads.has(line)) candidates.push(line);
      }
      for (const head of candidates) {
        for (const number of heads.get(head) ?? []) {
          const key = `${repositoryCwd}\0${number}`;
          if (notMerged.has(key)) continue;
          const pullRequest = yield* gitManager.numberedPullRequest({ cwd, number });
          if (
            storageCleanupPullRequestMerged(pullRequest, {
              branch: pullRequest.headRef,
              defaultBranch: landing.branch,
              headSha: head,
              integrated: false,
            })
          ) {
            mergedCommits.add(commit);
            return true;
          }
          notMerged.add(key);
        }
      }
      return false;
    });
    /** Whether a commit is on a remote, landed, or in a merged pull request. */
    const commitSent = Effect.fn("StorageCleanup.commitSent")(function* (
      checkout: SentCheckout,
      commit: string,
    ) {
      const cwd = checkout.worktreePath;
      const pushed = yield* git.execute({
        operation: "StorageCleanup.checkoutPushed",
        cwd,
        args: [
          "for-each-ref",
          "--count=1",
          "--format=%(refname)",
          "--contains",
          commit,
          "refs/remotes",
        ],
      });
      if (pushed.stdout.trim() !== "" || mergedCommits.has(commit)) return true;
      const landing = yield* landingBranch(checkout.repositoryPath);
      if (landing.ref !== null) {
        if (yield* landedOn(cwd, commit, landing.ref)) return true;
        if (
          landing.branch !== null &&
          (yield* mergedPullRequestHolds(cwd, checkout.repositoryPath, commit, landing))
        )
          return true;
        // That goes by the heads this repository has. A host that publishes some can be asked for
        // the one of the branch's own pull request.
        const heads = pullRequestHeads.get(checkout.repositoryPath);
        if (
          landing.branch !== null &&
          checkout.branch != null &&
          heads !== undefined &&
          Exit.isSuccess(heads) &&
          heads.value.size > 0
        )
          return (yield* branchMerged(checkout, checkout.branch, commit, landing.branch, false))
            .holds;
      }
      return false;
    });
    /**
     * The one guard on commits, whatever rule wants the checkout gone: why the commit it is on, or
     * one it was on before, may exist only on this machine. Null once all are safe elsewhere.
     * Git or the host not answering is a reason too. Given the branches of its deleted threads, it
     * looks at those as well: the agent may have moved on and left commits there.
     */
    const unsentWorkReason = Effect.fn("StorageCleanup.unsentWorkReason")(
      function* (
        checkout: SentCheckout,
        commit: string,
        branches: ReadonlyArray<string | null> = [],
      ) {
        if (!(yield* commitSent(checkout, commit))) return UNSENT_COMMITS;
        const cwd = checkout.worktreePath;
        // A paused rebase is on commits of its own, so this is the reason that helps.
        if (yield* pausedOperation(cwd)) return PAUSED_OPERATION;
        for (const branch of branches) {
          const tip = yield* branchTip(cwd, branch);
          if (tip !== null && tip !== commit && !(yield* commitSent({ ...checkout, branch }, tip)))
            return UNSENT_COMMITS;
        }
        const earlier = yield* earlierCommits(cwd, commit);
        if (earlier === null) return "could not read which commits it was on before";
        // A commit that was sent takes its ancestors with it.
        const sent: string[] = [];
        while (true) {
          const unheld = yield* unheldCommit(cwd, earlier, sent);
          if (unheld === null) return null;
          if (!(yield* commitSent(checkout, unheld))) return UNSENT_EARLIER_COMMITS;
          sent.push(unheld);
        }
      },
      Effect.catch((error) =>
        Effect.succeed(
          `could not check that its commits are pushed: ${cleanupFailureReason(error)}`,
        ),
      ),
    );
    return {
      landingBranch,
      landedOn,
      branchPullRequest,
      pullRequestHolds,
      branchMerged,
      mergedPullRequestHolds,
      commitSent,
      unsentWorkReason,
    };
  };
  const nestedCheckoutsOf = (taskFolder: TaskFolder, holder: string): ReadonlySet<string> =>
    new Set(
      taskFolder.repositories
        .filter((nested) => inside(holder, nested.worktreePath))
        .map((nested) => path.relative(holder, nested.worktreePath).split(path.sep).join("/")),
    );
  const isMissing = (target: string) =>
    fs.exists(target).pipe(
      Effect.map((exists) => !exists),
      // A stored path under a regular file cannot exist, but access() fails with ENOTDIR.
      Effect.catchIf(
        (error) =>
          error.cause instanceof Error && "code" in error.cause && error.cause.code === "ENOTDIR",
        () => Effect.succeed(true),
      ),
    );
  const unsentWorkInspector: StorageCleanup["Service"]["unsentWorkInspector"] = Effect.sync(() => {
    const { commitSent, unsentWorkReason } = sentWorkChecks(newHostAnswers(), false);
    const keep = (reason: string): UnsentWork => ({ reason, recheck: Effect.succeed(reason) });
    const orReason = Effect.catch((error: Parameters<typeof cleanupFailureReason>[0]) =>
      Effect.succeed(`could not be checked: ${cleanupFailureReason(error)}`),
    );
    const stillMissing = (target: string) =>
      isMissing(target).pipe(
        Effect.map((missing) => (missing ? null : "worktree came back since check")),
        orReason,
      );
    /** The folder is gone; its branch may still hold the work. */
    const inspectMissing = Effect.fnUntraced(function* (
      checkout: { readonly worktreePath: string; readonly repositoryPath: string },
      branch: string | null,
    ) {
      const cwd = checkout.repositoryPath;
      const { stdout } = yield* git.execute({
        operation: "StorageCleanup.registeredWorktrees",
        cwd,
        args: ["worktree", "list", "--porcelain", "-z"],
        maxOutputBytes: 16 * 1024 * 1024,
      });
      const parent = path.dirname(checkout.worktreePath);
      const realParent = yield* fs.realPath(parent).pipe(Effect.orElseSucceed(() => parent));
      const spellings = [
        checkout.worktreePath,
        path.join(realParent, path.basename(checkout.worktreePath)),
      ].map(pathKey);
      // Not removed by Git: a disk that is not mounted looks the same.
      if (
        stdout
          .split("\0")
          .some(
            (line) =>
              line.startsWith("worktree ") &&
              spellings.includes(pathKey(line.slice("worktree ".length))),
          )
      )
        return keep("worktree is missing");
      const tip = yield* branchTip(cwd, branch);
      if (
        tip !== null &&
        !(yield* commitSent({ worktreePath: cwd, repositoryPath: cwd, branch }, tip))
      )
        return keep(UNSENT_COMMITS);
      return {
        reason: null,
        recheck: branchTip(cwd, branch).pipe(
          Effect.flatMap((latest) =>
            latest === tip
              ? stillMissing(checkout.worktreePath)
              : Effect.succeed("commit changed since check"),
          ),
          orReason,
        ),
      };
    });
    const inspectCheckout = Effect.fnUntraced(function* (
      checkout: { readonly worktreePath: string; readonly repositoryPath: string },
      branch: string | null,
      rules: WorktreeCleanupRules,
      nestedCheckouts: ReadonlySet<string>,
    ) {
      const cwd = checkout.worktreePath;
      if (yield* isMissing(cwd)) return yield* inspectMissing(checkout, branch);
      const realParent = yield* fs.realPath(path.dirname(cwd));
      if ((yield* fs.realPath(cwd)) !== path.join(realParent, path.basename(cwd)))
        return keep("worktree is a symbolic link");
      const headCommit = git
        .resolveCommit({ cwd, revision: "HEAD" })
        .pipe(Effect.map(({ commitSha }) => commitSha));
      const head = yield* headCommit;
      const tip = yield* branchTip(cwd, branch);
      const unsent = yield* unsentWorkReason({ ...checkout, branch }, head, [branch]);
      if (unsent !== null) return keep(unsent);
      const submodules = yield* submoduleRemoval(cwd, rules);
      if (submodules.reason !== null) return keep(submodules.reason);
      const recheck = Effect.gen(function* () {
        const changes = yield* localChangesReason(cwd, rules, nestedCheckouts);
        if (changes !== null) return changes;
        return (yield* headCommit) === head && (yield* branchTip(cwd, branch)) === tip
          ? null
          : "commit changed since check";
      }).pipe(orReason);
      return { reason: yield* recheck, recheck };
    });
    return Effect.fn("StorageCleanup.unsentWork")(
      function* ({ worktreePath: stored, branch, projectId, projectRoot }: ThreadWorkingCopy) {
        // Reading it may start a stopped distribution.
        if (isWslSharePath(stored)) return keep("worktree is in WSL");
        const worktreePath = path.resolve(stored);
        const scratchRoot = yield* realScratchRoot;
        const realParent = yield* fs
          .realPath(path.dirname(worktreePath))
          .pipe(Effect.orElseSucceed(() => null));
        if (
          branch === null &&
          scratchRoot !== null &&
          realParent !== null &&
          pathKey(realParent) === pathKey(scratchRoot)
        ) {
          const recheck = isMissing(worktreePath).pipe(
            Effect.flatMap((missing) =>
              missing ? Effect.succeed(null) : scratchFilesReason(worktreePath),
            ),
            orReason,
          );
          return { reason: yield* recheck, recheck };
        }
        const rules = cleanupRules(yield* settingsService.getSettings, projectId);
        const taskFolder = yield* taskFolders.find(worktreePath);
        const checkouts =
          taskFolder === null
            ? [{ worktreePath, repositoryPath: path.resolve(projectRoot) }]
            : [
                ...(taskFolder.projectIsWorktree
                  ? [
                      {
                        worktreePath: taskFolder.projectPath,
                        repositoryPath: taskFolder.projectRoot,
                      },
                    ]
                  : []),
                ...taskFolder.repositories,
              ];
        const inspected: Array<UnsentWork> = [];
        for (const checkout of checkouts) {
          const work = yield* inspectCheckout(
            checkout,
            branch,
            rules,
            taskFolder === null ? new Set() : nestedCheckoutsOf(taskFolder, checkout.worktreePath),
          );
          if (work.reason !== null) return work;
          inspected.push(work);
        }
        return {
          reason: null,
          recheck: Effect.gen(function* () {
            for (const work of inspected) {
              const reason = yield* work.recheck;
              if (reason !== null) return reason;
            }
            return null;
          }),
        };
      },
      Effect.catch((error) =>
        Effect.succeed(keep(`could not be checked: ${cleanupFailureReason(error)}`)),
      ),
    );
  });
  const unmanagedReason = Effect.fn("StorageCleanup.unmanagedReason")(function* (
    roots: ReadonlyArray<string>,
    worktreePath: string,
  ) {
    // Allow symlinked parents, never a symlinked worktree directory.
    const realPath = yield* fs.realPath(worktreePath);
    const realParent = yield* fs.realPath(path.dirname(worktreePath));
    if (realPath !== path.join(realParent, path.basename(worktreePath)))
      return "worktree is a symbolic link";
    if (!roots.some((root) => inside(root, realPath))) return "outside the managed worktree folder";
    const linked = yield* isLinkedWorktree(worktreePath).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
    );
    if (!linked) return "not a linked worktree";
    return null;
  });
  // Deleted threads whose copy the user asked to delete too, on a machine that keeps them. On disk,
  // so a restart before the cleanup finishes does not forget the request.
  const requestsPath = path.join(config.stateDir, "storage-cleanup-requests.json");
  const requestedCopies = new Set(
    yield* fs.readFileString(requestsPath).pipe(
      Effect.flatMap(decodeRequestedCopies),
      Effect.orElseSucceed((): ReadonlyArray<ThreadId> => []),
    ),
  );
  const saveRequestedCopies = Effect.suspend(() =>
    requestedCopies.size === 0
      ? fs.remove(requestsPath, { force: true })
      : Effect.flatMap(encodeRequestedCopies([...requestedCopies]), (json) =>
          writeFileStringAtomically({ filePath: requestsPath, contents: `${json}\n` }),
        ),
  ).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.provideService(Path.Path, path));
  /** A request turns on, for its thread alone, the rule that deletes copies with their threads. */
  const withRequest = (rules: WorktreeCleanupRules, threadId: ThreadId): WorktreeCleanupRules =>
    requestedCopies.has(threadId) ? { ...rules, worktreeOnDelete: true } : rules;
  const cleanWorktrees = Effect.fn("StorageCleanup.cleanWorktrees")(function* (
    serverSettings: ServerSettings,
    now: number,
    entries: StorageCleanupReportEntry[],
    trigger: StorageCleanupReport["trigger"],
    /** Finished worktrees this cleanup leaves. */
    finishedKept: Array<WorktreeCleanupState["kept"][number]>,
    /** Given, nothing is deleted or written: it collects what the merge rule would remove. */
    preview?: MergedCleanupPreview,
    answers: ReturnType<typeof newHostAnswers> = newHostAnswers(),
  ) {
    if (
      preview === undefined &&
      requestedCopies.size === 0 &&
      !anyWorktreePolicy(serverSettings, worktreeCleanupEnabled)
    )
      return { waiting: false, kept: [] };
    const requested = [...requestedCopies];
    const waitingRequests = new Set<ThreadId>();
    const { mergedCommits } = answers;
    const {
      landingBranch,
      landedOn,
      branchPullRequest,
      pullRequestHolds,
      branchMerged,
      mergedPullRequestHolds,
      commitSent,
      unsentWorkReason,
    } = sentWorkChecks(answers, trigger === "manual");
    let waiting = false;
    const kept: string[] = [];
    const roots = yield* managedRoots(serverSettings);
    const scratchRoot = yield* realScratchRoot;
    // Nothing can bring a scratch folder's files back, so these hold whatever the retention says.
    const scratchKeepReason = Effect.fn("StorageCleanup.scratchKeepReason")(function* (
      folder: string,
      threadIds: ReadonlyArray<string>,
    ) {
      const files = yield* scratchFilesReason(folder);
      if (files !== null) return files;
      // Each run of a scheduled task works on what its earlier runs left in the folder.
      const scheduled = yield* scheduledThreadIds(sql);
      if (scheduled.some((threadId) => threadIds.includes(threadId)))
        return "thread has a scheduled task";
      return null;
    });
    const worktreePathReason = (worktreePath: string) => unmanagedReason(roots, worktreePath);
    // The checks a single worktree passes before removal, for one checkout of a task folder.
    const inspectCheckout = Effect.fn("StorageCleanup.inspectCheckout")(
      function* (
        checkoutPath: string,
        phase: "teardown" | "remove" | "preview",
        rules: WorktreeCleanupRules,
        settingsChanged: Effect.Effect<boolean, ServerSettingsError>,
        repositoryPath: string,
        /** The commit the merge or unchanged rule passed, for the checkout it looked at. */
        ruleHead: string | null,
        activityAt: number,
        nestedCheckouts: ReadonlySet<string> = new Set(),
        deletedBranches: ReadonlyArray<string | null> = [],
      ) {
        const stay = (keep: string) => ({ keep, force: false, bytes: null });
        const pathReason = yield* worktreePathReason(checkoutPath);
        if (pathReason !== null) return stay(pathReason);
        if ((yield* branchChanged(checkoutPath, undefined)) === true)
          return stay("repository or branch changed");
        const headCommit = git
          .resolveCommit({ cwd: checkoutPath, revision: "HEAD" })
          .pipe(Effect.map(({ commitSha }) => commitSha));
        const head = yield* headCommit;
        if (ruleHead !== null && head !== ruleHead) return stay("commit changed since check");
        const unsent = yield* unsentWorkReason(
          { worktreePath: checkoutPath, repositoryPath },
          head,
          deletedBranches,
        );
        if (unsent !== null) return stay(unsent);
        if (phase !== "preview")
          yield* restorePartialRemoval(checkoutPath, activityAt, nestedCheckouts);
        const changes = yield* localChangesReason(checkoutPath, rules, nestedCheckouts);
        if (changes !== null) return stay(changes);
        // Nothing gets deleted, so nothing is read twice, and measuring has walked the folder.
        if (phase === "preview") {
          const { reason, force } = yield* submoduleRemoval(checkoutPath, rules);
          return { keep: reason, force, bytes: null };
        }
        const { bytes, reason: measureReason } = yield* measureWorktreeBounded(
          checkoutPath,
          true,
          phase === "teardown" ? nestedCheckouts : undefined,
        );
        if (measureReason !== null) return { keep: measureReason, force: false, bytes };
        // Measuring takes time, and what follows deletes ignored files under these rules.
        if (yield* settingsChanged)
          return { keep: "settings changed since check", force: false, bytes };
        // Before anything is deleted: a submodule may be the reason this checkout stays whole.
        const submodules = yield* submoduleRemoval(checkoutPath, rules);
        if (submodules.reason !== null)
          return { keep: submodules.reason, force: submodules.force, bytes };
        const force =
          submodules.force || (yield* nestedGitlinksOnly(checkoutPath, nestedCheckouts));
        // Measuring takes time, so what the checks above read is read again.
        const lateChanges = yield* localChangesReason(checkoutPath, rules, nestedCheckouts);
        if (lateChanges !== null) return { keep: lateChanges, force, bytes };
        if ((yield* headCommit) !== head) return stay("commit changed since check");
        if (phase === "remove")
          yield* noteRemoval(checkoutPath, yield* worktreeAdminDir(checkoutPath), head);
        return { keep: null, force, bytes };
      },
      Effect.catch((error) =>
        Effect.succeed({ keep: cleanupFailureReason(error), force: false, bytes: null }),
      ),
    );
    // Threads may store one checkout through different symlinked spellings; compare real paths.
    // Keys are only compared, never opened, so they take pathKey's Windows case folding.
    const canonicalPaths = new Map<string, string>();
    const canonical = Effect.fnUntraced(function* (target: string) {
      if (isWslSharePath(target)) return pathKey(target);
      const resolved = path.resolve(target);
      const cached = canonicalPaths.get(resolved);
      if (cached !== undefined) return cached;
      const realPath = yield* fs.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved));
      const key = pathKey(realPath);
      canonicalPaths.set(resolved, key);
      return key;
    });
    // A deleted thread without a branch owns only a scratch folder; any other path is not its own.
    const deletedThreads = yield* Effect.filter(yield* readDeletedThreads(), (thread) =>
      thread.worktreePath === null
        ? Effect.succeed(false)
        : thread.branch !== null
          ? Effect.succeed(true)
          : canonical(thread.worktreePath).pipe(
              Effect.map(
                (key) =>
                  scratchRoot !== null && pathKey(path.dirname(key)) === pathKey(scratchRoot),
              ),
            ),
    );
    const mailTasks = yield* botMailTaskIds(sql);
    const snapshot = yield* readThreads();
    const threadsById = new Map(snapshot.threads.map((thread) => [thread.id, thread]));
    // A cwd in a deleted folder cannot be resolved, so stored spellings are compared too.
    const occupies = Effect.fnUntraced(function* (
      worktreePaths: ReadonlyArray<string>,
      target: string,
    ) {
      const targets = [path.resolve(target), yield* canonical(target)];
      return worktreePaths.some((worktree) =>
        targets.some((cwd) => pathKey(cwd) === pathKey(worktree) || inside(worktree, cwd)),
      );
    });
    const hasTerminal = Effect.fnUntraced(function* (worktreePaths: ReadonlyArray<string>) {
      for (const terminal of yield* terminals.listMetadata) {
        if (terminal.status !== "starting" && terminal.status !== "running") continue;
        if (
          (terminal.worktreePath !== null &&
            (yield* occupies(worktreePaths, terminal.worktreePath))) ||
          (yield* occupies(worktreePaths, terminal.cwd))
        )
          return true;
      }
      return false;
    });
    const liveThreads = snapshot.threads.filter((thread) => thread.worktreePath !== null);
    const liveKeys = yield* Effect.forEach(liveThreads, (thread) =>
      canonical(thread.worktreePath!),
    );
    const groups = Map.groupBy(liveThreads, (_thread, index) => liveKeys[index]!);
    const deletedKeys = yield* Effect.forEach(deletedThreads, (thread) =>
      canonical(thread.worktreePath!),
    );
    const deletedByPath = Map.groupBy(deletedThreads, (_thread, index) => deletedKeys[index]!);
    const candidates = [
      ...[...groups].map(
        ([worktreeKey, group]) =>
          // A deleted thread still owns the worktree its remaining subagents share,
          // but only deletion cleanup acts on it; otherwise the live rules apply.
          deletedByPath
            .get(worktreeKey)
            ?.find(
              (deleted) =>
                withRequest(cleanupRules(serverSettings, deleted.projectId), deleted.id)
                  .worktreeOnDelete && worktreeOwner([deleted, ...group]) === deleted,
            ) ??
          worktreeOwner(group) ??
          group[0]!,
      ),
      ...deletedThreads.filter((_thread, index) => !groups.has(deletedKeys[index]!)),
    ];
    for (const thread of candidates) {
      const settings =
        preview === undefined
          ? withRequest(cleanupRules(serverSettings, thread.projectId), thread.id)
          : mergeRuleTurnedOn(serverSettings, thread.projectId);
      if (!worktreeCleanupEnabled(settings) || isWslSharePath(thread.worktreePath!)) continue;
      const worktreePath = path.resolve(thread.worktreePath!);
      const worktreeKey = yield* canonical(worktreePath);
      if (preview?.checked.has(worktreeKey)) continue;
      if (preview !== undefined) preview.checking = worktreeKey;
      let removable = false;
      const worktreePaths = [worktreePath, worktreeKey];
      const group = groups.get(worktreeKey) ?? [];
      // No project threads have no branch; their folders sit directly in the scratch root.
      const scratch =
        thread.branch === null &&
        scratchRoot !== null &&
        pathKey(path.dirname(worktreeKey)) === pathKey(scratchRoot);
      const activityAt = Math.max(...group.map(storageCleanupActivityAt));
      const deleted = "workspaceRoot" in thread;
      const settlementChain = deleted
        ? []
        : worktreeSettlementChain(thread, threadsById, now, serverSettings);
      const settledThread = settlementChain.at(-1);
      const members = deleted ? [thread, ...group] : group;
      // The question that deletes a thread says its copy stays while its branch holds unsent work.
      const deletedBranches = deleted
        ? [...new Set(deletedByPath.get(worktreeKey)?.map(({ branch }) => branch))]
        : [];
      const project = deleted
        ? { workspaceRoot: thread.workspaceRoot }
        : snapshot.projects.find((entry) => entry.id === thread.projectId);
      const entry: StorageCleanupReportEntry = {
        kind: "worktree",
        outcome: "kept",
        reason: "",
        path: worktreePath,
        projectPath: project?.workspaceRoot ?? null,
        threadId: thread.id,
        threadTitle: thread.title,
        bytes: null,
        files: null,
      };
      let finished = settings.worktreeOnMerge && group.some(hasMergedPullRequest);
      const keepFinished = (reason: string) => {
        if (scratch || finishedKept.some(({ key }) => key === worktreeKey)) return;
        finishedKept.push({
          key: worktreeKey,
          threadId: deleted ? null : thread.id,
          threadTitle: thread.title,
          projectTitle:
            snapshot.projects.find(({ id }) => id === thread.projectId)?.title ??
            path.basename(project?.workspaceRoot ?? ""),
          reason: worktreeKeptReason(reason),
        });
      };
      /** Not for cleanup to remove, or not yet: its work being finished changes nothing. */
      const leave = (reason: string) => {
        if (deleted && settings.worktreeOnDelete) kept.push(worktreePath);
        entries.push({ ...entry, reason: sentence(reason) });
      };
      const keep = (reason: string) => {
        leave(reason);
        if (finished) keepFinished(reason);
      };
      // Reasons a provider session stop or finished deletion work can clear.
      const waitForStop = (reason: string) => {
        if (deleted && settings.worktreeOnDelete) {
          waiting = true;
          waitingRequests.add(thread.id);
        }
        return reason;
      };
      yield* Effect.gen(function* () {
        const taskFolder = yield* taskFolders.find(worktreePath);
        // Terminals, sessions and project folders anywhere in a task folder protect all of it.
        const guardedPath = taskFolder?.root ?? worktreePath;
        const guardedPaths =
          taskFolder === null ? worktreePaths : [guardedPath, yield* canonical(guardedPath)];
        const exists = !(yield* isMissing(guardedPath));
        // Threads bound to another checkout or a subdirectory inside the removed folder share it.
        const threadsElsewhereInFolder = (keys: ReadonlyArray<string>) =>
          Effect.filter(keys, (key) =>
            key === worktreeKey ? Effect.succeed(false) : occupies(guardedPaths, key),
          ).pipe(Effect.map((nested) => nested.length));
        if (!exists) return;
        if (deleted && !settings.worktreeOnDelete) return leave("no rules apply");
        // A scratch folder has no pull request, and a task folder's own commands can keep it.
        if (preview !== undefined && (scratch || taskFolder !== null)) return;
        const elsewhere = yield* threadsElsewhereInFolder(liveKeys);
        if (elsewhere > 0 || (members.length > 1 && worktreeOwner(members) === undefined))
          return keep(`shared by ${members.length + elsewhere} threads`);
        if (project === undefined) return leave("project is unavailable");
        if (!group.every((member) => storageCleanupThreadIdle(member, now, serverSettings)))
          return keep(waitForStop(RUNNING_THREAD));
        if (thread.branch === null && !scratch) return leave("thread has no branch");
        if (group.some((member) => member.branch !== thread.branch))
          return keep("a subagent thread's branch differs from this worktree's branch");
        if (yield* hasTerminal(guardedPaths)) return keep(waitForStop(OPEN_TERMINAL));
        if (members.some((member) => pendingSettleScripts.has(member.id)))
          return keep(waitForStop(SETTLE_SCRIPT_QUEUED));
        if (
          [...group, ...settlementChain.slice(1)].some(
            (member) =>
              member.settledAt !== null &&
              now - Math.max(DateTime.toEpochMillis(member.updatedAt), activityAt) <
                SETTLE_SCRIPT_GRACE_MS,
          )
        )
          return keep(waitForStop(SETTLED_MOMENTS_AGO));
        const old =
          !deleted &&
          settings.worktreeAfterDays !== null &&
          activityAt < now - settings.worktreeAfterDays * DAY_MS;
        const settledFor =
          settledThread?.settledAt == null
            ? null
            : now - Math.max(DateTime.toEpochMillis(settledThread.settledAt), activityAt);
        const settledDays = settledFor === null ? null : Math.floor(settledFor / DAY_MS);
        const settled =
          settledFor !== null &&
          settings.worktreeSettledAfterDays !== null &&
          settledFor >= settings.worktreeSettledAfterDays * DAY_MS;
        // A worktree is unchanged before its first commit, so only finished threads qualify.
        const unchangedApplies =
          settings.worktreeUnchanged && (settledThread !== undefined || thread.archivedAt !== null);
        // A review or a trial another bot asked for has no pull request of its own to wait for, so
        // any rule for finished work takes a copy it committed nothing in.
        const mailTaskApplies =
          !deleted &&
          mailTasks.has(thread.id) &&
          (settledThread !== undefined || thread.archivedAt !== null) &&
          removesFinishedMailTasks(settings) &&
          (preview === undefined ||
            !removesFinishedMailTasks(cleanupRules(serverSettings, thread.projectId)));
        let eligible = deleted || old || settled;
        let removalReason = deleted
          ? "thread was deleted"
          : old
            ? `inactive for ${formatDays(Math.floor((now - activityAt) / DAY_MS))}`
            : `settled for ${formatDays(settledDays)}`;
        const notDueReason =
          !deleted && settings.worktreeAfterDays !== null
            ? `inactive for ${Math.floor((now - activityAt) / DAY_MS)} of ${formatDays(settings.worktreeAfterDays)}`
            : settings.worktreeSettledAfterDays !== null
              ? settledFor === null
                ? "not settled"
                : `settled for ${settledDays} of ${formatDays(settings.worktreeSettledAfterDays)}`
              : settings.worktreeOnMerge
                ? "not merged"
                : unchangedApplies
                  ? "has commits beyond the default branch"
                  : settings.worktreeUnchanged
                    ? "not settled"
                    : "no rules apply";
        finished ||= eligible;
        // The merge and unchanged rules read Git, which a scratch folder does not have.
        if (scratch && !eligible)
          return leave(
            settings.worktreeAfterDays !== null || settings.worktreeSettledAfterDays !== null
              ? notDueReason
              : "no rules apply",
          );
        // Only Git-based rules can make a not-yet-due worktree eligible, so skip Git otherwise.
        if (!eligible && !unchangedApplies && !mailTaskApplies && !settings.worktreeOnMerge)
          return leave(notDueReason);
        // Re-read this path's threads and sessions so new activity cancels removal; full per-worktree snapshots take seconds.
        const blockedSinceCheck = Effect.fnUntraced(function* () {
          const latestProjects = yield* projectStore.listShells();
          if (yield* containsProjectRoot(guardedPaths, [project, ...latestProjects]))
            return "contains a project checkout";
          const bindings = yield* projections.getThreadWorktreePaths({ includeArchived: true });
          const bindingKeys = yield* Effect.forEach(bindings, (binding) =>
            canonical(binding.worktreePath),
          );
          const latest = bindings.filter((_binding, index) => bindingKeys[index] === worktreeKey);
          const latestElsewhere = yield* threadsElsewhereInFolder(bindingKeys);
          if (latestElsewhere > 0) return `shared by ${members.length + latestElsewhere} threads`;
          if (yield* hasTerminal(guardedPaths)) return waitForStop(OPEN_TERMINAL);
          if (latest.some((binding) => pendingSettleScripts.has(binding.threadId)))
            return waitForStop(SETTLE_SCRIPT_QUEUED);
          if (deleted) {
            if (
              !withRequest(
                cleanupRules(yield* settingsService.getSettings, thread.projectId),
                thread.id,
              ).worktreeOnDelete
            )
              return "thread or cleanup settings changed since check";
            // Durable deletion cleanup must succeed or be explicitly cancelled before removing its checkout.
            const pendingCleanup = yield* sql<{ status: string }>`
              SELECT status FROM orchestration_v2_effect_outbox
              WHERE thread_id = ${thread.id} AND status NOT IN ('succeeded', 'cancelled')
            `.pipe(NodeSqliteClient.readOnly);
            // Failed effects never retry, so only running work can finish and free the path.
            if (pendingCleanup.some((row) => row.status !== "failed"))
              return waitForStop("thread deletion is still pending");
            if (pendingCleanup.length > 0) return "thread deletion is still pending";
          }
          const latestShells = yield* Effect.forEach(latest, (entry) =>
            projections.getThreadShell(entry.threadId),
          );
          const latestGroup = latestShells.filter((shell) => shell !== null);
          const latestKeys = yield* Effect.forEach(latestGroup, (shell) =>
            shell.worktreePath === null ? Effect.succeed(null) : canonical(shell.worktreePath),
          );
          const latestOwner = worktreeOwner(deleted ? [thread, ...latestGroup] : latestGroup);
          if (
            latestGroup.length !== group.length ||
            latestOwner?.id !== thread.id ||
            latestOwner?.branch !== thread.branch ||
            latestGroup.some((shell, index) => {
              const previous = group.find((member) => member.id === shell.id);
              return (
                previous === undefined ||
                shell.branch !== thread.branch ||
                !Equal.equals(shell.settledAt, previous.settledAt) ||
                (shell.settledAt !== null && !Equal.equals(shell.updatedAt, previous.updatedAt)) ||
                !storageCleanupThreadIdle(shell, now, serverSettings) ||
                latestKeys[index] !== worktreeKey ||
                storageCleanupActivityAt(shell) !== storageCleanupActivityAt(previous)
              );
            })
          )
            return waitForStop(ACTIVE_SINCE_CHECK);
          if (settlementChain.length > 1) {
            const ancestors = yield* Effect.forEach(settlementChain.slice(1), (ancestor) =>
              projections.getThreadShell(ancestor.id),
            );
            const latestSettlement = worktreeSettlementChain(
              latestGroup.find((shell) => shell.id === thread.id)!,
              new Map(
                [...latestGroup, ...ancestors.filter((ancestor) => ancestor !== null)].map(
                  (ancestor) => [ancestor.id, ancestor],
                ),
              ),
              now,
              serverSettings,
            ).at(-1);
            if (
              latestSettlement?.id !== settledThread?.id ||
              !Equal.equals(latestSettlement?.settledAt, settledThread?.settledAt) ||
              !Equal.equals(latestSettlement?.updatedAt, settledThread?.updatedAt)
            )
              return "parent settlement changed since check";
          }
          // Sessions can outlive their run and can be shared across app threads.
          const sessionRows = yield* sql<{ payload_json: string }>`
            SELECT payload_json FROM orchestration_v2_projection_provider_sessions
            WHERE status != 'stopped'
          `.pipe(NodeSqliteClient.readOnly);
          const sessions = yield* Effect.forEach(sessionRows, (row) =>
            decodeCleanupSession(row.payload_json),
          );
          // Ready persisted sessions may have released their runtime; only live sessions protect the path.
          for (const session of sessions) {
            if (
              (yield* occupies(guardedPaths, session.cwd)) &&
              (yield* providerSessions.isLive(session.id))
            )
              return waitForStop(OPEN_SESSION);
          }
          return null;
        });
        const settingsChangedSinceCheck = Effect.gen(function* () {
          const currentSettings = yield* settingsService.getSettings;
          const current = withRequest(cleanupRules(currentSettings, thread.projectId), thread.id);
          return (
            currentSettings.autoResumeLimitedThreads !== serverSettings.autoResumeLimitedThreads ||
            currentSettings.snoozeLimitedThreads !== serverSettings.snoozeLimitedThreads ||
            Object.keys(settings).some(
              (key) =>
                current[key as keyof typeof settings] !== settings[key as keyof typeof settings],
            )
          );
        });
        if (scratch) {
          const threadIds = group.map((member) => member.id);
          const blocked =
            (yield* scratchKeepReason(worktreePath, threadIds)) ?? (yield* blockedSinceCheck());
          if (blocked !== null) return keep(blocked);
          const inspection = yield* measureWorktreeBounded(worktreePath, "plain-folder");
          if (inspection.reason !== null) return keep(inspection.reason);
          return yield* withWorkspaceLease(
            worktreePath,
            Effect.gen(function* () {
              // Walked again under the lease: a repository deleted with the folder is gone for good.
              const finalInspection = yield* measureWorktreeBounded(worktreePath, "plain-folder");
              if (finalInspection.reason !== null) return keep(finalInspection.reason);
              // The walk takes time, so the cheap checks run last, right before removal.
              const blockedWhileMeasuring =
                (yield* scratchKeepReason(worktreePath, threadIds)) ?? (yield* blockedSinceCheck());
              if (blockedWhileMeasuring !== null) return keep(blockedWhileMeasuring);
              if (yield* settingsChangedSinceCheck) return keep("settings changed since check");
              yield* fs.remove(worktreePath, { recursive: true });
              entries.push({
                ...entry,
                outcome: "removed",
                reason: sentence(removalReason),
                bytes: inspection.bytes,
              });
              // The stored path stays so the next turn recreates the folder, empty.
              yield* Effect.logInfo("storage cleanup removed scratch folder", {
                threadId: thread.id,
              });
            }),
          );
        }
        // `projectHead` is the project checkout's commit the merge or unchanged rule passed; null
        // when age, settling or deletion asks for the removal.
        const removeTaskFolder = Effect.fnUntraced(function* (
          taskFolder: TaskFolder,
          projectHead: string | null,
        ) {
          const blockedTaskFolder = yield* blockedSinceCheck();
          if (blockedTaskFolder !== null) return keep(blockedTaskFolder);
          return yield* withWorkspaceLease(
            worktreePath,
            Effect.gen(function* () {
              const blockedSinceLease = yield* blockedSinceCheck();
              if (blockedSinceLease !== null) return keep(blockedSinceLease);
              if (yield* settingsChangedSinceCheck) return keep("settings changed since check");
              const checkoutBytes = new Map<string, number | null>();
              const adminDirs = new Map<string, string>();
              // Each checkout passes the checks a single worktree does, or it stays.
              const result = yield* taskFolders.remove({
                root: taskFolder.root,
                force: false,
                forget: deleted,
                projectCommands: TaskFolders.projectCommandsForLink(thread.linkOrigin),
                inspect: (checkout, phase) =>
                  worktreeAdminDir(checkout.worktreePath).pipe(
                    Effect.map((adminDir) => adminDirs.set(checkout.worktreePath, adminDir)),
                    Effect.ignore,
                    Effect.andThen(
                      inspectCheckout(
                        checkout.worktreePath,
                        phase,
                        settings,
                        settingsChangedSinceCheck,
                        checkout.repositoryPath,
                        checkout.worktreePath === taskFolder.projectPath ? projectHead : null,
                        activityAt,
                        // Removed before the checkout holding them, which then sees their gitlinks gone.
                        nestedCheckoutsOf(taskFolder, checkout.worktreePath),
                        deletedBranches,
                      ),
                    ),
                    Effect.tap(({ bytes }) =>
                      Effect.sync(() => checkoutBytes.set(checkout.worktreePath, bytes)),
                    ),
                    Effect.provideService(FileSystem.FileSystem, fs),
                    Effect.provideService(Path.Path, path),
                  ),
              });
              for (const removedPath of result.removed)
                entries.push({
                  ...entry,
                  path: removedPath,
                  outcome: "removed",
                  reason: sentence(removalReason),
                  bytes: checkoutBytes.get(removedPath) ?? null,
                });
              for (const keptCheckout of result.kept) {
                keepFinished(keptCheckout.reason);
                entries.push({
                  ...entry,
                  path: keptCheckout.path,
                  reason: sentence(keptCheckout.reason),
                });
                const adminDir = adminDirs.get(keptCheckout.path);
                if (adminDir !== undefined) {
                  yield* noteLeftover(adminDir, { ...entry, path: keptCheckout.path });
                  yield* dropUnusedRemovalNote(
                    keptCheckout.path,
                    adminDir,
                    nestedCheckoutsOf(taskFolder, keptCheckout.path),
                  );
                }
              }
              if (result.kept.length > 0 && deleted && settings.worktreeOnDelete)
                kept.push(worktreePath);
              yield* gitManager.invalidateStatus(project.workspaceRoot);
              yield* Effect.logInfo("storage cleanup removed task folder", {
                threadId: thread.id,
                removed: result.removed.length,
                kept: result.kept.length,
              });
            }),
          );
        });
        if (taskFolder !== null && eligible) return yield* removeTaskFolder(taskFolder, null);
        // The merge and unchanged rules read the thread's branch in the project checkout.
        if (taskFolder !== null && !taskFolder.projectIsWorktree) return leave(notDueReason);
        // Only the task folder's root was checked above; its checkout may already be gone.
        if (taskFolder !== null && !(yield* fs.exists(worktreePath))) return;
        const pathReason = yield* worktreePathReason(worktreePath);
        if (pathReason !== null) return leave(pathReason);
        if (yield* containsProjectRoot(worktreePaths, [project, ...snapshot.projects]))
          return leave("contains a project checkout");
        const changed = yield* branchChanged(worktreePath, thread.branch);
        if (changed === true) {
          // A deleted owner cannot follow, so its remaining subagents stay on its branch.
          if (!deleted && preview === undefined) yield* followBranch(worktreePath);
          return keep("repository or branch changed");
        }
        const head = yield* git.resolveCommit({ cwd: worktreePath, revision: "HEAD" });
        const checkout = {
          worktreePath,
          repositoryPath: path.resolve(project.workspaceRoot),
          branch: thread.branch,
        };
        if (!eligible) {
          const repositoryCwd = path.resolve(project.workspaceRoot);
          const landing = yield* landingBranch(repositoryCwd);
          const { remote, branch } = landing;
          if (remote === null && !unchangedApplies && !mailTaskApplies)
            return leave(
              settings.worktreeUnchanged
                ? notDueReason
                : "no remote is configured for merged-worktree cleanup",
            );
          if (landing.ref === null)
            return keep(
              remote === null ? "project branch is unavailable" : "default branch is unavailable",
            );
          const integrated = yield* landedOn(worktreePath, head.commitSha, landing.ref);
          eligible = integrated && unchangedApplies;
          if (eligible)
            removalReason =
              remote === null
                ? "no commits beyond the project branch"
                : "no commits beyond the default branch";
          // A subagent's isolated branch ships through its parent's pull request or a direct
          // merge, never a pull request of its own, so a finished one counts once on the default.
          const subagentFinished =
            settings.worktreeOnMerge &&
            thread.lineage.relationshipToParent === "subagent" &&
            settledThread !== undefined;
          if (!eligible && integrated && remote !== null && subagentFinished) {
            eligible = true;
            removalReason = "work is on the default branch";
          }
          if (!eligible && branch !== null && settings.worktreeOnMerge && thread.branch !== null) {
            const own = yield* branchMerged(
              checkout,
              thread.branch,
              head.commitSha,
              branch,
              integrated,
            );
            if (own.merged) finished = true;
            if (own.holds) {
              eligible = true;
              removalReason = "pull request was merged";
            }
          }
          // A review checkout sits on a commit of someone's pull request, on no branch of its own.
          if (
            !eligible &&
            branch !== null &&
            settings.worktreeOnMerge &&
            changed === "detached" &&
            (yield* mergedPullRequestHolds(worktreePath, repositoryCwd, head.commitSha, {
              branch,
              ref: landing.ref,
            }))
          ) {
            eligible = true;
            removalReason = "pull request was merged";
          }
          // Squash and rebase merges leave a subagent's commits off the default branch, so
          // its work counts as shipped when a parent's merged pull request head contains it.
          if (!eligible && subagentFinished && remote !== null) {
            const seen = new Set<string>([thread.id]);
            let child: Pick<OrchestrationV2ThreadShell, "lineage"> = thread;
            while (!eligible && child.lineage.relationshipToParent === "subagent") {
              const parent = threadsById.get(child.lineage.parentThreadId!);
              if (parent === undefined || seen.has(parent.id)) break;
              seen.add(parent.id);
              child = parent;
              if (parent.branch === null || parent.branch === thread.branch) continue;
              const pullRequest = yield* branchPullRequest(checkout, parent.branch, head.commitSha);
              if (pullRequest?.state !== "merged" || pullRequest.baseRef !== branch) continue;
              eligible = yield* pullRequestHolds(worktreePath, head.commitSha, pullRequest);
              if (eligible) {
                removalReason = "parent's pull request was merged";
                mergedCommits.add(head.commitSha);
              }
            }
          }
          if (
            !eligible &&
            mailTaskApplies &&
            thread.branch !== null &&
            (yield* madeNoCommit(worktreePath, head.commitSha, thread.branch)) &&
            (integrated || (yield* commitSent(checkout, head.commitSha)))
          ) {
            eligible = true;
            removalReason = "task from a bot's message made no commits";
          }
          if (!eligible && remote === null)
            return leave(integrated ? notDueReason : "has commits beyond the project branch");
        }
        if (!eligible) {
          leave(notDueReason);
          // Its pull request is merged and it holds more than that: usually later commits.
          const unsent =
            finished && preview === undefined
              ? yield* unsentWorkReason(checkout, head.commitSha)
              : null;
          if (unsent !== null) keepFinished(unsent);
          return;
        }
        finished = true;
        if (preview !== undefined) {
          if ((yield* blockedSinceCheck()) !== null) return;
          const inspection = yield* inspectCheckout(
            worktreePath,
            "preview",
            settings,
            Effect.succeed(false),
            checkout.repositoryPath,
            head.commitSha,
            activityAt,
          );
          removable = inspection.keep === null;
          return;
        }
        if (taskFolder !== null) return yield* removeTaskFolder(taskFolder, head.commitSha);
        const unsent = yield* unsentWorkReason(checkout, head.commitSha, deletedBranches);
        if (unsent !== null) return keep(unsent);
        const adminDir = yield* worktreeAdminDir(worktreePath);
        if (yield* fs.exists(path.join(adminDir, REMOVAL_NOTE)))
          yield* withWorkspaceLease(
            worktreePath,
            Effect.gen(function* () {
              if ((yield* blockedSinceCheck()) === null)
                yield* restorePartialRemoval(worktreePath, activityAt);
            }),
          );
        // A full status walks the whole checkout, so only a removable worktree pays for it.
        const changes = yield* localChangesReason(worktreePath, settings);
        if (changes !== null) return keep(changes);
        const blocked = yield* blockedSinceCheck();
        if (blocked !== null) return keep(blocked);
        // Inspect before the lease; provider startup must not wait for directory traversal.
        const inspection = yield* measureWorktree(worktreePath, true);
        if (inspection.reason !== null) return keep(inspection.reason);
        const bytes = inspection.bytes;
        yield* withWorkspaceLease(
          worktreePath,
          Effect.gen(function* () {
            const pathReason = yield* worktreePathReason(worktreePath);
            if (pathReason !== null) return leave(pathReason);
            const blockedWhileMeasuring = yield* blockedSinceCheck();
            if (blockedWhileMeasuring !== null) return keep(blockedWhileMeasuring);
            if ((yield* branchChanged(worktreePath, thread.branch)) !== changed)
              return keep("repository or branch changed since check");
            const headMoved = git
              .resolveCommit({ cwd: worktreePath, revision: "HEAD" })
              .pipe(Effect.map(({ commitSha }) => commitSha !== head.commitSha));
            if (yield* headMoved) return keep("commit changed since check");
            const finalUnsent = yield* unsentWorkReason(checkout, head.commitSha, deletedBranches);
            if (finalUnsent !== null) return keep(finalUnsent);
            const finalChanges = yield* localChangesReason(worktreePath, settings);
            if (finalChanges !== null) return keep(finalChanges);
            if (yield* settingsChangedSinceCheck) return keep("settings changed since check");
            const submodules = yield* submoduleRemoval(worktreePath, settings);
            if (submodules.reason !== null) return keep(submodules.reason);
            if (submodules.force) {
              const changes = yield* localChangesReason(worktreePath, settings);
              if (changes !== null) return keep(changes);
            }
            const repository = yield* worktreeRepository(worktreePath);
            if (yield* headMoved) return keep("commit changed since check");
            yield* noteRemoval(worktreePath, adminDir, head.commitSha);
            yield* removeLinkedWorktree({
              operation: "StorageCleanup.cleanupGit",
              cwd: repository,
              worktreePath,
              // Git requires force for submodules; recursive checks above cannot make removal atomic.
              force: submodules.force,
              execute: git.execute,
              run: (args, cwd) => cleanupGit(cwd, [...args], "git worktree remove"),
            }).pipe(
              Effect.tapError(() =>
                noteLeftover(adminDir, entry).pipe(
                  Effect.andThen(dropUnusedRemovalNote(worktreePath, adminDir)),
                ),
              ),
            );
            entries.push({ ...entry, outcome: "removed", reason: sentence(removalReason), bytes });
            yield* gitManager.invalidateStatus(project.workspaceRoot);
            // Preserve branch/path so ProviderTurnStartService can recreate the checkout on resume.
            yield* Effect.logInfo("storage cleanup removed worktree", { threadId: thread.id });
          }),
        );
      }).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            entries.push({
              ...entry,
              outcome: "failed",
              reason: cleanupFailureReason(error),
            });
            if (finished) keepFinished(cleanupFailureReason(error));
            if (deleted && settings.worktreeOnDelete) kept.push(worktreePath);
            yield* Effect.logWarning("storage cleanup failed for worktree", {
              threadId: thread.id,
              error,
            });
          }),
        ),
      );
      preview?.checked.set(worktreeKey, { removable, activityAt });
    }
    if (preview !== undefined) return { waiting, kept };
    // Answered, whether the copy went or stays. One that only waits for its thread to stop is not.
    const answered = requested.filter((threadId) => !waitingRequests.has(threadId));
    if (answered.length > 0) {
      for (const threadId of answered) requestedCopies.delete(threadId);
      yield* saveRequestedCopies.pipe(
        Effect.catch((error) =>
          Effect.logWarning("storage cleanup could not save the copies it was asked for", {
            error,
          }),
        ),
      );
    }
    yield* reportOrphanWorktrees(
      roots,
      yield* projectStore.list({ includeDeleted: true }),
      entries,
      scratchRoot,
      trigger,
    );
    return { waiting, kept };
  });

  // A deleted thread's base provider log is never rotated, so only its tombstone marks it as expired.
  const deletedThreadProviderLogs = Effect.fn("StorageCleanup.deletedThreadProviderLogs")(
    function* (logsRoot: string) {
      const rows = yield* sql<{ threadId: string; deleted: number }>`
        SELECT thread_id AS "threadId", deleted_at IS NOT NULL AS deleted
        FROM orchestration_v2_projection_threads
      `.pipe(NodeSqliteClient.readOnly);
      const relative = (threadId: string) =>
        path.relative(logsRoot, providerThreadLogPath(config.providerEventLogPath, threadId));
      // Thread ids that normalize to the same file name keep it while any of them is live.
      const live = new Set(rows.filter((row) => !row.deleted).map((row) => relative(row.threadId)));
      return new Set(
        rows
          .filter((row) => row.deleted)
          .map((row) => relative(row.threadId))
          .filter((file) => !live.has(file)),
      );
    },
  );

  const cleanFiles = Effect.fn("StorageCleanup.cleanFiles")(function* (
    root: string,
    days: number | null,
    now: number,
    rotatedLogs: boolean,
    removed: { files: number; bytes: number },
  ) {
    if (days === null || !(yield* fs.exists(root))) return removed;
    const deletedThreadLogs = rotatedLogs ? yield* deletedThreadProviderLogs(root) : new Set();
    // A symlinked parent (a linked yunoo home) is fine; a symlinked folder is not.
    const realRoot = yield* fs.realPath(root);
    const realParent = yield* fs.realPath(path.dirname(root));
    if (realRoot !== path.join(realParent, path.basename(root))) return removed;
    const visit = Effect.fn("StorageCleanup.visitFiles")(function* (
      directory: string,
    ): Effect.fn.Return<void, PlatformError | ServerSettingsError> {
      for (const name of yield* fs.readDirectory(directory)) {
        const target = path.join(directory, name);
        if (!inside(realRoot, target)) continue;
        const stat = yield* fs.lstat(target);
        if (stat.type === "SymbolicLink") continue;
        if ((yield* fs.realPath(target)) !== target) continue;
        if (stat.type === "Directory" && rotatedLogs) {
          yield* visit(target);
        } else if (
          stat.type === "File" &&
          (!rotatedLogs ||
            /\.(?:log|ndjson)\.\d+$/.test(name) ||
            deletedThreadLogs.has(path.relative(realRoot, target)))
        ) {
          const modified = Option.getOrNull(stat.mtime);
          if (modified !== null && modified.getTime() < now - days * DAY_MS) {
            const current = (yield* settingsService.getSettings).storageCleanup;
            if ((rotatedLogs ? current.logsAfterDays : current.browserArtifactsAfterDays) !== days)
              return;
            yield* fs.remove(target);
            removed.files++;
            removed.bytes += Number(stat.size);
          }
        }
      }
    });
    yield* visit(realRoot);
    return removed;
  });

  const reportRef = yield* SubscriptionRef.make<StorageCleanupReport | null>(null);
  const lastCleanupPath = path.join(config.stateDir, "storage-cleanup-last.json");
  const stateRef = yield* SubscriptionRef.make<WorktreeCleanupState>({
    cleaning: false,
    kept: [],
    lastCleanup: yield* fs.readFileString(lastCleanupPath).pipe(
      Effect.flatMap(decodeLastCleanup),
      Effect.orElseSucceed(() => null),
    ),
  });
  const cleanCheckpointRefs = Effect.fn("StorageCleanup.cleanCheckpointRefs")(function* () {
    // Forks display their source history even after its thread is deleted. Keep
    // that ancestry, including deleted intermediate forks and archived children.
    const rows = yield* sql<{
      threadId: string;
      worktreePath: string | null;
      workspaceRoot: string | null;
      scopeId: string | null;
      cwd: string | null;
    }>`
      WITH RECURSIVE retained_checkpoint_threads(thread_id) AS (
        SELECT thread_id FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL
        UNION
        SELECT json_extract(t.payload_json, '$.forkedFrom.threadId')
        FROM orchestration_v2_projection_threads t
        JOIN retained_checkpoint_threads retained ON retained.thread_id = t.thread_id
        WHERE json_extract(t.payload_json, '$.forkedFrom.type') = 'run'
      )
      SELECT t.thread_id AS "threadId",
        json_extract(t.payload_json, '$.worktreePath') AS "worktreePath",
        p.workspace_root AS "workspaceRoot", s.scope_id AS "scopeId",
        json_extract(s.payload_json, '$.cwd') AS cwd
      FROM orchestration_v2_projection_threads t
      LEFT JOIN projection_projects p ON p.project_id = t.project_id
      LEFT JOIN orchestration_v2_projection_checkpoint_scopes s ON s.thread_id = t.thread_id
      WHERE t.deleted_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM retained_checkpoint_threads WHERE thread_id = t.thread_id)
        AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_effect_outbox e
          WHERE e.thread_id = t.thread_id AND e.status IN ('pending', 'running')
        )
    `.pipe(NodeSqliteClient.readOnly);
    const targets = new Map<string, Set<string>>();
    for (const row of rows) {
      // Derive ownership from tombstones, never from absence in this database:
      // another yunoo home can own refs in the same Git repository.
      const prefixes = [
        `${CHECKPOINT_REF_ROOT}/checkpoints/${Base64Url.encode(row.threadId)}/turn/`,
      ];
      if (row.scopeId !== null) {
        prefixes.push(
          (yield* checkpointRefForScopeOrdinal({
            scopeId: CheckpointScopeId.make(row.scopeId),
            ordinalWithinScope: 0,
          })).slice(0, -1),
        );
      }
      // A worktree may already be gone; its refs live in the shared repository.
      for (const cwd of [row.cwd, row.worktreePath, row.workspaceRoot]) {
        if (cwd === null || isWslSharePath(cwd)) continue;
        const key = path.resolve(cwd);
        const owned = targets.get(key) ?? new Set<string>();
        for (const prefix of prefixes) owned.add(prefix);
        targets.set(key, owned);
      }
    }
    const repositories = new Map<string, { cwd: string; prefixes: Set<string> }>();
    for (const [cwd, prefixes] of targets) {
      yield* Effect.gen(function* () {
        if (!(yield* fs.exists(cwd))) return;
        const result = yield* git.execute({
          operation: "StorageCleanup.checkpointRepository",
          cwd,
          args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
          allowNonZeroExit: true,
        });
        if (result.exitCode !== 0) return;
        const commonDir = yield* fs.realPath(result.stdout.trim());
        const repository = repositories.get(commonDir) ?? { cwd, prefixes: new Set<string>() };
        for (const prefix of prefixes) repository.prefixes.add(prefix);
        repositories.set(commonDir, repository);
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("checkpoint repository inspection failed", { cause }),
        ),
      );
    }
    for (const [commonDir, { cwd, prefixes }] of repositories) {
      yield* Effect.gen(function* () {
        yield* CheckpointCaptureIndex.removeForScopes(fs, path, commonDir, prefixes);
        // Small sets of deleted scopes need not enumerate active threads' refs.
        // For large sets, retain the single broad query rather than spawning
        // multiple Git processes or building an unbounded command line.
        const patterns =
          prefixes.size <= 64
            ? [...prefixes].map((prefix) => prefix.slice(0, -1))
            : [`${CHECKPOINT_REF_ROOT}/checkpoints/`, `${CHECKPOINT_REFS_PREFIX}/`];
        const result = yield* git.execute({
          operation: "StorageCleanup.listCheckpointRefs",
          cwd,
          args: ["for-each-ref", "--format=%(refname)", ...patterns],
          maxOutputBytes: 16 * 1024 * 1024,
        });
        const refs = result.stdout.split("\n").filter((ref) => {
          const ordinalStart = ref.lastIndexOf("/") + 1;
          return (
            prefixes.has(ref.slice(0, ordinalStart)) &&
            /^(0|[1-9]\d*)$/.test(ref.slice(ordinalStart))
          );
        });
        if (refs.length === 0) return;
        yield* git.execute({
          operation: "StorageCleanup.deleteCheckpointRefs",
          cwd,
          // Remove a symbolic checkpoint itself, never its branch/tag target.
          args: ["update-ref", "--no-deref", "-z", "--stdin"],
          stdin: refs.map((ref) => `delete ${ref}\0\0`).join(""),
        });
        yield* Effect.logInfo("storage cleanup removed checkpoint refs", { refCount: refs.length });
      }).pipe(
        Effect.catch((cause) => Effect.logWarning("checkpoint ref cleanup failed", { cause })),
      );
    }
  });
  // Only deleted threads' worktrees wait on session stops: any stop while one waits, or a stop inside one kept for another reason.
  // A deletion stays pending until a sweep that started after it finishes.
  let deletedWorktreeWaits = true;
  let keptDeletedWorktrees: ReadonlyArray<string> = [];
  let deletions = 0;
  let sweptDeletions = 0;
  let deleting = false;
  let previewing: Fiber.Fiber<boolean> | null = null;
  const runSweep = Effect.fn("StorageCleanup.sweep")(function* (
    trigger: StorageCleanupReport["trigger"],
  ) {
    const deletionsAtStart = deletions;
    const now = yield* Clock.currentTimeMillis;
    const serverSettings = yield* settingsService.getSettings;
    const settings = serverSettings.storageCleanup;
    const entries: StorageCleanupReportEntry[] = [];
    const finishedKept: Array<WorktreeCleanupState["kept"][number]> = [];
    const cleaning =
      requestedCopies.size > 0 || anyWorktreePolicy(serverSettings, worktreeCleanupEnabled);
    if (cleaning) {
      // It may delete what a preview is reading. Without a rule to apply, both can run.
      deleting = true;
      if (previewing !== null) yield* Fiber.interrupt(previewing);
      yield* SubscriptionRef.update(stateRef, (state) => ({ ...state, cleaning }));
    }
    yield* cleanCheckpointRefs().pipe(
      Effect.catch((cause) => Effect.logWarning("checkpoint ref cleanup failed", { cause })),
    );
    yield* retryLeftovers(entries).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          entries.push({
            kind: "worktree",
            outcome: "failed",
            reason: `Could not read the record of leftover git metadata: ${cleanupFailureReason(error)}`,
            path: leftoversPath,
            projectPath: null,
            threadId: null,
            threadTitle: null,
            bytes: null,
            files: null,
          });
          yield* Effect.logWarning("storage cleanup could not read leftover git metadata", {
            error,
          });
        }),
      ),
    );
    const deletedWorktrees = yield* cleanWorktrees(
      serverSettings,
      now,
      entries,
      trigger,
      finishedKept,
    ).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          entries.push({
            kind: "worktree",
            outcome: "failed",
            reason: cleanupFailureReason(error),
            path: null,
            projectPath: null,
            threadId: null,
            threadTitle: null,
            bytes: null,
            files: null,
          });
          yield* Effect.logWarning("worktree cleanup failed", { error });
          return { waiting: true, kept: [] };
        }),
      ),
    );
    deletedWorktreeWaits = deletedWorktrees.waiting;
    keptDeletedWorktrees = deletedWorktrees.kept;
    sweptDeletions = deletionsAtStart;
    for (const category of [
      {
        kind: "browser-artifacts" as const,
        root: config.browserArtifactsDir,
        days: settings.browserArtifactsAfterDays,
        label: "browser artifacts",
        singularLabel: "browser artifact",
      },
      {
        kind: "logs" as const,
        root: config.logsDir,
        days: settings.logsAfterDays,
        label: "rotated logs",
        singularLabel: "rotated log",
      },
    ]) {
      if (category.days === null) continue;
      const removed = { files: 0, bytes: 0 };
      yield* cleanFiles(category.root, category.days, now, category.kind === "logs", removed).pipe(
        Effect.map(({ files, bytes }) =>
          entries.push({
            kind: category.kind,
            outcome: files > 0 ? "removed" : "kept",
            reason:
              files === 0
                ? "No expired files"
                : `Removed ${files} ${files === 1 ? category.singularLabel : category.label}`,
            path: null,
            projectPath: null,
            threadId: null,
            threadTitle: null,
            bytes: files > 0 ? bytes : null,
            files: files > 0 ? files : null,
          }),
        ),
        Effect.catch((error) =>
          Effect.gen(function* () {
            entries.push({
              kind: category.kind,
              outcome: "failed",
              reason: cleanupFailureReason(error),
              path: null,
              projectPath: null,
              threadId: null,
              threadTitle: null,
              bytes: removed.files > 0 ? removed.bytes : null,
              files: removed.files > 0 ? removed.files : null,
            });
            yield* Effect.logWarning("storage file cleanup failed", { kind: category.kind, error });
          }),
        ),
      );
    }
    const counts = { removed: 0, kept: 0, failed: 0 };
    let bytesFreed = 0;
    for (const entry of entries) {
      counts[entry.outcome]++;
      if (entry.outcome !== "kept") bytesFreed += entry.bytes ?? 0;
    }
    const priority = (entry: StorageCleanupReportEntry) =>
      entry.outcome === "failed"
        ? 0
        : entry.outcome === "removed"
          ? 1
          : entry.kind === "worktree" && entry.threadId === null
            ? 2
            : 3;
    const latestReport: StorageCleanupReport = {
      trigger,
      startedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
      finishedAt: DateTime.formatIso(yield* DateTime.now),
      entries: entries.sort((a, b) => priority(a) - priority(b)).slice(0, REPORT_ENTRY_LIMIT),
      counts,
      bytesFreed,
      omittedCount: Math.max(0, entries.length - REPORT_ENTRY_LIMIT),
    };
    yield* SubscriptionRef.set(reportRef, latestReport);
    // The report is replaced every hour, so the last cleanup that removed something is kept apart.
    const removed = entries.filter(
      ({ kind, outcome }) => kind === "worktree" && outcome === "removed",
    );
    const lastCleanup =
      removed.length === 0
        ? (yield* SubscriptionRef.get(stateRef)).lastCleanup
        : {
            finishedAt: latestReport.finishedAt,
            removed: removed.length,
            bytesFreed: removed.reduce((total, { bytes }) => total + (bytes ?? 0), 0),
          };
    if (removed.length > 0 && lastCleanup !== null)
      yield* encodeLastCleanup(lastCleanup).pipe(
        Effect.flatMap((contents) =>
          writeFileStringAtomically({
            filePath: lastCleanupPath,
            contents: `${contents}
`,
          }),
        ),
        Effect.catch((error) =>
          Effect.logWarning("storage cleanup could not save its last result", { error }),
        ),
      );
    yield* SubscriptionRef.set(stateRef, { cleaning: false, kept: finishedKept, lastCleanup });
    return latestReport;
  });
  const sweep = (trigger: StorageCleanupReport["trigger"]) =>
    runSweep(trigger).pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          deleting = false;
          const state = yield* SubscriptionRef.get(stateRef);
          if (state.cleaning) yield* SubscriptionRef.set(stateRef, { ...state, cleaning: false });
        }),
      ),
    );
  let previewAnswers = { since: Number.NEGATIVE_INFINITY, answers: newHostAnswers() };
  const runPreview = Effect.fnUntraced(
    function* (preview: MergedCleanupPreview) {
      const now = yield* Clock.currentTimeMillis;
      if (now - previewAnswers.since >= DAY_MS)
        previewAnswers = { since: now, answers: newHostAnswers() };
      yield* cleanWorktrees(
        yield* settingsService.getSettings,
        now,
        [],
        "automatic",
        [],
        preview,
        previewAnswers.answers,
      );
      return true;
    },
    Effect.catch((error) =>
      Effect.logWarning("storage cleanup preview failed", { error }).pipe(Effect.as(false)),
    ),
  );
  const previewMergedCleanup = Effect.fn("StorageCleanup.previewMergedCleanup")(
    function* (preview: MergedCleanupPreview) {
      if (deleting || previewing !== null) return false;
      const fiber = yield* Effect.forkChild(runPreview(preview));
      previewing = fiber;
      const exit = yield* Fiber.await(fiber).pipe(
        Effect.onInterrupt(() => Fiber.interrupt(fiber)),
        Effect.ensuring(
          Effect.sync(() => {
            previewing = null;
          }),
        ),
      );
      return Exit.isSuccess(exit) && exit.value;
    },
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );
  const listWorktrees = Effect.gen(function* () {
    const roots = yield* managedRoots(yield* settingsService.getSettings);
    const { threads } = yield* readThreads();
    const worktrees = new Map<string, ThreadWorktree>();
    const add = Effect.fnUntraced(function* (
      worktreePath: string | null,
      activityAt: number,
      running: boolean,
    ) {
      if (worktreePath === null || isWslSharePath(worktreePath)) return;
      const realPath = yield* fs.realPath(path.resolve(worktreePath)).pipe(Effect.option);
      if (Option.isNone(realPath) || !roots.some((root) => inside(root, realPath.value))) return;
      const key = pathKey(realPath.value);
      const known = worktrees.get(key);
      if (known === undefined) {
        const linked = yield* isLinkedWorktree(realPath.value).pipe(
          Effect.orElseSucceed(() => false),
        );
        if (!linked) return;
      }
      worktrees.set(key, {
        key,
        folder: known?.folder ?? (yield* taskFolders.find(worktreePath))?.root ?? realPath.value,
        activityAt: Math.max(activityAt, known?.activityAt ?? 0),
        running: running || known?.running === true,
      });
    });
    for (const thread of threads)
      yield* add(
        thread.worktreePath,
        storageCleanupActivityAt(thread),
        thread.activeRunId !== null,
      );
    for (const thread of yield* readDeletedThreads()) yield* add(thread.worktreePath, 0, false);
    return [...worktrees.values()];
  }).pipe(
    Effect.mapError((cause) => new Cause.UnknownError(cause)),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );
  const measureFolder = Effect.fn("StorageCleanup.measureFolder")(function* (folder: string) {
    const { bytes, reason } = yield* measureWorktree(folder, "note");
    return { bytes, holdsRepository: reason === NESTED_REPOSITORY };
  });
  const automaticSweepQueued = yield* Ref.make(false);
  const worker = yield* makeDrainableWorker(
    (completion: Deferred.Deferred<StorageCleanupReport, ServerSettingsError> | undefined) =>
      (completion === undefined ? Ref.set(automaticSweepQueued, false) : Effect.void).pipe(
        Effect.andThen(sweep(completion === undefined ? "automatic" : "manual")),
        Effect.exit,
        Effect.flatMap((exit) =>
          completion === undefined
            ? exit.pipe(
                Effect.asVoid,
                Effect.catchCause((cause) =>
                  Effect.logWarning("storage cleanup failed", { cause }),
                ),
              )
            : Deferred.done(completion, exit).pipe(Effect.asVoid),
        ),
      ),
  );
  const requestSweep = Ref.getAndSet(automaticSweepQueued, true).pipe(
    Effect.flatMap((queued) => (queued ? Effect.void : worker.enqueue(undefined))),
  );
  const runNow = Effect.gen(function* () {
    const completion = yield* Deferred.make<StorageCleanupReport, ServerSettingsError>();
    yield* worker.enqueue(completion);
    return yield* Deferred.await(completion);
  });

  const workingCopiesOf = Effect.fn("StorageCleanup.workingCopiesOf")(
    function* (threadIds: ReadonlyArray<ThreadId>) {
      const serverSettings = yield* settingsService.getSettings;
      const roots = yield* managedRoots(serverSettings);
      const scratchRoot = yield* realScratchRoot;
      const { projects, threads } = yield* readThreads();
      const leaving = new Set(threadIds);
      for (const threadId of threadIds)
        for (const child of yield* engine.deletionCascadeIds(threadId)) leaving.add(child);
      const keyOf = (worktreePath: string) =>
        isWslSharePath(worktreePath)
          ? Effect.succeed(pathKey(worktreePath))
          : fs.realPath(path.resolve(worktreePath)).pipe(
              Effect.orElseSucceed(() => path.resolve(worktreePath)),
              Effect.map(pathKey),
            );
      const bound = yield* Effect.forEach(
        threads.filter((thread) => thread.worktreePath !== null),
        (thread) =>
          Effect.map(keyOf(thread.worktreePath!), (key) => ({
            thread,
            key,
            worktreePath: thread.worktreePath!,
          })),
      );
      const staying = bound.filter(({ thread }) => !leaving.has(thread.id));
      const groups = Map.groupBy(
        bound.filter(({ thread }) => leaving.has(thread.id)),
        ({ key }) => key,
      );
      const unsentWork = yield* unsentWorkInspector;
      const keptReason = Effect.fn("StorageCleanup.workingCopyKept")(function* (
        key: string,
        group: typeof bound,
        automatic: boolean,
      ) {
        const { thread, worktreePath: stored } = group[0]!;
        if (isWslSharePath(stored)) return "unchecked" as const;
        const worktreePath = path.resolve(stored);
        const taskFolder = yield* taskFolders.find(worktreePath);
        const folder = taskFolder?.root ?? worktreePath;
        if (yield* isMissing(folder)) return "gone" as const;
        const folderKey = yield* keyOf(folder);
        if (staying.some((other) => other.key === folderKey || inside(folderKey, other.key)))
          return "shared" as const;
        if (yield* containsProjectRoot([folder, folderKey], projects)) return "in-use" as const;
        const scratch =
          thread.branch === null &&
          scratchRoot !== null &&
          pathKey(path.dirname(key)) === pathKey(scratchRoot);
        if (!scratch) {
          if (thread.branch === null) return "unmanaged" as const;
          if (taskFolder === null && (yield* unmanagedReason(roots, worktreePath)) !== null)
            return "unmanaged" as const;
        }
        const project = projects.find(({ id }) => id === thread.projectId);
        if (project === undefined) return "unchecked" as const;
        for (const branch of new Set(group.map((member) => member.thread.branch))) {
          const work = yield* unsentWork({
            worktreePath,
            branch,
            projectId: thread.projectId,
            projectRoot: project.workspaceRoot,
          });
          if (work.reason === null) continue;
          // Cleanup goes through a task folder one repository at a time, so the others may go.
          return taskFolder !== null && automatic ? "unchecked" : worktreeKeptReason(work.reason);
        }
        return null;
      });
      const copies = yield* Effect.forEach(
        groups,
        ([key, group]) => {
          // Each deleted thread's own rules can take the copy.
          const automatic = group.some(
            ({ thread }) => cleanupRules(serverSettings, thread.projectId).worktreeOnDelete,
          );
          return keptReason(key, group, automatic).pipe(
            // Someone waits for this answer, and a host may never give one.
            Effect.timeoutOrElse({
              duration: "20 seconds",
              orElse: () => Effect.succeed("unchecked" as const),
            }),
            Effect.catch((error) =>
              Effect.logWarning("storage cleanup could not check a working copy", { error }).pipe(
                Effect.as("unchecked" as const),
              ),
            ),
            Effect.map((kept) =>
              kept === "gone"
                ? []
                : [
                    {
                      threadIds: group.map(({ thread }) => thread.id),
                      path: group[0]!.worktreePath,
                      automatic,
                      kept,
                    },
                  ],
            ),
          );
        },
        { concurrency: 4 },
      );
      return { copies: copies.flat() };
    },
    Effect.mapError((cause) => new StorageCleanupError({ cause })),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );
  const deleteWorkingCopiesOf = Effect.fn("StorageCleanup.deleteWorkingCopiesOf")(
    function* (threadIds: ReadonlyArray<ThreadId>) {
      const asked = new Set(threadIds);
      // Only a deleted thread's: a later deletion of a live one asks again.
      const deleted = (yield* readDeletedThreads()).filter(({ id }) => asked.has(id));
      if (deleted.length === 0) return;
      for (const { id } of deleted) requestedCopies.add(id);
      yield* saveRequestedCopies;
      yield* requestSweep;
    },
    Effect.mapError((cause) => new StorageCleanupError({ cause })),
  );

  const start = Effect.fn("StorageCleanup.start")(function* () {
    const changes = yield* settingsService.subscribeChanges;
    const events = engine.streamDomainEvents;
    let lastSettings = yield* settingsService.getSettings.pipe(Effect.orDie);
    yield* forkParked(
      requestSweep.pipe(
        Effect.andThen(worker.drain),
        Effect.repeat(Schedule.spaced("1 hour")),
        Effect.asVoid,
      ),
    );
    yield* forkParked(
      Stream.runForEach(changes, (settings) => {
        if (sameCleanupRules(settings, lastSettings)) return Effect.void;
        lastSettings = settings;
        return requestSweep;
      }),
    );
    yield* forkParked(
      Stream.runForEach(events, (event) => {
        if (event.type === "thread.deleted") deletions++;
        else if (
          event.type !== "provider-session.updated" ||
          (event.payload.status !== "stopped" && event.payload.status !== "error")
        )
          return Effect.void;
        else if (!deletedWorktreeWaits && deletions === sweptDeletions) {
          const cwd = pathKey(event.payload.cwd);
          if (
            !keptDeletedWorktrees.some(
              (worktreePath) => pathKey(worktreePath) === cwd || inside(worktreePath, cwd),
            )
          )
            return Effect.void;
        }
        if (event.type === "thread.deleted") return requestSweep;
        if (
          requestedCopies.size === 0 &&
          !anyWorktreePolicy(lastSettings, (rules) => rules.worktreeOnDelete)
        )
          return Effect.void;
        return event.type === "provider-session.updated" && event.payload.status === "error"
          ? providerSessions
              .isLive(event.payload.id)
              .pipe(Effect.flatMap((live) => (live ? Effect.void : requestSweep)))
          : requestSweep;
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Storage cleanup event stream failed", { cause }),
        ),
      ),
    );
  });
  yield* start();
  return StorageCleanup.of({
    runNow,
    latestReport: SubscriptionRef.get(reportRef),
    reports: SubscriptionRef.changes(reportRef),
    drain: worker.drain,
    worktreeStates: SubscriptionRef.changes(stateRef),
    listWorktrees,
    measureFolder,
    previewMergedCleanup,
    workingCopiesOf,
    deleteWorkingCopiesOf,
    unsentWorkInspector,
  });
});

export const layer = Layer.effect(StorageCleanup, make);
