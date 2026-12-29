import {
  CommandId,
  isListedThreadLineage,
  type OrchestrationV2AppThread,
  type OrchestrationProjectShell,
  ProjectId,
  type PullRequestRef,
  type ServerSettings,
  SettledThreadCountError,
  type SettledThreadCountInput,
  ThreadId,
} from "@yunoo/contracts";
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import { makeDrainableWorker } from "@yunoo/shared/DrainableWorker";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import { resolveProjectSettings } from "@yunoo/shared/projectSettings";
import { visibleThreadPullRequests } from "@yunoo/shared/threadPullRequests";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { isBotMainThreadId } from "../bots/BotMainThread.ts";
import * as ServerConfig from "../config.ts";
import * as GitManager from "../git/GitManager.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { forkParked } from "../serverActivation.ts";
import * as Settings from "../serverSettings.ts";
import { normalizeThreadPullRequestKey } from "../sourceControl/threadPullRequests.ts";
import * as StorageCleanup from "../storageCleanup.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as PendingSettleScripts from "./PendingSettleScripts.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import { isSnoozed } from "./ThreadSettlementService.ts";

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;
/** How far the wall clock may drift from the monotonic one between two passes. */
const CLOCK_TOLERANCE_MS = 60 * 1_000;
/**
 * The longest time between the last pass and the first one after a restart that counts as lived.
 * No monotonic clock spans a restart, so a jump shorter than this goes unseen.
 */
const RESTART_GAP_MS = 2 * HOUR_MS;
/** Past the longest delay a thread is due, whatever happened before. */
const FORGET_JUMP_AFTER_MS = 366 * DAY_MS;
/** Deletions in a row before a rest, so that a first pass over months of threads stays unnoticed. */
const BATCH_SIZE = 10;
const COUNT_CONCURRENCY = 6;

export class SettledThreadDeletion extends Context.Service<
  SettledThreadDeletion,
  {
    /** How many threads a delay would delete at once, by the rules that delete them. */
    readonly count: (
      input: SettledThreadCountInput,
    ) => Effect.Effect<{ readonly count: number }, SettledThreadCountError>;
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Deletes what is due, and waits until it is done. */
    readonly sweep: Effect.Effect<void>;
  }
>()("yunoo/orchestration-v2/SettledThreadDeletion") {}

/** The delay for a project's threads, in days. Null deletes none. */
const deleteAfterDays = (settings: ServerSettings, projectId: ProjectId) =>
  resolveProjectSettings(settings, projectId).settings.settledThreadDeleteAfterDays;

/** Whether the project follows the machine's delay, and not one of its own. */
const followsMachine = (settings: ServerSettings, projectId: ProjectId) =>
  settings.projectSettingsOverrides[projectId]?.settledThreadDeleteAfterDays === undefined;

const deletionConfigured = (settings: ServerSettings) =>
  settings.settledThreadDeleteAfterDays !== null ||
  Object.values(settings.projectSettingsOverrides).some(
    (entry) => entry.settledThreadDeleteAfterDays != null,
  );

const deletionSettingsKey = (settings: ServerSettings) =>
  JSON.stringify([
    settings.settledThreadDeleteAfterDays,
    Object.entries(settings.projectSettingsOverrides)
      .flatMap(([projectId, entry]) =>
        entry.settledThreadDeleteAfterDays === undefined
          ? []
          : [[projectId, entry.settledThreadDeleteAfterDays]],
      )
      .sort(([left], [right]) => String(left).localeCompare(String(right))),
  ]);

/**
 * When the thread was really settled. `settledAt` is the last activity for one that settled by
 * itself, which would have it deleted the moment it settles. Without a record of the settling,
 * the last change to the thread is at least as late.
 */
function threadSettledSinceMs(
  thread: Pick<
    OrchestrationV2AppThread,
    "settledOverride" | "settledAt" | "settleRecordedAt" | "updatedAt"
  >,
): number | null {
  if (thread.settledOverride !== "settled" || thread.settledAt === null) return null;
  const settledAtMs = DateTime.toEpochMillis(thread.settledAt);
  const recordedAtMs =
    thread.settleRecordedAt == null ? null : DateTime.toEpochMillis(thread.settleRecordedAt);
  return recordedAtMs !== null && recordedAtMs >= settledAtMs
    ? recordedAtMs
    : Math.max(settledAtMs, DateTime.toEpochMillis(thread.updatedAt));
}

/**
 * Wall time that went by at once: the clock was corrected, or the server was off. Sleep is one on
 * Linux only for sure: elsewhere the monotonic clock can go on during it.
 */
const ClockJump = Schema.Struct({
  /** What the clock said when a pass noticed. */
  atMs: Schema.Number,
  sizeMs: Schema.Number,
});
/** What a pass leaves to the next one, also across a restart. */
const ClockRecord = Schema.Struct({ nowMs: Schema.Number, jumps: Schema.Array(ClockJump) });
type ClockRecord = typeof ClockRecord.Type;
const ClockRecordJson = Schema.fromJsonString(ClockRecord);
const decodeClockRecord = Schema.decodeUnknownEffect(ClockRecordJson);
const encodeClockRecord = Schema.encodeEffect(ClockRecordJson);

/** The time since a date that this machine saw go by. A wrong clock makes every thread look old. */
const livedMsSince = ({ nowMs, jumps }: ClockRecord, sinceMs: number) =>
  jumps.reduce((ms, { atMs, sizeMs }) => (atMs > sinceMs ? ms - sizeMs : ms), nowMs - sinceMs);

/** A clock that goes back takes back the jumps it had made past that time, the latest first. */
function jumpsAfter(
  jumps: ClockRecord["jumps"],
  nowMs: number,
  jumpMs: number,
): ClockRecord["jumps"] {
  if (jumpMs > 0) return [...jumps, { atMs: nowMs, sizeMs: jumpMs }];
  let backMs = -jumpMs;
  return jumps
    .toReversed()
    .flatMap((jump) => {
      if (jump.atMs <= nowMs) return [jump];
      const takenMs = Math.min(jump.sizeMs, backMs);
      backMs -= takenMs;
      return takenMs === jump.sizeMs ? [] : [{ atMs: nowMs, sizeMs: jump.sizeMs - takenMs }];
    })
    .toReversed();
}

/** A thread every rule lets go, as it was when checked. */
interface Deletable {
  readonly threads: ReadonlyArray<OrchestrationV2AppThread>;
  /** Why a working copy may hold work again. It reads the disk only. */
  readonly recheckCopies: Effect.Effect<string | null>;
}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const management = yield* ThreadManagementService.ThreadManagementService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const settingsService = yield* Settings.ServerSettingsService;
  const cleanup = yield* StorageCleanup.StorageCleanup;
  const git = yield* GitManager.GitManager;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const terminals = yield* TerminalManager.TerminalManager;
  const pendingSettleScripts = yield* PendingSettleScripts.PendingSettleScripts;
  const random = yield* SecureRandom.SecureRandom;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const { stateDir } = yield* ServerConfig.ServerConfig;

  /** Settled threads that a list shows. The other rules read each of them. */
  const settledThreads = sql<{
    readonly threadId: string;
    readonly projectId: string;
    readonly settledAt: string;
  }>`
    SELECT thread_id AS "threadId", project_id AS "projectId",
      json_extract(payload_json, '$.settledAt') AS "settledAt"
    FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL AND archived_at IS NULL
      AND json_extract(payload_json, '$.settledOverride') = 'settled'
      AND json_extract(payload_json, '$.settledAt') IS NOT NULL
    ORDER BY "settledAt", thread_id
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) =>
      rows.map((row) => ({
        threadId: ThreadId.make(row.threadId),
        projectId: ProjectId.make(row.projectId),
        settledAtMs: Date.parse(row.settledAt),
      })),
    ),
  );

  /** Threads that something else still counts on, whatever state they are in. */
  const threadsInUse = Effect.gen(function* () {
    const rows = yield* sql<{ readonly threadId: string | null }>`
      SELECT thread_id AS "threadId" FROM automation_tasks
      UNION SELECT pending_outcome_thread_id FROM automation_tasks
      UNION SELECT thread_id FROM scheduled_tasks
      UNION SELECT pending_outcome_thread_id FROM scheduled_tasks
      -- The owner has yet to answer it.
      UNION SELECT thread_id FROM automation_proposals
      UNION SELECT step.thread_id FROM workflow_steps step
        JOIN workflow_runs run ON run.run_id = step.run_id
        WHERE run.ended_at IS NULL
      -- A question between bots: one side waits, and the other still has to answer.
      UNION SELECT from_thread_id FROM bot_messages
        WHERE type != 'reply' AND status NOT IN ('answered', 'dropped')
      UNION SELECT to_thread_id FROM bot_messages
        WHERE type != 'reply' AND status NOT IN ('answered', 'dropped')
    `.pipe(NodeSqliteClient.readOnly);
    const ids = new Set<string>(rows.flatMap(({ threadId }) => threadId ?? []));
    for (const { queue } of yield* projections.getQueuedThreads()) {
      for (const { threadId } of queue.waitsFor) ids.add(threadId);
    }
    for (const task of yield* projections.getOpenRemoteDelegatedTasks) ids.add(task.parentThreadId);
    return ids;
  });

  /** The rules this machine answers by itself. Null: none keeps the thread. */
  const localReason = Effect.fn("SettledThreadDeletion.localReason")(function* (input: {
    readonly thread: OrchestrationV2AppThread | null;
    readonly settings: ServerSettings;
    readonly days: number;
    readonly clock: ClockRecord;
    readonly inUse: ReadonlySet<string>;
    /** It goes with a thread, as its subagent or side chat. */
    readonly nested: boolean;
  }) {
    const { thread, settings, days, clock, inUse, nested } = input;
    if (thread === null || thread.deletedAt !== null) return "it is gone";
    const id = thread.id;
    if (thread.archivedAt !== null) return "it is archived";
    const settledSinceMs = nested ? 0 : threadSettledSinceMs(thread);
    if (settledSinceMs === null || !(nested || isListedThreadLineage(thread.lineage)))
      return "it is not settled";
    if (thread.pinnedAt != null) return "it is pinned";
    if (thread.autoSettleDisabledAt != null) return "it never settles by itself";
    if (isBotMainThreadId(id)) return "it is a bot's main chat";
    if (thread.delegatedFrom != null) return "a thread on another machine opened it";
    if (thread.handoff?.state === "pending" || thread.handoff?.state === "departing")
      return "it is moving to another machine";
    if (inUse.has(id)) return "something else uses it";
    const shell = yield* projections.getThreadShell(id);
    if (shell === null) return "it is gone";
    if (!StorageCleanup.threadIdle(shell, clock.nowMs, settings)) return "it is at work or waits";
    if (shell.hasActionableProposedPlan) return "its plan waits for an answer";
    if (isSnoozed(shell, clock.nowMs)) return "it is snoozed";
    // A clock that was behind dates the settling before what the thread did until then.
    const sinceMs = Math.max(settledSinceMs, StorageCleanup.storageCleanupActivityAt(shell));
    if (livedMsSince(clock, sinceMs) < days * DAY_MS)
      return "it was settled or active too recently";
    if (pendingSettleScripts.has(id)) return "its settle script has not run";
    if (yield* terminals.hasActiveSubprocess({ threadId: id })) return "its terminal is at work";
    if (yield* management.isAtWork(id)) return "it still has work to do";
    return null;
  });

  /** Asks the host. A thread's own links say it all, as they do for settling. */
  const pullRequestReason = Effect.fn("SettledThreadDeletion.pullRequestReason")(function* (
    thread: OrchestrationV2AppThread,
    project: OrchestrationProjectShell,
  ) {
    const open = "its pull request is open";
    const isOpen = (reference: PullRequestRef) =>
      pullRequests
        .summary(reference, { recoverTransientFailure: false })
        .pipe(Effect.map(({ state }) => state === "open"));
    const links = visibleThreadPullRequests(thread.pullRequests ?? []);
    for (const link of links) {
      if (link.snapshot === null) return "its pull request was not read yet";
      if (link.snapshot.state === "open") return open;
      // A merge is final, and a closed one can be opened again.
      if (link.snapshot.state === "merged") continue;
      const { host } = normalizeThreadPullRequestKey(link);
      if (
        yield* isOpen({
          projectId: thread.projectId,
          host,
          repository: link.repository,
          number: link.number,
        })
      )
        return open;
    }
    if (links.length > 0) return null;
    for (const reference of [thread.linkedPullRequest, thread.branchPullRequest]) {
      if (reference == null) continue;
      const { projectId, repository, number } = reference;
      if (yield* isOpen({ projectId, repository, number })) return open;
    }
    if (thread.branch === null) return null;
    // A worktree folder can outlive its .git, and one that cannot be read is asked itself.
    const hasCheckout =
      thread.worktreePath !== null &&
      (yield* fs
        .exists(path.join(thread.worktreePath, ".git"))
        .pipe(Effect.orElseSucceed(() => true)));
    const pullRequest = yield* git
      .branchPullRequest(
        {
          cwd:
            hasCheckout && thread.worktreePath !== null
              ? thread.worktreePath
              : project.workspaceRoot,
          branch: thread.branch,
        },
        { refresh: true },
      )
      .pipe(
        Effect.catchIf(
          (error) => error._tag === "GitCommandError" && error.reason === "not_a_repository",
          () => Effect.succeed(null),
        ),
      );
    return pullRequest?.state === "open" ? open : null;
  });

  const orKept = <A, E, R>(checked: Effect.Effect<A, E, R>, threadId: ThreadId) =>
    checked.pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) =>
          Effect.logDebug("a settled thread could not be checked, so it stays", {
            threadId,
            cause,
          }).pipe(Effect.as({ kept: "it could not be checked" })),
      ),
    );

  /** One round of checks. It keeps what hosts said about commits. */
  const newRound = Effect.gen(function* () {
    const unsentWork = yield* cleanup.unsentWorkInspector;
    const projects = new Map(
      (yield* projectStore.listShells()).map((project) => [project.id, project]),
    );
    /** Any failure keeps the thread: a rule that could not be checked is not one that passed. */
    return Effect.fn("SettledThreadDeletion.check")(function* (
      threadId: ThreadId,
      settings: ServerSettings,
      days: number,
      clock: ClockRecord,
    ) {
      const inUse = yield* threadsInUse;
      const threads: Array<OrchestrationV2AppThread> = [];
      for (const id of [threadId, ...(yield* orchestrator.deletionCascadeIds(threadId))]) {
        const thread = yield* projections.findThread(id);
        const kept = yield* localReason({
          thread,
          settings,
          days,
          clock,
          inUse,
          nested: id !== threadId,
        });
        if (kept !== null || thread === null) return { kept: kept ?? "it is gone" };
        threads.push(thread);
      }
      const copies = new Map<string, StorageCleanup.UnsentWork>();
      for (const thread of threads) {
        const project = projects.get(thread.projectId);
        if (project === undefined) return { kept: "its project is gone" };
        const { worktreePath, branch } = thread;
        const key = `${worktreePath}\0${branch}`;
        if (worktreePath !== null && !copies.has(key)) {
          const work = yield* unsentWork({
            worktreePath,
            branch,
            projectId: project.id,
            projectRoot: project.workspaceRoot,
          });
          if (work.reason !== null) return { kept: `its worktree: ${work.reason}` };
          copies.set(key, work);
        }
        const kept = yield* pullRequestReason(thread, project);
        if (kept !== null) return { kept };
      }
      return {
        threads,
        recheckCopies: Effect.gen(function* () {
          for (const work of copies.values()) {
            const reason = yield* work.recheck;
            if (reason !== null) return reason;
          }
          return null;
        }),
      } satisfies Deletable;
    }, orKept);
  });

  /** Everything that can change is read again, while nothing can write to the thread any more. */
  const isStillDeletable = Effect.fn("SettledThreadDeletion.isStillDeletable")(function* (
    checked: Deletable,
    cascadeIds: ReadonlyArray<ThreadId>,
    clock: ClockRecord,
  ) {
    const [first] = checked.threads;
    if (first === undefined || cascadeIds.length !== checked.threads.length - 1) return false;
    if ((yield* checked.recheckCopies) !== null) return false;
    const settings = yield* settingsService.getSettings;
    const days = deleteAfterDays(settings, first.projectId);
    if (days === null) return false;
    const inUse = yield* threadsInUse;
    for (const before of checked.threads) {
      const nested = before.id !== first.id;
      if (nested && !cascadeIds.includes(before.id)) return false;
      const thread = yield* projections.findThread(before.id);
      if (!Equal.equals(thread?.updatedAt, before.updatedAt)) return false;
      if ((yield* localReason({ thread, settings, days, clock, inUse, nested })) !== null)
        return false;
    }
    return true;
  });

  const deleteIfStillDeletable = Effect.fn("SettledThreadDeletion.delete")(
    function* (threadId: ThreadId, checked: Deletable, clock: ClockRecord) {
      const uuid = yield* random.uuidV4();
      return yield* orchestrator.deleteThreadIf(
        {
          type: "thread.delete",
          commandId: CommandId.make(`server:settled-deletion:${threadId}:${uuid}`),
          threadId,
        },
        (cascadeIds) => isStillDeletable(checked, cascadeIds, clock),
      );
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("a settled thread was not deleted", { threadId, cause }).pipe(
              Effect.as(false),
            ),
        ),
      ),
  );

  const recordPath = path.join(stateDir, "settled-thread-deletion.json");
  /** The last pass of this process, whether or not a delay was set. */
  let last: (ClockRecord & { readonly nowNanos: bigint }) | null = null;

  /** The time now, with the jump since the last pass if there was one. */
  const readClock = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const nowNanos = yield* Clock.monotonicTimeNanos;
    const inProcess = last;
    const before =
      inProcess ??
      (yield* fs.readFileString(recordPath).pipe(
        Effect.flatMap(decodeClockRecord),
        Effect.orElseSucceed(() => null),
      ));
    if (before === null) return { nowMs, nowNanos, jumps: [], hasRecord: false };
    const wallMs = nowMs - before.nowMs;
    const jumpMs =
      inProcess !== null
        ? wallMs - Number(nowNanos - inProcess.nowNanos) / 1e6
        : wallMs >= 0 && wallMs <= RESTART_GAP_MS
          ? 0
          : wallMs;
    const jumps =
      Math.abs(jumpMs) <= CLOCK_TOLERANCE_MS
        ? before.jumps
        : jumpsAfter(before.jumps, nowMs, jumpMs);
    return {
      nowMs,
      nowNanos,
      jumps: jumps.filter(
        ({ atMs }) => livedMsSince({ nowMs, jumps }, atMs) <= FORGET_JUMP_AFTER_MS,
      ),
      hasRecord: true,
    };
  });

  const saveClock = Effect.fn("SettledThreadDeletion.saveClock")(
    function* ({ nowMs, jumps }: ClockRecord) {
      const contents = yield* encodeClockRecord({ nowMs, jumps });
      yield* writeFileStringAtomically({ filePath: recordPath, contents: `${contents}\n` });
    },
    // The next start then finds an older time, and counts more of it as a jump.
    Effect.catch((error) =>
      Effect.logWarning("the time of the pass over settled threads was not saved", { error }),
    ),
  );

  const pass = Effect.fn("SettledThreadDeletion.pass")(function* () {
    // The whole pass goes by this time, so a jump during it changes nothing.
    const clock = yield* readClock;
    last = clock;
    // Also without a delay: the one chosen later is to know of the jumps before.
    yield* saveClock(clock);
    if (!deletionConfigured(yield* settingsService.getSettings)) return;
    if (!clock.hasRecord) {
      yield* Effect.logInfo(
        "no settled thread is deleted yet: the time of the last pass is unknown",
      );
      return;
    }
    const check = yield* newRound;
    let deleted = 0;
    for (const { threadId, projectId, settledAtMs } of yield* settledThreads) {
      // Read again for each thread: turning the setting off stops the pass.
      const settings = yield* settingsService.getSettings;
      const days = deleteAfterDays(settings, projectId);
      if (days === null || !(settledAtMs <= clock.nowMs - days * DAY_MS)) continue;
      const checked = yield* check(threadId, settings, days, clock);
      if ("kept" in checked) {
        yield* Effect.logDebug("a settled thread stays", { threadId, reason: checked.kept });
        continue;
      }
      if (!(yield* deleteIfStillDeletable(threadId, checked, clock))) continue;
      deleted++;
      if (deleted % BATCH_SIZE === 0) yield* Effect.sleep("5 seconds");
    }
    if (deleted > 0) yield* Effect.logInfo("deleted settled threads", { deleted });
  });

  const count: SettledThreadDeletion["Service"]["count"] = Effect.fn("SettledThreadDeletion.count")(
    function* ({ projectId, afterDays }) {
      const settings = yield* settingsService.getSettings;
      const clock = yield* readClock;
      const check = yield* newRound;
      const candidates = (yield* settledThreads).filter(
        (thread) =>
          (projectId === null
            ? followsMachine(settings, thread.projectId)
            : thread.projectId === projectId) &&
          thread.settledAtMs <= clock.nowMs - afterDays * DAY_MS,
      );
      const checked = yield* Effect.forEach(
        candidates,
        ({ threadId }) => check(threadId, settings, afterDays, clock),
        { concurrency: COUNT_CONCURRENCY },
      );
      return { count: checked.filter((verdict) => !("kept" in verdict)).length };
    },
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("settled threads could not be counted", { cause }).pipe(
            Effect.andThen(new SettledThreadCountError()),
          ),
    ),
  );

  const worker = yield* makeDrainableWorker((_: void) => pass());

  const sweep = worker.enqueue(undefined).pipe(Effect.andThen(worker.drain));

  const start = Effect.fn("SettledThreadDeletion.start")(function* () {
    const changes = yield* settingsService.subscribeChanges;
    let lastKey = yield* settingsService.getSettings.pipe(
      Effect.map(deletionSettingsKey),
      Effect.orElseSucceed(() => null),
    );
    yield* forkParked(sweep.pipe(Effect.repeat(Schedule.spaced("1 hour")), Effect.asVoid));
    yield* forkParked(
      Stream.runForEach(changes, (settings) => {
        const key = deletionSettingsKey(settings);
        if (key === lastKey) return Effect.void;
        lastKey = key;
        return worker.enqueue(undefined);
      }),
    );
  });

  return SettledThreadDeletion.of({ count, start, sweep });
});

export const layer = Layer.effect(SettledThreadDeletion, make);
