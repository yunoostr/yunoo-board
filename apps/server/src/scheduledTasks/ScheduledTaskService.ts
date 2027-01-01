import {
  type BotId,
  type CommandId,
  MessageId,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type ProjectId,
  ScheduledTask,
  ScheduledTaskError,
  ScheduledTaskId,
  ThreadId,
  ScheduledTaskWebhookDeliveryId,
  type ScheduledTaskDeleteInput,
  type ScheduledTaskDeleteResult,
  type ScheduledTaskGetWebhookDeliveryInput,
  type ScheduledTaskGetWebhookDeliveryResult,
  type ScheduledTaskListWebhookDeliveriesInput,
  type ScheduledTaskListWebhookDeliveriesResult,
  type ScheduledTaskRotateWebhookTokenInput,
  type ScheduledTaskWebhookDeliveryOutcome,
  type ScheduledTaskWebhookFilter,
  type ScheduledTaskListResult,
  type ScheduledTaskMutationResult,
  type ScheduledTaskRunNowInput,
  type ScheduledTaskRunNowResult,
  type ScheduledTaskSetEnabledInput,
  type ScheduledTaskThreadMode,
  type ScheduledTaskUpsertInput,
  type AutomationGraph,
  managedPolicyDeniedMessage,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  scheduledTaskPromptOf,
  scheduledTaskScheduleOf,
  scheduledTaskThreadMode,
  managedRuntimeModeDenial,
  type SpaceId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { splitsSurrogatePair } from "@yunoo/shared/assistantCitations";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Automations from "../automations/Automations.ts";
import * as TaskRuns from "../automations/TaskRuns.ts";
import {
  type AgentWriter,
  callFireKey,
  leavesThread,
  promptIn,
  type StoredTask,
  TASK_KEY,
  TASK_PAUSED,
  TRIGGER_CHANGED,
  waitingCalls,
} from "../automations/taskStore.ts";
import * as Bots from "../bots/Bots.ts";
import * as Metrics from "../observability/Metrics.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as LogMask from "../observability/LogMask.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { backgroundWorkHoldsCompletion } from "@yunoo/shared/orchestrationV2PendingBackgroundWork";
import { latestRootProviderFailure } from "@yunoo/shared/orchestrationV2ThreadError";
import { currentFixedTimeSlot, isMissedFixedTimeRun, isSameSchedule } from "./Schedule.ts";
import * as taskLaunch from "./taskLaunch.ts";
import {
  decodeRow,
  iso,
  nextRunAt,
  type ScheduledTaskRow,
  taskError,
  WEBHOOK_ROUTE_PREFIX,
} from "./taskRow.ts";
import { isBasedOn, settingsStamp } from "./taskStamp.ts";
import {
  redactHeaders,
  redactQuery,
  renderWebhookPrompt,
  type WebhookRequest,
} from "./webhookTemplate.ts";
import {
  acceptWebhookDedupe,
  acceptImmediateWebhookDedupe,
  releaseWebhookReplay,
  decodePendingTask,
  encodePendingTask,
  decodePendingRequest,
  dedupeError,
} from "./webhookDedupe.ts";
import { describeFailedWebhookFilter, findFailedWebhookFilter } from "./webhookFilter.ts";
import {
  giveBackRateSlot,
  type RateWindow,
  takeRateSlot as takeSlot,
  WEBHOOK_RATE_LIMIT_PER_MINUTE,
} from "./webhookRateLimit.ts";
import { constantTimeEquals, isOlderThan, verifyWebhookSignature } from "./webhookVerification.ts";
import { routineSpan } from "@yunoo/shared/observability";
import { isWebhookKeyTooShort, WEBHOOK_KEY_MIN_LENGTH } from "@yunoo/shared/webhookKey";

export { WEBHOOK_ROUTE_PREFIX };

/** The task a create carrying this idempotency key writes, and rewrites when the key is replayed. */
export const scheduledTaskIdForCommand = (commandId: CommandId) =>
  ScheduledTaskId.make(`scheduled-task:${commandId}`);
const directRunFireKey = (taskId: ScheduledTaskId, startedAt: DateTime.DateTime, trigger: string) =>
  `${taskId}:${DateTime.toEpochMillis(startedAt)}:${trigger}`;
const isScheduledTaskError = Schema.is(ScheduledTaskError);
const isCannotStart = Schema.is(TaskRuns.TaskCannotStartError);
const isNotSent = Schema.is(TaskRuns.TaskNotSentError);
/** How long a task that nothing could start is left alone. */
const PUT_OFF_MS = 60_000;
const PROMPT_TOO_LONG = "The filled-in prompt is too long.";
const CALL_PAUSED = "Its run paused before it sent the prompt.";
/**
 * Where a call is at: it "waits" for its task or for the engine, its run was "sent", or "paused"
 * on a step before the prompt, or it did not start.
 */
type CallState = "failed" | "waits" | "paused" | "sent";
const WEBHOOK_DELIVERY_RETENTION = 50;
const WEBHOOK_DEDUPE_DELIVERY_RETENTION = 20;
const WEBHOOK_FILTERED_DELIVERY_RETENTION = 20;
const WEBHOOK_DEDUPE_LOG_PER_MINUTE = 10;
const WEBHOOK_FILTERED_LOG_PER_MINUTE = 10;
const WEBHOOK_DELIVERY_LOG_BODY_LIMIT = 64 * 1024;
const WEBHOOK_DELIVERY_LOG_PROMPT_LIMIT = 64 * 1024;
const loggedWebhookPrompt = (mask: KnownSecrets.Mask, prompt: string) => {
  const end = mask.cut(prompt, WEBHOOK_DELIVERY_LOG_PROMPT_LIMIT);
  return prompt.slice(0, splitsSurrogatePair(prompt, end) ? end - 1 : end);
};
const WEBHOOK_MAX_QUEUED_PER_TASK = 20;
const LEGACY_DELIVERY_OUTCOMES: ReadonlySet<string> = new Set([
  "accepted",
  "dispatch_failed",
  "rejected_signature",
  "disabled",
  "rate_limited",
  "expired",
]);

class WebhookDeliverySkipped extends Schema.TaggedError<WebhookDeliverySkipped>()(
  "WebhookDeliverySkipped",
  { reason: Schema.String },
) {}

export interface WebhookTriggerRequest extends WebhookRequest {
  readonly hookId: string;
  readonly token: string;
  readonly body: Uint8Array;
}

export type WebhookDeliveryOutcome =
  | "accepted"
  | "duplicate"
  | "coalesced"
  | "prompt_too_long"
  | "queue_full"
  | "rate_limited"
  | "disabled"
  | "rejected_signature"
  | "expired"
  | "filtered"
  | "not_found"
  | "blocked_by_policy"
  | "error";

export type WebhookTriggerResult =
  | {
      readonly _tag: "accepted";
      readonly deliveryId: ScheduledTaskWebhookDeliveryId;
      readonly outcome: "accepted" | "duplicate" | "coalesced" | "prompt_too_long" | "filtered";
    }
  | { readonly _tag: "not_found" }
  | { readonly _tag: "rejected_signature" }
  | { readonly _tag: "disabled" }
  | { readonly _tag: "blocked_by_policy" }
  | {
      readonly _tag: "rate_limited";
      readonly outcome: "rate_limited" | "queue_full";
    }
  | { readonly _tag: "expired" };

const webhookFilters = (filters: ReadonlyArray<ScheduledTaskWebhookFilter> | undefined) =>
  filters?.length ? { filters } : {};

const decodeTaskId = Schema.decodeUnknownOption(ScheduledTaskId);
const HeadersJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const MissingFieldsJson = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeHeadersJson = Schema.decodeUnknownOption(HeadersJson);
const decodeMissingFieldsJson = Schema.decodeUnknownOption(MissingFieldsJson);
const encodeHeadersJson = Schema.encodeSync(HeadersJson);
const encodeMissingFieldsJson = Schema.encodeSync(MissingFieldsJson);

/**
 * Clients that predate thread modes send none, and may send a thread loaded before the first run
 * bound one. An edit keeps the stored mode; binding a thread to a new-thread task continues it.
 */
function resolveThreadMode(
  input: Pick<ScheduledTaskUpsertInput, "threadId" | "threadMode">,
  existing: Pick<ScheduledTask, "threadId" | "threadMode"> | null,
): ScheduledTaskThreadMode {
  if (input.threadMode !== undefined) return input.threadMode;
  const stored = existing === null ? "new_thread" : scheduledTaskThreadMode(existing);
  return stored === "new_thread" && input.threadId != null ? "continue" : stored;
}

interface WebhookDeliveryRow {
  readonly delivery_id: string;
  readonly task_id: string;
  readonly received_at: string;
  readonly method: string;
  readonly query: string;
  readonly headers_json: string;
  readonly body: string;
  readonly body_bytes: number;
  readonly body_truncated: number;
  readonly outcome: string;
  readonly signature_verified: number;
  readonly missing_fields_json: string;
  readonly rendered_prompt: string | null;
  readonly pending_window: number;
  readonly error: string | null;
}

export class ScheduledTaskService extends Context.Service<
  ScheduledTaskService,
  {
    readonly list: () => Effect.Effect<ScheduledTaskListResult, ScheduledTaskError>;
    readonly subscribeList: () => Stream.Stream<ScheduledTaskListResult, ScheduledTaskError>;
    /** `agent` is who saves when that is not the owner: a prompt it changes is its bot's. */
    readonly upsert: (
      input: ScheduledTaskUpsertInput,
      agent?: AgentWriter,
    ) => Effect.Effect<ScheduledTaskMutationResult, ScheduledTaskError>;
    readonly setEnabled: (
      input: ScheduledTaskSetEnabledInput,
    ) => Effect.Effect<ScheduledTaskMutationResult, ScheduledTaskError>;
    /** `keepsAddedSteps` refuses a task its owner added steps to: they are not an agent's to lose. */
    readonly delete: (
      input: ScheduledTaskDeleteInput,
      options?: { readonly keepsAddedSteps: boolean },
    ) => Effect.Effect<ScheduledTaskDeleteResult, ScheduledTaskError>;
    /** Deletes only tasks that still target this thread, including their webhook deliveries. */
    readonly deleteForThread: (threadId: ThreadId) => Effect.Effect<void, ScheduledTaskError>;
    /** Deletes a deleted bot's tasks, including their webhook deliveries. */
    readonly deleteForBot: (botId: BotId) => Effect.Effect<void, ScheduledTaskError>;
    /**
     * Gives the tasks bound to a thread to the thread's new bot, or to none. The bot's task limit
     * counts at creation only, so a switch never fails on it.
     */
    readonly setThreadTasksBot: (input: {
      readonly threadId: ThreadId;
      readonly botId: BotId | null;
    }) => Effect.Effect<void, ScheduledTaskError>;
    /** Points tasks bound to these threads at the project the threads moved to. */
    readonly moveThreadTasks: (input: {
      readonly threadIds: ReadonlyArray<ThreadId>;
      readonly projectId: ProjectId;
    }) => Effect.Effect<void, ScheduledTaskError>;
    /** The dispatched thread, or null if dispatch failed; leaves the task's binding unchanged. */
    readonly runNow: (
      input: ScheduledTaskRunNowInput,
    ) => Effect.Effect<
      ScheduledTaskRunNowResult & { readonly threadId: ThreadId | null },
      ScheduledTaskError
    >;
    /** Starts it as `runNow` does, and gives the run its automation has without waiting for it. */
    readonly startNow: (id: ScheduledTaskId) => Effect.Effect<string, ScheduledTaskError>;
    /** Why the task cannot be turned on; null when it can. */
    readonly turnOnRefusal: (
      id: ScheduledTaskId,
    ) => Effect.Effect<TurnOnRefusal | null, ScheduledTaskError>;
    /** Why the task cannot be what `graph` makes of it; null when it can. */
    readonly publishRefusal: (
      id: ScheduledTaskId,
      graph: AutomationGraph,
    ) => Effect.Effect<TurnOnRefusal | null, ScheduledTaskError>;
    readonly rotateWebhookToken: (
      input: ScheduledTaskRotateWebhookTokenInput,
    ) => Effect.Effect<ScheduledTaskMutationResult, ScheduledTaskError>;
    readonly listWebhookDeliveries: (
      input: ScheduledTaskListWebhookDeliveriesInput,
    ) => Effect.Effect<ScheduledTaskListWebhookDeliveriesResult, ScheduledTaskError>;
    readonly getWebhookDelivery: (
      input: ScheduledTaskGetWebhookDeliveryInput,
    ) => Effect.Effect<ScheduledTaskGetWebhookDeliveryResult, ScheduledTaskError>;
    /** Verifies, logs and dispatches; returns after logging while the run continues in the background. */
    readonly triggerWebhook: (
      request: WebhookTriggerRequest,
    ) => Effect.Effect<WebhookTriggerResult, ScheduledTaskError>;
  }
>()("yunoo/scheduledTasks/ScheduledTaskService") {}

const RUN_OUTCOME_WAIT_MS = 24 * 60 * 60 * 1_000;
const HELD_OCCURRENCE_ERROR =
  "A previous occurrence is held in the thread queue. Resume or remove it to run this task again.";
const MISSED_ERROR = "Missed a scheduled run because the server was not running at that time.";
const UNSUCCESSFUL_RUN_ERRORS = {
  failed: "The run failed.",
  interrupted: "The run was stopped.",
  cancelled: "The run was cancelled.",
  rolled_back: "The run was rolled back.",
} as const;
const localNow = DateTime.withCurrentZoneLocal(DateTime.nowInCurrentZone);

/**
 * Next run after a run that started at `lastRunAt`. A one-time task counts from that
 * start, so a manual run that began before its time does not use it up. The others
 * never count from before it: a wall clock that steps back mid-run (WSL2 does) would
 * otherwise hand out the slot that just fired again.
 */
function nextRunAfterRun(
  task: Pick<ScheduledTask, "enabled" | "schedule" | "lastRunAt">,
  now: DateTime.Zoned,
): string | null {
  const startedAt = task.lastRunAt === null ? Option.none() : DateTime.make(task.lastRunAt);
  if (Option.isNone(startedAt)) return nextRunAt(task, now);
  return nextRunAt(
    task,
    task.schedule.type === "once"
      ? startedAt.value
      : DateTime.max(DateTime.setZone(startedAt.value, now.zone), now),
  );
}

/** Why a task cannot be turned on, in English and as data for a client to say in its language. */
export interface TurnOnRefusal {
  /**
   * `policy`: its calls are not allowed. `access`: its access is not. `past`: its time is over.
   * `address`: calls start it and it has no address, or no key to check them with. `tooOften`: it
   * would start more than once a minute.
   */
  readonly why: "policy" | "access" | "past" | "address" | "tooOften";
  readonly message: string;
}
const PAST_ONCE = "The run time has passed. Pick a time in the future.";

/** An enabled one-time task with a past time would never run, so saving it is an error. */
function requireFutureOnce(
  task: Pick<ScheduledTask, "enabled" | "schedule">,
  now: DateTime.DateTime,
  taskId: ScheduledTaskId,
) {
  return task.enabled && task.schedule.type === "once" && nextRunAt(task, now) === null
    ? taskError(PAST_ONCE, { taskId })
    : Effect.void;
}

/** A task, and what holds it. */
interface HeldTask {
  readonly task: ScheduledTask;
  readonly stored: StoredTask;
}
const decodeHeld = Effect.fnUntraced(function* (stored: StoredTask) {
  const task = yield* decodeRow(stored.row);
  return {
    task: stored.addedSteps === 0 ? task : { ...task, addedSteps: stored.addedSteps },
    stored,
  } satisfies HeldTask;
});

/** The task as it is shown: a time it missed is said in place of how the run before it went. */
const shownTask = ({ stored, task }: HeldTask): ScheduledTask => ({
  ...task,
  settingsStamp: settingsStamp(stored.row),
  ...(stored.missedWhileOff
    ? { lastRunStatus: "failed", lastRunError: MISSED_ERROR, missedWhileOff: true }
    : {}),
});

const changedSince = (taskId: ScheduledTaskId) =>
  taskError("This task changed since it was read. Read it again, then change it.", {
    taskId,
    reason: "changed",
  });

/** `row` as `task` has it, for what a person can change of it. */
const withTask = (
  task: ScheduledTask,
): Omit<ScheduledTaskRow, "created_by" | "creation_source" | "created_at" | RunColumn> => ({
  task_id: task.id,
  title: task.title,
  prompt: task.prompt,
  enabled: task.enabled ? 1 : 0,
  schedule_json: JSON.stringify(task.schedule),
  project_id: task.projectId,
  thread_id: task.threadId,
  thread_mode: scheduledTaskThreadMode(task),
  bot_id: task.botId ?? null,
  workspace_strategy_json: JSON.stringify(task.workspaceStrategy),
  model_selection_json: JSON.stringify(task.modelSelection),
  runtime_mode: task.runtimeMode,
  interaction_mode: task.interactionMode,
  updated_at: task.updatedAt,
  next_run_at: task.nextRunAt,
});
type RunColumn =
  | "last_run_at"
  | "last_run_status"
  | "last_run_error"
  | "run_count"
  | "last_run_webhook_delivery_id"
  | "pending_outcome_thread_id"
  | "pending_outcome_message_id"
  | "webhook_token"
  | "webhook_secret";

export const layer = Layer.effect(
  ScheduledTaskService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const random = yield* SecureRandom.SecureRandom;
    const digest = yield* Digest.Digest;
    const mac = yield* Mac.Mac;
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const secrets = yield* KnownSecrets.mask;
    const refreshLogMask = yield* LogMask.refresh;
    const serviceScope = yield* Effect.scope;
    const secretRequests = yield* SecretRequests.SecretRequests;
    const scheduler = yield* Scheduler.Scheduler;
    const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
    // Optional like in RuntimePolicy: without bots on this server, no bot can be named.
    const bots = yield* Effect.serviceOption(Bots.Bots);
    const { resolveWorkspaceStrategy } = yield* taskLaunch.make;
    const automations = yield* Automations.Automations;
    const { tasks } = automations;
    const runs = yield* TaskRuns.TaskRuns;
    const webhookPolicyOrganization = ManagedPolicy.deniedBy(managedPolicy, "webhookTasks");
    // Existing webhook tasks stay stored but report why they do not run.
    const webhookPolicyBlock =
      webhookPolicyOrganization === undefined
        ? undefined
        : managedPolicyDeniedMessage(webhookPolicyOrganization, "webhook tasks");
    const withPolicy = (task: ScheduledTask): ScheduledTask =>
      webhookPolicyBlock !== undefined && task.schedule.type === "webhook"
        ? { ...task, blockedByPolicy: webhookPolicyBlock }
        : task;
    const webhookPermits = yield* Ref.make<ReadonlyMap<ScheduledTaskId, Semaphore.Semaphore>>(
      new Map(),
    );
    const webhookRateWindows = yield* Ref.make<ReadonlyMap<ScheduledTaskId, RateWindow>>(new Map());
    const webhookRejectedRateWindows = yield* Ref.make<ReadonlyMap<ScheduledTaskId, RateWindow>>(
      new Map(),
    );
    const webhookCoalescedRateWindows = yield* Ref.make<ReadonlyMap<ScheduledTaskId, RateWindow>>(
      new Map(),
    );
    // Signed or not: each of them is written down, and none takes a place of those that start.
    const webhookTooLongRateWindows = yield* Ref.make<ReadonlyMap<ScheduledTaskId, RateWindow>>(
      new Map(),
    );
    const webhookDedupeLogWindows = yield* Ref.make<
      ReadonlyMap<ScheduledTaskId, ReadonlyArray<number>>
    >(new Map());
    /** Until when each task that nothing could start is left alone, so it holds up no other. */
    const putOffUntil = new Map<string, number>();
    const pendingInFlight = yield* Ref.make<ReadonlySet<string>>(new Set());
    const webhookFilteredLogWindows = yield* Ref.make<
      ReadonlyMap<ScheduledTaskId, ReadonlyArray<number>>
    >(new Map());
    const activeRuns = yield* Ref.make<ReadonlySet<ScheduledTaskId>>(new Set());
    // Notifications re-emit the full list; slow subscribers need only the newest dirty signal.
    const changesPubSub = yield* PubSub.sliding<void>(1);
    const dueTasks = DueHint.make();
    const pendingWebhooks = DueHint.make();
    // Every write that can change a next run, enabled or run state notifies.
    const notifyChanged = dueTasks.invalidate.pipe(
      Effect.andThen(PubSub.publish(changesPubSub, undefined)),
      Effect.asVoid,
    );

    const webhookPermit = Effect.fn("ScheduledTaskService.webhookPermit")(function* (
      id: ScheduledTaskId,
    ) {
      const existing = (yield* Ref.get(webhookPermits)).get(id);
      if (existing !== undefined) return existing;
      const created = yield* Semaphore.make(1);
      return yield* Ref.modify(webhookPermits, (permits) => {
        const raced = permits.get(id);
        return raced === undefined
          ? [created, new Map(permits).set(id, created)]
          : [raced, permits];
      });
    });

    /** A task for whoever asked: its last error may be older than a secret known now. */
    const shownBy =
      (mask: KnownSecrets.Mask) =>
      (task: ScheduledTask): ScheduledTask => ({
        ...task,
        lastRunError: mask.json(task.lastRunError),
      });
    const shown = (task: ScheduledTask) => Effect.map(secrets, (mask) => shownBy(mask)(task));

    const listTasks = Effect.fn("ScheduledTaskService.listTasks")(function* () {
      const mask = yield* secrets;
      return yield* Effect.forEach(
        yield* tasks.all,
        (stored) =>
          decodeHeld(stored).pipe(
            Effect.map((held) => shownBy(mask)(withPolicy(shownTask(held)))),
            Effect.asSome,
            // One an older version stored as this one cannot read keeps none of the others away.
            Effect.catch((cause) =>
              Effect.as(
                Effect.logWarning("Skipping undecodable schedule task", {
                  taskId: stored.row.task_id,
                  cause,
                }),
                Option.none(),
              ),
            ),
          ),
        { concurrency: 1 },
      ).pipe(Effect.map((found) => found.flatMap(Option.toArray)));
    });

    const findStored = (id: ScheduledTaskId) =>
      tasks
        .get(id)
        .pipe(
          Effect.mapError((cause) =>
            taskError("Could not load schedule task.", { taskId: id, cause }),
          ),
        );
    const findHeld = Effect.fn("ScheduledTaskService.findHeld")(function* (id: ScheduledTaskId) {
      const stored = yield* findStored(id);
      if (stored === undefined) return null;
      const held = yield* decodeHeld(stored);
      return { ...held, task: withPolicy(shownTask(held)) };
    });
    const findTask = (id: ScheduledTaskId) =>
      Effect.map(findHeld(id), (held) => held?.task ?? null);

    /** Changes a stored task, unless `next` leaves it; says whether it did. */
    const changeRow = (id: string, next: (row: ScheduledTaskRow) => ScheduledTaskRow | undefined) =>
      Effect.map(
        tasks.change(id, (stored) =>
          Effect.succeed(stored === undefined ? undefined : next(stored.row)),
        ),
        ({ isWritten }) => isWritten,
      );

    const findWebhookCredentials = (id: ScheduledTaskId) =>
      Effect.map(findStored(id), (stored) =>
        stored === undefined
          ? null
          : { token: stored.row.webhook_token, secret: stored.row.webhook_secret },
      );

    const newWebhookToken = random.randomBytes(32).pipe(
      Effect.map((bytes) => Buffer.from(bytes).toString("base64url")),
      Effect.mapError((cause) => taskError("Could not generate webhook token.", { cause })),
    );

    const loadTask = Effect.fn("ScheduledTaskService.loadTask")(function* (id: ScheduledTaskId) {
      const task = yield* findTask(id);
      if (task === null) {
        return yield* taskError("Schedule task not found.", { taskId: id });
      }
      return task;
    });

    // Run transitions own run-state columns; settings saves must not overwrite them.
    // Check existence in the write so edits cannot undo concurrent deletion.
    const saveTask = (
      task: ScheduledTask,
      requireExisting: boolean,
      /** The schedule this save read, when it left the schedule unchanged. */
      keptSchedule: ScheduledTask["schedule"] | null,
      /** The thread this save unbinds; any other stored thread is kept. */
      unboundThreadId: ThreadId | null,
      /** The save omitted the bot, so the stored one is kept, even one set since it was read. */
      keepBot: boolean,
      /** What the save started from; undefined saves over whatever is there. */
      base: { readonly stamp: string; readonly keepsThread: boolean } | undefined,
      webhook: {
        readonly token: string | null;
        readonly secret: string | null;
        readonly secretChanged: boolean;
      },
      /** How many waiting calls the person agreed to lose; undefined when they were not asked. */
      agreedDroppedCalls: number | undefined,
      agent: AgentWriter | undefined,
      spaceId: SpaceId | undefined,
    ) => {
      // Read in the save's own transaction: no call comes between.
      const requireAgreed = Effect.gen(function* () {
        if (agreedDroppedCalls === undefined) return;
        const [waiting] = yield* sql<{ readonly count: number }>`
          SELECT ${waitingCalls(sql, sql`${task.id}`)} AS count
        `;
        if ((waiting?.count ?? 0) <= agreedDroppedCalls) return;
        return yield* new ScheduledTaskError({
          message: "Calls that wait to start this task would be dropped.",
          taskId: task.id,
          reason: "dropsCalls",
          waitingCalls: waiting!.count,
        });
      });
      return tasks
        .change(
          task.id,
          (stored) => {
            const known = stored?.row;
            if (known === undefined) {
              if (requireExisting) return Effect.undefined;
              return Effect.gen(function* () {
                const now = yield* localNow;
                // Deleted since it was read: the time it had may be over for the one made now.
                yield* requireFutureOnce(task, now, task.id);
                return {
                  ...withTask(task),
                  created_by: task.createdBy,
                  creation_source: task.creationSource,
                  // Deleted since it was read, it is another task: none of its runs are this one's.
                  created_at: task.updatedAt,
                  last_run_at: null,
                  last_run_status: "never",
                  last_run_error: null,
                  run_count: 0,
                  last_run_webhook_delivery_id: null,
                  pending_outcome_thread_id: null,
                  pending_outcome_message_id: null,
                  webhook_token: webhook.token,
                  webhook_secret: webhook.secret,
                  next_run_at: nextRunAt(task, now),
                };
              });
            }
            const saved = withTask(task);
            const isScheduleKept =
              keptSchedule !== null &&
              (known.schedule_json === saved.schedule_json ||
                known.schedule_json === JSON.stringify(keptSchedule)) &&
              known.enabled === saved.enabled;
            const next: ScheduledTaskRow = {
              ...known,
              ...saved,
              // A first run may bind the thread while this save is in flight, so a save
              // without a thread keeps any thread but the one it unbinds.
              thread_id:
                saved.thread_mode === "new_thread"
                  ? null
                  : saved.project_id !== known.project_id
                    ? saved.thread_id
                    : (saved.thread_id ??
                      (known.thread_id === unboundThreadId ? null : known.thread_id)),
              bot_id: keepBot ? known.bot_id : saved.bot_id,
              // Keep a next run that a finishing run moved during this save, unless
              // another edit changed the schedule or enabled state meanwhile.
              next_run_at: isScheduleKept ? known.next_run_at : saved.next_run_at,
              // Only rotate changes a live token, so a save racing a rotation
              // cannot bring the old URL back.
              webhook_token: webhook.token === null ? null : (known.webhook_token ?? webhook.token),
              webhook_secret: webhook.secretChanged ? webhook.secret : known.webhook_secret,
            };
            // Sent again because its answer was lost, a save finds what it wrote: it undoes nothing.
            return base === undefined ||
              isBasedOn(base.stamp, known, base.keepsThread) ||
              settingsStamp(next) === settingsStamp(known)
              ? Effect.as(webhook.token === null ? requireAgreed : Effect.void, next)
              : changedSince(task.id);
          },
          agent,
          spaceId,
        )
        .pipe(
          Effect.mapError((cause) =>
            isScheduledTaskError(cause)
              ? cause
              : taskError("Could not save schedule task.", { taskId: task.id, cause }),
          ),
          Effect.flatMap(({ isWritten }) =>
            isWritten ? refreshLogMask : taskError("Schedule task not found.", { taskId: task.id }),
          ),
        );
    };

    /** Deletes the tasks `isGone` finds, once nothing of them runs any more. */
    const removeTasks = Effect.fnUntraced(function* (
      isGone: (row: ScheduledTaskRow, addedSteps: number) => boolean,
    ) {
      const isTaskGone = ({ addedSteps, row }: StoredTask) => isGone(row, addedSteps);
      for (const { automationId } of (yield* tasks.all).filter(isTaskGone)) {
        yield* runs.stop(automationId);
      }
      return yield* tasks.remove(isTaskGone);
    });

    const markRunning = (id: ScheduledTaskId, startedAtIso: string, webhookDeliveryId?: string) =>
      changeRow(id, (row) => ({
        ...row,
        updated_at: startedAtIso,
        last_run_at: startedAtIso,
        last_run_webhook_delivery_id: webhookDeliveryId ?? null,
        last_run_status: "running",
        last_run_error: null,
        pending_outcome_thread_id: null,
        pending_outcome_message_id: null,
      })).pipe(
        Effect.mapError((cause) =>
          taskError("Could not mark schedule task as running.", { taskId: id, cause }),
        ),
        Effect.flatMap((isWritten) =>
          isWritten ? Effect.void : taskError("Schedule task not found.", { taskId: id }),
        ),
      );

    const markCompleted = (input: {
      readonly id: ScheduledTaskId;
      readonly completedAtIso: string;
      readonly nextRunAtIso: string | null;
      readonly status: "succeeded" | "failed";
      readonly error: string | null;
      readonly startedAtIso: string;
      readonly isCounted: boolean;
      readonly pendingOutcome: {
        readonly threadId: ThreadId;
        readonly messageId: MessageId;
      } | null;
    }) =>
      changeRow(input.id, (row) =>
        row.last_run_status !== "running" || row.last_run_at !== input.startedAtIso
          ? undefined
          : {
              ...row,
              updated_at: input.completedAtIso,
              next_run_at: input.nextRunAtIso,
              last_run_status: input.status,
              last_run_error: input.error,
              pending_outcome_thread_id: input.pendingOutcome?.threadId ?? null,
              pending_outcome_message_id: input.pendingOutcome?.messageId ?? null,
              run_count: row.run_count + (input.isCounted ? 1 : 0),
            },
      ).pipe(
        Effect.mapError((cause) =>
          taskError("Could not record schedule task run.", { taskId: input.id, cause }),
        ),
      );

    /** A coalesced call whose run was under way: it is counted once, when that run is done. */
    const isPendingRunning = (deliveryId: string | null) =>
      sql`
        SELECT 1 FROM scheduled_task_webhook_pending
        WHERE delivery_id = ${deliveryId} AND state = 'running'
      `.pipe(Effect.map((rows) => rows.length > 0));

    // A failure between markRunning and markCompleted must still write a terminal record:
    // runDueTasks skips 'running' rows forever, and the dispatch may already have gone out,
    // so next_run_at must advance. Pending webhook attempts count only with their completion.
    const releaseStuckRun = Effect.fn("ScheduledTaskService.releaseStuckRun")(
      function* (
        task: ScheduledTask,
        startedAtIso: string,
        message: string,
        pendingDeliveryId?: string,
      ) {
        const now = yield* localNow;
        const isPending = yield* isPendingRunning(pendingDeliveryId ?? null);
        yield* changeRow(task.id, (row) =>
          row.last_run_status !== "running"
            ? undefined
            : {
                ...row,
                last_run_status: "failed",
                last_run_error: message,
                next_run_at: nextRunAfterRun(
                  { ...task, enabled: row.enabled === 1, lastRunAt: startedAtIso },
                  now,
                ),
                updated_at: iso(now),
                run_count: row.run_count + (isPending ? 0 : 1),
              },
        );
        yield* notifyChanged;
      },
      (effect, task, _startedAtIso, _message, _pendingDeliveryId) =>
        effect.pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not release stuck schedule task run", {
              taskId: task.id,
              cause,
            }),
          ),
        ),
    );

    // Reads only queued runs (and, for fresh-session tasks, any runs awaiting background work)
    // plus their messages, so the cost per due interval stays bounded regardless of run history.
    const unfinishedOccurrence = Effect.fn("ScheduledTaskService.unfinishedOccurrence")(function* (
      taskId: ScheduledTaskId,
      threadId: ThreadId,
      freshSession: boolean,
    ) {
      const { runs: queuedRuns, providerThreads } = freshSession
        ? yield* threadManagement.getThreadRecords(threadId, ["runs", "providerThreads"], {
            runStatuses: ["queued"],
            providerThreadsWithPendingBackgroundTasksOnly: true,
          })
        : {
            ...(yield* threadManagement.getThreadRecords(threadId, ["runs"], {
              runStatuses: ["queued"],
            })),
            providerThreads: [],
          };
      const queued = queuedRuns.filter((run) => run.status === "queued");
      // A fresh session leaves the previous one alive, so an occurrence still waiting on its
      // background work would resume beside the next one.
      const awaitingRunIds = new Set(
        freshSession
          ? providerThreads.flatMap((providerThread) =>
              (providerThread.pendingBackgroundTasks ?? []).flatMap((task) =>
                task.runId !== undefined && backgroundWorkHoldsCompletion([task])
                  ? [task.runId]
                  : [],
              ),
            )
          : [],
      );
      const awaiting =
        awaitingRunIds.size === 0
          ? []
          : (yield* threadManagement.getThreadRecords(threadId, ["runs"], {
              runIds: [...awaitingRunIds],
            })).runs.filter((run) => awaitingRunIds.has(run.id));
      if (queued.length === 0 && awaiting.length === 0) return null;
      const candidateMessageIds = new Set([...queued, ...awaiting].map((run) => run.userMessageId));
      const { messages } = yield* threadManagement.getThreadRecords(threadId, ["messages"], {
        messageIds: [...candidateMessageIds],
      });
      const taskMessageIds = new Set(
        messages
          .filter((message) => message.scheduledTaskId === taskId)
          .map((message) => message.id),
      );
      const occurrences = queued.filter((run) => taskMessageIds.has(run.userMessageId));
      return occurrences.some((run) => run.queueHeld === true)
        ? "held"
        : occurrences.length > 0
          ? "queued"
          : awaiting.some((run) => taskMessageIds.has(run.userMessageId))
            ? "awaiting"
            : null;
    });

    // A dispatch is recorded once accepted; the turn can still fail, so follow it (from the
    // pending_outcome columns again after a restart). A one-time task whose turn completed at
    // or after its runAt is spent, so it is removed; its thread stays. A paused task always
    // has a NULL next_run_at, so that alone proves nothing.
    const recordRunOutcome = Effect.fn("ScheduledTaskService.recordRunOutcome")(function* (
      taskId: ScheduledTaskId,
      startedAtIso: string,
      threadId: ThreadId,
      messageId: MessageId,
    ) {
      const finished = changeRow(taskId, (row) =>
        row.pending_outcome_message_id === messageId
          ? { ...row, pending_outcome_thread_id: null, pending_outcome_message_id: null }
          : undefined,
      );
      const shell = yield* threadManagement.getThreadShell(threadId);
      if (shell === null) return yield* finished;
      const thread = { projectId: shell.projectId, threadId };
      const {
        runs: [dispatched],
      } = yield* threadManagement.getProjectThreadRecords(thread, ["runs"], {
        scheduledRunMessageId: messageId,
      });
      if (dispatched === undefined) return yield* finished;
      const { run } = yield* threadManagement.waitForThread({
        ...thread,
        runId: dispatched.id,
        timeoutMs: RUN_OUTCOME_WAIT_MS,
      });
      if (run === null) return yield* finished;
      if (!ThreadManagementService.isTerminalRunStatus(run.status)) return;
      const isHeldWarning = (row: ScheduledTaskRow) =>
        row.last_run_status === "failed" && row.last_run_error === HELD_OCCURRENCE_ERROR;
      const clearHeldWarning = () =>
        changeRow(taskId, (row) =>
          row.last_run_at === startedAtIso && isHeldWarning(row)
            ? { ...row, last_run_status: "succeeded", last_run_error: null }
            : undefined,
        );
      if (run.status === "completed") {
        const cleared = yield* clearHeldWarning();
        // One its owner added steps to stays, with what they made of it.
        const spent = yield* findHeld(taskId);
        const isSpent =
          spent !== null &&
          spent.stored.addedSteps === 0 &&
          spent.task.schedule.type === "once" &&
          spent.task.lastRunAt !== null &&
          Date.parse(spent.task.lastRunAt) >= Date.parse(spent.task.schedule.runAt);
        const removed = isSpent
          ? yield* tasks.remove(
              ({ addedSteps, row }) =>
                row.task_id === taskId &&
                addedSteps === 0 &&
                row.schedule_json === spent.stored.row.schedule_json &&
                row.last_run_at === startedAtIso &&
                row.last_run_status === "succeeded" &&
                row.next_run_at === null,
            )
          : [];
        if (cleared || removed.length > 0) yield* notifyChanged;
        return yield* finished;
      }
      // Only the run's failed errors feed latestRootProviderFailure; a long-lived task
      // thread holds tens of thousands of items.
      const { turnItems, messages } = yield* threadManagement.getProjectThreadRecords(
        thread,
        ["turnItems", "messages"],
        {
          messageIds: [messageId],
          turnItemRunId: run.id,
          turnItemTypes: ["error"],
          turnItemStatuses: ["failed"],
        },
      );
      // A queued message promoted to a steer cancels its run and joins the active one.
      const dispatchedMessage = messages.find((message) => message.id === messageId);
      if (run.status === "cancelled" && dispatchedMessage?.runId !== run.id) {
        if (dispatchedMessage?.runId != null) {
          if (yield* clearHeldWarning()) yield* notifyChanged;
        }
        return yield* finished;
      }
      const error =
        latestRootProviderFailure(run, turnItems)?.message ?? UNSUCCESSFUL_RUN_ERRORS[run.status];
      const isUpdated = yield* changeRow(taskId, (row) =>
        row.last_run_at === startedAtIso &&
        (row.last_run_status === "succeeded" || isHeldWarning(row))
          ? { ...row, last_run_status: "failed", last_run_error: error }
          : undefined,
      );
      if (isUpdated) yield* notifyChanged;
      yield* finished;
    });

    const watchRunOutcome = (
      taskId: ScheduledTaskId,
      startedAtIso: string,
      threadId: ThreadId,
      messageId: MessageId,
    ) =>
      recordRunOutcome(taskId, startedAtIso, threadId, messageId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not record scheduled run outcome", { taskId, cause }),
        ),
        Effect.forkIn(serviceScope),
        Effect.asVoid,
      );

    /** Does `work` as the one run of the task, or `busy` while it has another. */
    const occupying = <A, E, B, F>(
      id: ScheduledTaskId,
      work: Effect.Effect<A, E>,
      busy: Effect.Effect<B, F>,
    ) =>
      // Reserve and release as one bracket so an interrupt cannot leave the task marked busy.
      Effect.acquireUseRelease(
        Ref.modify(activeRuns, (active) => {
          if (active.has(id)) return [false, active] as const;
          const next = new Set(active);
          next.add(id);
          return [true, next] as const;
        }),
        (reserved): Effect.Effect<A | B, E | F> => (reserved ? work : busy),
        (reserved) =>
          reserved
            ? Ref.update(activeRuns, (active) => {
                const next = new Set(active);
                next.delete(id);
                return next;
              })
            : Effect.void,
      );

    interface StartedRun {
      readonly task: ScheduledTask;
      readonly startedAtIso: string;
      readonly fireKey: string;
      readonly deliveryId?: string;
    }
    /** Writes down how a run went: the thread its prompt was sent to, or why it was not. */
    const recordRun = Effect.fn("ScheduledTaskService.recordRun")(function* (
      { task, startedAtIso, fireKey, deliveryId }: StartedRun,
      result: Exit.Exit<
        ThreadId | null,
        TaskRuns.TaskNotSentError | TaskRuns.TaskCannotStartError | TaskRuns.TaskPausedError
      >,
      isScheduled = false,
    ) {
      const failure = result._tag === "Failure" ? Cause.squash(result.cause) : undefined;
      const completedAt = yield* localNow;
      const lastRunStatus = failure === undefined ? ("succeeded" as const) : ("failed" as const);
      const lastRunError =
        failure === undefined ? null : (yield* secrets).text(taskLaunch.errorMessage(failure));
      const threadId = result._tag === "Success" ? result.value : null;
      // Nothing took it, so its time or its call is still to come: it is tried again until
      // something does.
      const isPutOff = (isScheduled || deliveryId !== undefined) && isCannotStart(failure);
      if (isPutOff) {
        putOffUntil.set(task.id, DateTime.toEpochMillis(completedAt) + PUT_OFF_MS);
      }
      const isPaused = isNotSent(failure) && failure.isPaused === true;
      // One whose run a person can make go on is done with, as one that was sent.
      const callState =
        failure === undefined || isPaused ? "completed" : isPutOff ? "dispatching" : "failed";
      const messageId = MessageId.make(`scheduled-task-message:${fireKey}`);
      // One transaction, so an edit cannot land between reading the schedule and
      // writing the next run computed from it.
      const record = Effect.gen(function* () {
        const held = yield* findHeld(task.id);
        const current = held?.task ?? null;
        const scheduleSource = current ?? task;
        // Calls stopped starting it while nothing took this one: kept, it would be put aside at the
        // next look without a word, or go once calls start it again.
        const isDropped =
          isPutOff &&
          deliveryId !== undefined &&
          current !== null &&
          current.createdAt === task.createdAt &&
          current.schedule.type !== "webhook";
        const completed: ScheduledTask = {
          ...scheduleSource,
          updatedAt: iso(completedAt),
          lastRunAt: startedAtIso,
          nextRunAt: isPutOff
            ? scheduleSource.nextRunAt
            : nextRunAfterRun({ ...scheduleSource, lastRunAt: startedAtIso }, completedAt),
          lastRunStatus,
          lastRunError: isDropped ? TRIGGER_CHANGED : lastRunError,
          runCount: scheduleSource.runCount + (isPutOff ? 0 : 1),
        };
        if (held === null || current === null) return { recorded: completed, written: false };
        // startedAtIso in the guard ensures this writes only to the row this
        // run marked as running — a task deleted mid-run and recreated with
        // the same id (idempotent commandId replay) must not be stamped.
        const completion = markCompleted({
          id: task.id,
          completedAtIso: completed.updatedAt,
          nextRunAtIso: completed.nextRunAt,
          status: lastRunStatus,
          error: completed.lastRunError,
          startedAtIso,
          isCounted: !isPutOff,
          pendingOutcome: threadId === null ? null : { threadId, messageId },
        });
        let written = false;
        if (deliveryId === undefined) written = yield* completion;
        else if (isDropped) {
          yield* tasks.dropCall(held.stored.automationId, deliveryId, completed.updatedAt);
          written = yield* completion;
        } else {
          const pending =
            yield* sql`SELECT 1 FROM scheduled_task_webhook_pending WHERE delivery_id = ${deliveryId}`;
          if (pending.length === 0) written = yield* completion;
          else {
            const counted =
              yield* sql`UPDATE scheduled_task_webhook_pending SET state = ${callState}
                WHERE delivery_id = ${deliveryId} AND state NOT IN ('completed', 'failed') RETURNING delivery_id`;
            if (counted.length > 0) written = yield* completion;
          }
          // Said as its call is done with: a server cut after that never looks at it again.
          if (isPaused) yield* noteDeliveryFailed(deliveryId, CALL_PAUSED);
        }
        // A row recreated mid-run is not this run's, so report what is stored.
        return { recorded: written ? completed : current, written };
      });
      const { recorded, written } = yield* sql
        .withTransaction(record)
        .pipe(
          Effect.mapError((cause) =>
            isScheduledTaskError(cause)
              ? cause
              : taskError(
                  deliveryId === undefined
                    ? "Could not record schedule task run."
                    : "Could not record webhook completion.",
                  { taskId: task.id, cause },
                ),
          ),
        );
      if (written) {
        // Told again once it is stored: those who heard of it inside read what was there before.
        yield* automations.touched;
        yield* notifyChanged;
      }
      if (written && threadId !== null) {
        yield* watchRunOutcome(task.id, startedAtIso, threadId, messageId);
      }
      // The stored row can belong to a replacement, so report this dispatch separately.
      return { task: recorded, threadId, dispatchFailed: failure !== undefined };
    });

    const runTask = Effect.fn("ScheduledTaskService.runTask")(function* (
      task: ScheduledTask,
      trigger: "scheduled" | "manual" | "webhook",
      webhook?: {
        readonly deliveryId: string;
        readonly prompt: string;
        readonly state: Ref.Ref<CallState>;
      },
      slot?: DateTime.DateTime,
      onStarted: (runId: string) => Effect.Effect<void> = () => Effect.void,
    ) {
      // Read before reserving: nothing between the reservation and its release may fail.
      const startedAt = yield* localNow;
      const startedAtIso = iso(startedAt);
      const run = Effect.gen(function* () {
        // Re-read stale poll snapshots so deleted, paused or postponed tasks cannot fire.
        const held = yield* findHeld(task.id);
        if (held === null) {
          if (webhook !== undefined) {
            return yield* new WebhookDeliverySkipped({
              reason: "The task was deleted before this delivery ran.",
            });
          }
          if (trigger !== "scheduled") {
            return yield* taskError("Schedule task not found.", { taskId: task.id });
          }
          return { task, threadId: null, dispatchFailed: false };
        }
        const { stored, task: active } = held;
        if (
          webhook !== undefined &&
          (yield* sql`SELECT 1 FROM scheduled_task_webhook_pending WHERE delivery_id = ${webhook.deliveryId} AND state = 'completed'`.pipe(
            NodeSqliteClient.readOnly,
          )).length > 0
        )
          return {
            task: { ...active, lastRunStatus: "succeeded" as const },
            threadId: null,
            dispatchFailed: false,
          };
        const parsedNextRunAt =
          active.nextRunAt === null ? Option.none() : DateTime.make(active.nextRunAt);
        if (
          trigger === "scheduled" &&
          (!active.enabled ||
            Option.isNone(parsedNextRunAt) ||
            DateTime.toEpochMillis(parsedNextRunAt.value) > DateTime.toEpochMillis(startedAt) ||
            // The clock can step back after the poll picked a later slot for a missed one.
            (slot !== undefined &&
              DateTime.toEpochMillis(slot) > DateTime.toEpochMillis(startedAt)))
        ) {
          return { task: active, threadId: null, dispatchFailed: false };
        }
        // Its last run is still at work, in a step its owner added: a copy would work beside it. A
        // call waits for its turn instead, and a one-time task has no other time.
        if (
          webhook === undefined &&
          active.schedule.type !== "once" &&
          (yield* runs.isGoing(stored.automationId))
        ) {
          if (trigger === "manual") {
            return yield* taskError("Its last run is not over yet. Wait for it, or stop it.", {
              taskId: task.id,
            });
          }
          yield* passOver(held, startedAt, "previous run still going");
          return { task: active, threadId: null, dispatchFailed: false };
        }
        // A thread that stays busy would otherwise collect one copy of the
        // prompt per interval. A failed read falls through to the normal send.
        if (
          trigger === "scheduled" &&
          active.schedule.type !== "once" &&
          active.threadId !== null
        ) {
          const occurrence = yield* unfinishedOccurrence(
            active.id,
            ThreadId.make(active.threadId),
            scheduledTaskThreadMode(active) === "fresh_session",
          ).pipe(Effect.orElseSucceed(() => null));
          if (occurrence !== null) {
            yield* passOver(
              held,
              startedAt,
              occurrence === "awaiting"
                ? "previous occurrence still awaiting background work"
                : "previous occurrence still queued",
              occurrence === "held" ? "held" : undefined,
            );
            return { task: active, threadId: null, dispatchFailed: false };
          }
        }
        // One a restart cut has its run already, whatever became of the task meanwhile.
        const begun =
          webhook === undefined
            ? undefined
            : yield* runs.find(stored.automationId, [
                `${TASK_KEY}${callFireKey(active.id, webhook.deliveryId)}`,
              ]);
        // Reject queued deliveries after pause, same-id recreation or trigger changes.
        if (webhook !== undefined && begun === undefined) {
          const reason =
            active.createdAt !== task.createdAt
              ? "The task was replaced before this delivery ran."
              : active.schedule.type !== "webhook"
                ? TRIGGER_CHANGED
                : webhookPolicyBlock !== undefined
                  ? webhookPolicyBlock
                  : !active.enabled
                    ? TASK_PAUSED
                    : null;
          // Those that waited went with the change: this one was in hand then, and a server cut
          // before anything took it.
          if (reason === TRIGGER_CHANGED) {
            yield* tasks
              .dropCall(stored.automationId, webhook.deliveryId, startedAtIso)
              .pipe(
                Effect.mapError((cause) =>
                  taskError("Could not drop a webhook delivery.", { taskId: task.id, cause }),
                ),
              );
            yield* automations.touched;
          }
          if (reason !== null) return yield* new WebhookDeliverySkipped({ reason });
        }

        if (webhook === undefined) yield* markRunning(active.id, startedAtIso);
        else
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* markRunning(active.id, startedAtIso, webhook.deliveryId);
                // Recovery must distinguish this delivery from other windows waiting on the same task.
                const taken =
                  yield* sql`UPDATE scheduled_task_webhook_pending SET state = 'running' WHERE delivery_id = ${webhook.deliveryId} RETURNING delivery_id`;
                // Deleted since it was read, by a new version or a pause: the log says which.
                if (taken.length === 0 && begun === undefined) {
                  const [logged] = yield* sql<{ readonly error: string | null }>`
                    SELECT error FROM scheduled_task_webhook_deliveries
                    WHERE delivery_id = ${webhook.deliveryId}
                  `;
                  return yield* new WebhookDeliverySkipped({
                    reason: logged?.error ?? TRIGGER_CHANGED,
                  });
                }
              }),
            )
            .pipe(
              Effect.mapError((cause) =>
                cause._tag === "WebhookDeliverySkipped"
                  ? cause
                  : taskError("Could not start webhook run.", { taskId: task.id, cause }),
              ),
            );

        yield* notifyChanged;

        // With the call's text goes who wrote the prompt it was filled in from.
        const promptBy =
          webhook === undefined
            ? null
            : yield* tasks
                .writerOf(stored.automationId, task.prompt)
                .pipe(
                  Effect.mapError((cause) =>
                    taskError("Could not read who wrote the prompt.", { taskId: task.id, cause }),
                  ),
                );
        const run: StartedRun = {
          task: active,
          startedAtIso,
          fireKey:
            webhook === undefined
              ? directRunFireKey(active.id, startedAt, trigger)
              : callFireKey(active.id, webhook.deliveryId),
          ...(webhook === undefined ? {} : { deliveryId: webhook.deliveryId }),
        };
        const start = runs.start({
          automationId: stored.automationId,
          key: `${TASK_KEY}${run.fireKey}`,
          // It was on when this began: what comes before its run is stored can take a while.
          unlessPaused: trigger !== "manual",
          trigger:
            webhook === undefined
              ? trigger === "scheduled"
                ? {
                    scheduledAt: iso(
                      slot ?? parsedNextRunAt.pipe(Option.getOrElse(() => startedAt)),
                    ),
                  }
                : { startedAt: startedAtIso }
              : { prompt: webhook.prompt, ...(promptBy === null ? {} : { promptBy }) },
        });
        const result = yield* (begun === undefined ? start : Effect.succeed(begun.runId)).pipe(
          Effect.tap(onStarted),
          Effect.flatMap((runId) => runs.sent(stored.automationId, runId)),
          // Capture defects too so failures still reach markCompleted.
          Effect.exit,
        );
        if (webhook !== undefined) {
          const failure = result._tag === "Failure" ? Cause.squash(result.cause) : undefined;
          yield* Ref.set(
            webhook.state,
            failure === undefined
              ? "sent"
              : isCannotStart(failure)
                ? "waits"
                : isNotSent(failure) && failure.isPaused === true
                  ? "paused"
                  : "failed",
          );
        }
        return yield* recordRun(run, result, trigger === "scheduled");
      }).pipe(
        // Stopped with the server, it stays marked: the next start finds what its run did.
        Effect.onError((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.flatMap(secrets, (mask) =>
                releaseStuckRun(
                  task,
                  startedAtIso,
                  mask.text(taskLaunch.errorMessage(cause)),
                  webhook?.deliveryId,
                ),
              ),
        ),
      );

      return yield* occupying(
        task.id,
        run,
        trigger === "manual"
          ? taskError("Schedule task is already running.", { taskId: task.id })
          : Effect.as(
              // A call that was accepted waits for its turn.
              webhook === undefined ? Effect.void : Ref.set(webhook.state, "waits"),
              { task, threadId: null, dispatchFailed: false },
            ),
      );
    });

    /** Leaves a time at which the task does not run, for the one after. */
    const passOver = Effect.fn("ScheduledTaskService.passOver")(function* (
      { stored, task }: HeldTask,
      now: DateTime.DateTime,
      reason: string,
      /** What is said of it: the server was off, or its last prompt still waits in its thread. */
      said?: "missed" | "held",
    ) {
      const next = nextRunAt(task, now);
      yield* Effect.logInfo("Skipping schedule task run", {
        taskId: task.id,
        reason,
        missedRunAt: task.nextRunAt,
        rescheduledTo: next,
      });
      const seen = stored.row;
      const { isWritten } = yield* tasks
        .change(
          task.id,
          Effect.fnUntraced(function* (current) {
            const row = current?.row;
            // `task` can be a stale batch snapshot; a run or edit since then already moved the row on.
            if (
              row === undefined ||
              row.next_run_at !== seen.next_run_at ||
              row.last_run_at !== seen.last_run_at
            ) {
              return undefined;
            }
            if (said === "missed") yield* tasks.noteMissed(stored.automationId, iso(now));
            const isSameOutcome =
              row.last_run_status === seen.last_run_status &&
              row.last_run_error === seen.last_run_error;
            return {
              ...row,
              next_run_at: next,
              updated_at: iso(now),
              ...(said === "held" && isSameOutcome
                ? { last_run_status: "failed", last_run_error: HELD_OCCURRENCE_ERROR }
                : {}),
            };
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            taskError("Could not reschedule missed schedule task run.", { taskId: task.id, cause }),
          ),
        );
      if (isWritten) yield* notifyChanged;
    });

    /**
     * Runs `work` on its own and waits for it as long as `patience`: one after the other, tasks due
     * together do not open their threads at once, and none keeps the others waiting for long.
     */
    const startedApart = Effect.fnUntraced(function* <A, E>(
      work: Effect.Effect<A, E>,
      patience: Duration.Input,
    ) {
      const fiber = yield* Effect.forkIn(work, serviceScope);
      return yield* Fiber.join(fiber).pipe(Effect.timeoutOption(patience));
    });

    const listDueTasks = Effect.fn("ScheduledTaskService.listDueTasks")(function* (
      now: DateTime.DateTime,
    ) {
      const due: Array<HeldTask> = [];
      for (const stored of yield* tasks.due(iso(now)).pipe(NodeSqliteClient.readOnly)) {
        const decoded = yield* Effect.result(decodeHeld(stored));
        if (Result.isFailure(decoded)) {
          yield* Effect.logWarning("Skipping undecodable schedule task", {
            taskId: stored.row.task_id,
            cause: decoded.failure,
          });
          continue;
        }
        const { task } = decoded.success;
        // The next run is freeform; skip unparseable values before they defect the poll.
        if (task.nextRunAt === null || Option.isSome(DateTime.make(task.nextRunAt))) {
          due.push(decoded.success);
        } else {
          yield* Effect.logWarning("Skipping schedule task with an invalid next run", {
            taskId: stored.row.task_id,
          });
        }
      }
      return due;
    });

    const runDueTasks = Effect.fn("ScheduledTaskService.runDueTasks", { attributes: routineSpan })(
      function* () {
        yield* tasks.reconcile;
        const now = yield* localNow;
        const nowMs = DateTime.toEpochMillis(now);
        if (yield* dueTasks.isIdle(nowMs)) return;
        const readVersion = yield* dueTasks.version;
        const nextRunAt = yield* tasks.nextDue.pipe(
          NodeSqliteClient.readOnly,
          Effect.mapError((cause) => taskError("Could not list schedule tasks.", { cause })),
        );
        // Compared as text, as the store does: expanded years (`+011533-…`) sort first but parse far ahead.
        if (nextRunAt === null || nextRunAt > iso(now)) {
          const nextDueAt =
            nextRunAt === null
              ? Option.some(Infinity)
              : DateTime.make(nextRunAt).pipe(Option.map(DateTime.toEpochMillis));
          if (Option.isSome(nextDueAt) && nextDueAt.value > nowMs) {
            yield* dueTasks.record(readVersion, nextDueAt.value, nowMs);
          }
          return;
        }
        const found = yield* listDueTasks(now).pipe(
          Effect.mapError((cause) => taskError("Could not list schedule tasks.", { cause })),
        );
        const due = found.flatMap((held) =>
          held.task.nextRunAt === null || (putOffUntil.get(held.task.id) ?? 0) > nowMs
            ? []
            : [{ held, dueAt: DateTime.makeUnsafe(held.task.nextRunAt) }],
        );
        yield* Effect.forEach(
          due,
          ({ held, dueAt }) => {
            const { stored, task } = held;
            return Effect.suspend(() => {
              // A missed slot does not skip a later one the server is back in time for.
              const slot = isMissedFixedTimeRun(task.schedule, dueAt, now)
                ? currentFixedTimeSlot(task.schedule, now)
                : dueAt;
              return slot === null
                ? passOver(held, now, "missed", "missed")
                : startedApart(
                    runTask(task, "scheduled", undefined, slot).pipe(
                      Effect.catch((cause) =>
                        Effect.logWarning("Scheduled task run failed", { taskId: task.id, cause }),
                      ),
                    ),
                    stored.sendsFirst ? "1 minute" : 0,
                  );
            }).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Scheduled task run failed", { taskId: task.id, cause }),
              ),
            );
          },
          { concurrency: 1, discard: true },
        );
      },
    );

    // Recover crash-left running rows that the due-task filter would otherwise skip forever.
    yield* Effect.gen(function* () {
      const stuck = (yield* tasks.all).filter(({ row }) => row.last_run_status === "running");
      if (stuck.length === 0) return;
      const now = yield* localNow;
      for (const stored of stuck) {
        yield* Effect.gen(function* () {
          const { task } = yield* decodeHeld(stored);
          const startedAt = task.lastRunAt === null ? Option.none() : DateTime.make(task.lastRunAt);
          const deliveryId = stored.row.last_run_webhook_delivery_id;
          const isPending = yield* isPendingRunning(deliveryId);
          const fireKeys = [
            ...(Option.isNone(startedAt)
              ? []
              : ["scheduled", "manual"].map((trigger) =>
                  directRunFireKey(task.id, startedAt.value, trigger),
                )),
            ...(deliveryId === null ? [] : [callFireKey(task.id, deliveryId)]),
          ];
          // Its run goes on by itself, or has ended: what it did is written down as it would have
          // been. A call that waits in line is started again under its key, which does the same.
          const run = isPending
            ? undefined
            : yield* runs.find(
                stored.automationId,
                fireKeys.map((key) => `${TASK_KEY}${key}`),
              );
          if (run !== undefined && task.lastRunAt !== null) {
            const following = runs.sent(stored.automationId, run.runId).pipe(
              Effect.exit,
              Effect.flatMap((result) =>
                recordRun(
                  {
                    task,
                    startedAtIso: task.lastRunAt!,
                    fireKey: run.key.slice(TASK_KEY.length),
                    ...(deliveryId === null ? {} : { deliveryId }),
                  },
                  result,
                ),
              ),
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not record a run a restart cut short", {
                  taskId: task.id,
                  cause,
                }),
              ),
            );
            // Taken before any call can come in: those wait for this run as for one of theirs.
            const permit = yield* webhookPermit(task.id);
            yield* permit.take(1);
            yield* occupying(task.id, following, Effect.void).pipe(
              Effect.ensuring(permit.release(1)),
              Effect.forkIn(serviceScope),
            );
            return;
          }
          const slot = task.enabled ? currentFixedTimeSlot(task.schedule, now) : null;
          const scheduledNext =
            task.nextRunAt === null ? Option.none() : DateTime.make(task.nextRunAt);
          // A slot still on time that came after the interrupted run started was never sent.
          const next =
            slot !== null &&
            Option.isSome(startedAt) &&
            DateTime.toEpochMillis(startedAt.value) < DateTime.toEpochMillis(slot)
              ? iso(slot)
              : nextRunAfterRun(task, now);
          // A one-time run, an interval's, or a still-due fixed-time slot inside its grace period
          // commits its dispatch with an accepted receipt; without one, run it again.
          const retryAt =
            next === null && task.enabled && task.schedule.type === "once"
              ? DateTime.make(task.schedule.runAt)
              : slot !== null &&
                  Option.isSome(startedAt) &&
                  DateTime.toEpochMillis(startedAt.value) >= DateTime.toEpochMillis(slot) &&
                  Option.isSome(scheduledNext) &&
                  DateTime.toEpochMillis(scheduledNext.value) <= DateTime.toEpochMillis(slot)
                ? Option.some(slot)
                : task.enabled && task.schedule.type === "interval" && Option.isSome(startedAt)
                  ? // Started by hand, its next time is still to come.
                    Option.filter(
                      scheduledNext,
                      (time) =>
                        DateTime.toEpochMillis(time) <= DateTime.toEpochMillis(startedAt.value),
                    )
                  : Option.none();
          const retry =
            Option.isSome(retryAt) &&
            Option.isSome(startedAt) &&
            (yield* sql`
              SELECT 1 FROM orchestration_command_receipts
              WHERE status = 'accepted'
                AND command_id IN ${sql.in(fireKeys.map((key) => `${TASK_KEY}${key}`))}
            `.pipe(
              NodeSqliteClient.readOnly,
              Effect.map((rows) => rows.length === 0),
              Effect.orElseSucceed(() => false),
            ));
          yield* changeRow(task.id, (row) =>
            row.last_run_status !== "running"
              ? undefined
              : {
                  ...row,
                  last_run_status: "failed",
                  last_run_error: "Run was interrupted by a server restart.",
                  next_run_at: retry && Option.isSome(retryAt) ? iso(retryAt.value) : next,
                  updated_at: iso(now),
                  run_count: row.run_count + (retry || isPending ? 0 : 1),
                },
          );
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not reset an interrupted schedule task run", {
              taskId: stored.row.task_id,
              cause,
            }),
          ),
        );
      }
      yield* notifyChanged;
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not reset interrupted schedule task runs", { cause }),
      ),
    );

    // Resume outcome watches for turns a restart left unfinished.
    yield* tasks.all.pipe(
      Effect.flatMap(
        Effect.forEach(
          ({ row }) =>
            row.last_run_at === null ||
            row.pending_outcome_thread_id === null ||
            row.pending_outcome_message_id === null
              ? Effect.void
              : watchRunOutcome(
                  ScheduledTaskId.make(row.task_id),
                  row.last_run_at,
                  ThreadId.make(row.pending_outcome_thread_id),
                  MessageId.make(row.pending_outcome_message_id),
                ),
          { discard: true },
        ),
      ),
      Effect.catch((cause) =>
        Effect.logWarning("Could not resume scheduled run outcome watches", { cause }),
      ),
    );

    // Changed as an automation, in its tab or by its own run: what plans it looks again.
    yield* automations.taskChanges.pipe(
      Stream.runForEach(() => notifyChanged),
      Effect.forkIn(serviceScope),
    );
    yield* scheduler.register("scheduled-tasks", runDueTasks());

    const list: ScheduledTaskService["Service"]["list"] = () =>
      listTasks().pipe(
        Effect.map((listed) => ({
          tasks: listed,
          timeZone: DateTime.zoneToString(DateTime.zoneMakeLocal()),
        })),
        Effect.mapError((cause) => taskError("Could not list schedule tasks.", { cause })),
      );

    const subscribeList: ScheduledTaskService["Service"]["subscribeList"] = () =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Subscribe before reading to buffer concurrent changes.
          const subscription = yield* PubSub.subscribe(changesPubSub);
          return Stream.concat(
            Stream.fromEffect(list()),
            Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list())),
          );
        }),
      );

    const requireDestinationThread = Effect.fn("ScheduledTaskService.requireDestinationThread")(
      function* (threadId: ThreadId, projectId: ProjectId, taskId: ScheduledTaskId) {
        const thread = yield* threadManagement
          .getThreadShell(threadId)
          .pipe(
            Effect.mapError((cause) =>
              taskError("Could not read the destination thread.", { taskId, cause }),
            ),
          );
        if (thread === null || thread.deletedAt !== null) {
          return yield* taskError("That thread no longer exists.", { taskId });
        }
        if (thread.archivedAt !== null) {
          return yield* taskError(
            "That thread is archived. Unarchive it or pick another destination.",
            { taskId },
          );
        }
        if (thread.projectId !== projectId) {
          return yield* taskError("That thread belongs to a different project.", { taskId });
        }
      },
    );

    const requireBot = Effect.fn("ScheduledTaskService.requireBot")(function* (
      botId: BotId,
      taskId: ScheduledTaskId,
    ) {
      const noBot = taskError(`No bot ${botId} on this environment.`, { taskId });
      if (Option.isNone(bots)) return yield* noBot;
      yield* bots.value
        .get(botId)
        .pipe(
          Effect.mapError((error) =>
            error._tag === "BotNotFoundError"
              ? noBot
              : taskError(error.message, { taskId, cause: error }),
          ),
        );
    });

    const upsert: ScheduledTaskService["Service"]["upsert"] = Effect.fn(
      "ScheduledTaskService.upsert",
    )(function* (input, agent) {
      // A webhook task the policy blocks can still be edited while it is off.
      if (input.enabled && input.schedule.type === "webhook" && webhookPolicyBlock !== undefined) {
        return yield* taskError(
          webhookPolicyBlock,
          input.id === undefined ? {} : { taskId: input.id },
        );
      }
      const now = yield* localNow;
      const uuid =
        input.commandId === undefined
          ? yield* random
              .uuidV4()
              .pipe(
                Effect.mapError((cause) =>
                  taskError("Could not generate schedule task id.", { cause }),
                ),
              )
          : null;
      const id =
        input.id ??
        (input.commandId
          ? scheduledTaskIdForCommand(input.commandId)
          : ScheduledTaskId.make(`scheduled-task:${uuid}`));
      // Look up by the *resolved* id so idempotent creates (commandId replays)
      // keep their run history, and so real load failures propagate instead
      // of silently resetting an existing row.
      const existingTask = yield* findTask(id);
      const base =
        input.basedOn === undefined
          ? undefined
          : {
              stamp: input.basedOn,
              keepsThread: input.threadId == null && input.unbindThread !== true,
            };
      const threadMode = resolveThreadMode(input, existingTask);
      const keptThreadId =
        input.threadId ?? (input.unbindThread === true ? null : (existingTask?.threadId ?? null));
      // A bound thread belongs to its project, so moving the task leaves it for a new one.
      const movedOffThread =
        existingTask !== null &&
        existingTask.projectId !== input.projectId &&
        keptThreadId === existingTask.threadId;
      const threadId = threadMode === "new_thread" || movedOffThread ? null : keptThreadId;
      // An unchanged destination is not rechecked, so a task on an archived thread stays editable.
      if (threadId !== null && threadId !== existingTask?.threadId) {
        yield* requireDestinationThread(threadId, input.projectId, id);
      }
      // Omitted keeps the stored bot, so a client that predates bots cannot clear it.
      const botId = input.botId === undefined ? (existingTask?.botId ?? null) : input.botId;
      // Like the thread, an unchanged bot is not rechecked.
      if (botId !== null && botId !== existingTask?.botId) {
        yield* requireBot(botId, id);
      }
      // Refused on save rather than at run time; a disabled task can still be saved, so one
      // stored above the ceiling can be turned off before its mode is lowered. A task bound to a
      // thread runs in that thread's mode, which the orchestrator checks instead. Checked before
      // the save consumes a webhook secret.
      const modeDenial =
        input.enabled && threadId === null
          ? managedRuntimeModeDenial(managedPolicy.summary, input.runtimeMode)
          : undefined;
      if (modeDenial !== undefined) return yield* taskError(modeDenial, { taskId: id });
      // Keep the existing next_run_at when the schedule itself is untouched:
      // editing a title or prompt must not postpone (or resurrect) a due
      // run — only schedule/enabled changes restart the clock.
      const schedule: ScheduledTask["schedule"] =
        input.schedule.type === "webhook"
          ? {
              type: "webhook",
              signature:
                input.schedule.signature == null
                  ? null
                  : {
                      header: input.schedule.signature.header.toLowerCase(),
                      encoding: input.schedule.signature.encoding,
                      prefix: input.schedule.signature.prefix,
                    },
              maxDeliveryAgeMinutes: input.schedule.maxDeliveryAgeMinutes ?? null,
              ...(input.schedule.dedupe === undefined
                ? existingTask?.schedule.type === "webhook" &&
                  existingTask.schedule.dedupe !== undefined
                  ? { dedupe: existingTask.schedule.dedupe }
                  : {}
                : { dedupe: input.schedule.dedupe }),
              ...webhookFilters(
                // Omitted keeps the stored filters, so a client that predates
                // them can re-save a task without clearing them.
                input.schedule.filters ??
                  (existingTask?.schedule.type === "webhook"
                    ? existingTask.schedule.filters
                    : undefined),
              ),
            }
          : input.schedule.type === "once"
            ? { type: "once", runAt: iso(DateTime.makeUnsafe(input.schedule.runAt)) }
            : input.schedule;
      const webhook =
        input.schedule.type === "webhook"
          ? yield* Effect.gen(function* () {
              const existing = existingTask === null ? null : yield* findWebhookCredentials(id);
              const token = existing?.token ?? (yield* newWebhookToken);
              const signature = input.schedule.type === "webhook" ? input.schedule.signature : null;
              // A secretRef is a value the user entered for an agent; this
              // save consumes it, so it cannot be used again. A replay of a
              // save that already used it keeps the secret that save stored.
              const replay = input.commandId !== undefined && existing?.secret != null;
              // It is spent once: not by a save that is refused.
              if (signature?.secretRef !== undefined && base !== undefined && !replay) {
                const stored = yield* findStored(id);
                if (stored !== undefined && !isBasedOn(base.stamp, stored.row, base.keepsThread)) {
                  return yield* changedSince(id);
                }
              }
              const fromRef =
                signature?.secretRef === undefined
                  ? undefined
                  : yield* secretRequests
                      .consume({ ref: signature.secretRef, projectId: input.projectId })
                      .pipe(
                        Effect.catch((error) =>
                          replay
                            ? Effect.void
                            : Effect.fail(taskError(error.message, { taskId: id })),
                        ),
                      );
              // A ref, when given, is the only source: a plain secret sent
              // alongside it must not replace what a replayed save stored.
              const provided = signature?.secretRef === undefined ? signature?.secret : fromRef;
              const secret = signature == null ? null : (provided ?? existing?.secret ?? null);
              // One saved before is kept, and an agent that sends it again changes nothing.
              if (
                provided !== undefined &&
                provided !== existing?.secret &&
                isWebhookKeyTooShort(provided)
              ) {
                return yield* taskError(
                  `The webhook signing secret is too short: it needs at least ${WEBHOOK_KEY_MIN_LENGTH} characters, not counting "whsec_". Make a longer one in the service that calls.`,
                  { taskId: id },
                );
              }
              const secretChanged =
                signature == null || provided !== undefined || existing === null;
              if (signature != null && secret === null) {
                return yield* taskError("A webhook signature check needs a signing secret.", {
                  taskId: id,
                });
              }
              return { token, secret, secretChanged };
            })
          : { token: null, secret: null, secretChanged: true };
      const workspaceStrategy = yield* resolveWorkspaceStrategy(
        input.projectId,
        input.workspaceStrategy,
      );
      const scheduleUnchanged =
        existingTask !== null &&
        existingTask.enabled === input.enabled &&
        isSameSchedule(existingTask.schedule, schedule);
      if (!scheduleUnchanged)
        yield* requireFutureOnce({ enabled: input.enabled, schedule }, now, id);
      const task: ScheduledTask = {
        id,
        title: input.title,
        prompt: input.prompt,
        enabled: input.enabled,
        schedule,
        projectId: input.projectId,
        threadId,
        threadMode,
        ...(botId === null ? {} : { botId }),
        workspaceStrategy,
        modelSelection: input.modelSelection,
        runtimeMode: input.runtimeMode,
        interactionMode: input.interactionMode,
        createdBy: existingTask?.createdBy ?? input.createdBy ?? "user",
        creationSource: input.creationSource ?? "web",
        createdAt: existingTask?.createdAt ?? iso(now),
        updatedAt: iso(now),
        nextRunAt: scheduleUnchanged
          ? existingTask.nextRunAt
          : nextRunAt({ enabled: input.enabled, schedule }, now),
        lastRunAt: existingTask?.lastRunAt ?? null,
        lastRunStatus: existingTask?.lastRunStatus ?? "never",
        lastRunError: existingTask?.lastRunError ?? null,
        runCount: existingTask?.runCount ?? 0,
      };
      yield* saveTask(
        task,
        input.requireExisting === true,
        scheduleUnchanged ? existingTask.schedule : null,
        threadId === null && input.unbindThread === true ? (existingTask?.threadId ?? null) : null,
        input.botId === undefined,
        base,
        webhook,
        input.agreedDroppedCalls,
        agent,
        input.spaceId,
      );
      yield* notifyChanged;
      return { task: yield* shown((yield* findTask(id)) ?? task) };
    });

    const refusalOf = (task: ScheduledTask, now: DateTime.DateTime): TurnOnRefusal | null => {
      if (task.schedule.type === "webhook" && webhookPolicyBlock !== undefined) {
        return { why: "policy", message: webhookPolicyBlock };
      }
      const modeDenial =
        task.threadId === null
          ? managedRuntimeModeDenial(managedPolicy.summary, task.runtimeMode)
          : undefined;
      if (modeDenial !== undefined) return { why: "access", message: modeDenial };
      return task.schedule.type === "once" && nextRunAt({ ...task, enabled: true }, now) === null
        ? { why: "past", message: PAST_ONCE }
        : null;
    };

    const turnOnRefusal: ScheduledTaskService["Service"]["turnOnRefusal"] = Effect.fn(
      "ScheduledTaskService.turnOnRefusal",
    )(function* (id) {
      return refusalOf(yield* loadTask(id), yield* localNow);
    });

    const publishRefusal: ScheduledTaskService["Service"]["publishRefusal"] = Effect.fn(
      "ScheduledTaskService.publishRefusal",
    )(function* (id, graph) {
      const step = promptIn(graph);
      const settings = step === undefined ? null : scheduledTaskPromptOf(step);
      const schedule =
        graph.trigger?.type === "scheduledTask" ? scheduledTaskScheduleOf(graph.trigger) : null;
      const held = yield* findHeld(id);
      // What a graph lacks, or a newer version wrote in it, is refused as it is for any other.
      if (held === null || settings === null || schedule === null) return null;
      const { row } = held.stored;
      const now = yield* localNow;
      // On or off: published, a date that is over is one nobody can wait for.
      if (schedule.type === "once" && nextRunAt({ enabled: true, schedule }, now) === null) {
        return { why: "past", message: PAST_ONCE };
      }
      if (
        schedule.type === "interval" &&
        schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS &&
        !isSameSchedule(held.task.schedule, schedule)
      ) {
        return { why: "tooOften", message: "A task runs at most once a minute." };
      }
      if (
        schedule.type === "webhook" &&
        (row.webhook_token === null || (schedule.signature !== null && row.webhook_secret === null))
      ) {
        return {
          why: "address",
          message: "Calls start this task: set up its address in the settings of the task first.",
        };
      }
      if (!held.task.enabled) return null;
      const leaves = leavesThread(row, {
        project_id: settings.project,
        thread_mode: settings.threadMode,
      });
      return refusalOf(
        {
          ...held.task,
          schedule,
          runtimeMode: settings.runtimeMode,
          threadId: leaves ? null : held.task.threadId,
        },
        now,
      );
    });

    const setEnabled: ScheduledTaskService["Service"]["setEnabled"] = Effect.fn(
      "ScheduledTaskService.setEnabled",
    )(function* (input) {
      const existing = yield* loadTask(input.id);
      if (existing.enabled === input.enabled) return { task: yield* shown(existing) };
      const now = yield* localNow;
      const refusal = input.enabled ? refusalOf(existing, now) : null;
      if (refusal !== null) return yield* taskError(refusal.message, { taskId: input.id });
      const next = nextRunAt({ enabled: input.enabled, schedule: existing.schedule }, now);
      // A task deleted between the load and this write is a visible not-found
      // error, not a false success.
      const isUpdated = yield* changeRow(input.id, (row) => ({
        ...row,
        enabled: input.enabled ? 1 : 0,
        next_run_at: next,
        updated_at: iso(now),
      })).pipe(
        Effect.mapError((cause) =>
          taskError("Could not update schedule task.", { taskId: input.id, cause }),
        ),
      );
      if (!isUpdated) {
        return yield* taskError("Schedule task not found.", { taskId: input.id });
      }
      yield* notifyChanged;
      return {
        task: yield* shown({
          ...existing,
          enabled: input.enabled,
          nextRunAt: next,
          updatedAt: iso(now),
        }),
      };
    });

    const forgetWebhookTask = (id: ScheduledTaskId) =>
      Effect.all(
        [
          Ref.update(webhookRateWindows, (windows) => {
            const next = new Map(windows);
            next.delete(id);
            return next;
          }),
          Ref.update(webhookRejectedRateWindows, (windows) => {
            const next = new Map(windows);
            next.delete(id);
            return next;
          }),
          Ref.update(webhookCoalescedRateWindows, (windows) => {
            const next = new Map(windows);
            next.delete(id);
            return next;
          }),
          Ref.update(webhookTooLongRateWindows, (windows) => {
            const next = new Map(windows);
            next.delete(id);
            return next;
          }),
          Ref.update(webhookDedupeLogWindows, (windows) => {
            const next = new Map(windows);
            next.delete(id);
            return next;
          }),
          Ref.update(webhookFilteredLogWindows, (windows) => {
            const next = new Map(windows);
            next.delete(id);
            return next;
          }),
          Ref.update(webhookPermits, (permits) => {
            const next = new Map(permits);
            next.delete(id);
            return next;
          }),
        ],
        { discard: true },
      );

    const deleteTask: ScheduledTaskService["Service"]["delete"] = Effect.fnUntraced(function* (
      { id },
      { keepsAddedSteps } = { keepsAddedSteps: false },
    ) {
      let kept = 0;
      yield* removeTasks((row, addedSteps) => {
        if (row.task_id !== id) return false;
        kept = keepsAddedSteps ? addedSteps : 0;
        return kept === 0;
      }).pipe(
        Effect.mapError((cause) =>
          taskError("Could not delete schedule task.", { taskId: id, cause }),
        ),
      );
      if (kept > 0) {
        return yield* taskError(
          `The user added ${kept === 1 ? "a step" : `${kept} steps`} to this task in Automations, so only they can delete it. Pause it with schedule_task and enabled=false, or ask them to delete it.`,
          { taskId: id },
        );
      }
      yield* forgetWebhookTask(id);
      yield* notifyChanged;
      return { id };
    });

    // Looked at again as they are deleted: an automation may have been
    // unbound or moved since the thread or bot deletion queued this cleanup.
    const deleteBoundTasks = Effect.fnUntraced(function* (
      column: "thread_id" | "bot_id",
      value: ThreadId | BotId,
      failure: string,
    ) {
      const removed = yield* removeTasks((row) => row[column] === value).pipe(
        Effect.mapError((cause) => taskError(failure, { cause })),
      );
      yield* Effect.forEach(
        removed,
        ({ row }) => forgetWebhookTask(ScheduledTaskId.make(row.task_id)),
        { discard: true },
      );
      if (removed.length > 0) yield* notifyChanged;
    });

    const deleteForThread = Effect.fn("ScheduledTaskService.deleteForThread")(
      (threadId: ThreadId) =>
        deleteBoundTasks("thread_id", threadId, "Could not delete thread's schedule tasks."),
    );

    const deleteForBot = Effect.fn("ScheduledTaskService.deleteForBot")((botId: BotId) =>
      deleteBoundTasks("bot_id", botId, "Could not delete the bot's automations."),
    );

    /** Changes every task `next` does not leave as it is, all of them or none. */
    const changeEach = Effect.fnUntraced(function* (
      next: (row: ScheduledTaskRow) => ScheduledTaskRow | undefined,
    ) {
      const changed = yield* sql.withTransaction(
        Effect.flatMap(
          tasks.all,
          Effect.filter(({ row }) => changeRow(row.task_id, next)),
        ),
      );
      if (changed.length === 0) return;
      yield* automations.touched;
      yield* notifyChanged;
    });

    const moveThreadTasks: ScheduledTaskService["Service"]["moveThreadTasks"] = Effect.fn(
      "ScheduledTaskService.moveThreadTasks",
    )(function* (input) {
      if (input.threadIds.length === 0) return;
      const moved = new Set<string>(input.threadIds);
      yield* changeEach((row) =>
        row.thread_id !== null && moved.has(row.thread_id) && row.project_id !== input.projectId
          ? { ...row, project_id: input.projectId }
          : undefined,
      ).pipe(
        Effect.mapError((cause) =>
          taskError("Could not move the thread's schedule tasks.", { cause }),
        ),
      );
    });

    const setThreadTasksBot: ScheduledTaskService["Service"]["setThreadTasksBot"] = Effect.fn(
      "ScheduledTaskService.setThreadTasksBot",
    )(function* (input) {
      yield* changeEach((row) =>
        row.thread_id === input.threadId && row.bot_id !== input.botId
          ? { ...row, bot_id: input.botId }
          : undefined,
      ).pipe(
        Effect.mapError((cause) =>
          taskError("Could not give the thread's automations to its new bot.", { cause }),
        ),
      );
    });

    const runByHand = Effect.fnUntraced(function* (
      id: ScheduledTaskId,
      onStarted?: (runId: string) => Effect.Effect<void>,
    ) {
      const task = yield* loadTask(id);
      if (task.schedule.type === "webhook") {
        return yield* taskError("Webhook tasks run when their URL receives a request.", {
          taskId: id,
        });
      }
      return yield* runTask(task, "manual", undefined, undefined, onStarted).pipe(
        Effect.mapError((cause) =>
          isScheduledTaskError(cause)
            ? cause
            : taskError("Could not run schedule task.", { taskId: id, cause }),
        ),
      );
    });
    const startNow: ScheduledTaskService["Service"]["startNow"] = Effect.fn(
      "ScheduledTaskService.startNow",
    )(function* (id) {
      const started = yield* Deferred.make<string, ScheduledTaskError>();
      yield* runByHand(id, (runId) => Deferred.succeed(started, runId)).pipe(
        Effect.flatMap(({ task }) =>
          Deferred.fail(
            started,
            taskError(task.lastRunError ?? "Could not run schedule task.", { taskId: id }),
          ),
        ),
        Effect.catchCause((cause) => Deferred.failCause(started, cause)),
        Effect.forkIn(serviceScope),
      );
      return yield* Deferred.await(started);
    });

    const runNow: ScheduledTaskService["Service"]["runNow"] = Effect.fn(
      "ScheduledTaskService.runNow",
    )(function* (input: ScheduledTaskRunNowInput) {
      const stored = yield* findStored(input.id);
      const ran = yield* startedApart(
        runByHand(input.id),
        // What its owner put before the prompt can take days, such as an approval.
        stored?.sendsFirst === false ? "10 seconds" : Duration.infinity,
      );
      const { threadId, ...rest } = Option.isSome(ran)
        ? ran.value
        : { task: yield* loadTask(input.id), threadId: null, dispatchFailed: false };
      return { ...rest, threadId, task: yield* shown(rest.task) };
    });

    const rotateWebhookToken: ScheduledTaskService["Service"]["rotateWebhookToken"] = Effect.fn(
      "ScheduledTaskService.rotateWebhookToken",
    )(function* (input) {
      const task = yield* loadTask(input.id);
      if (task.schedule.type !== "webhook") {
        return yield* taskError("Only webhook tasks have a URL token.", { taskId: input.id });
      }
      const token = yield* newWebhookToken;
      const now = yield* localNow;
      // Matching created_at keeps a rotation from landing on a task deleted
      // and recreated under the same id since it was loaded.
      const isUpdated = yield* changeRow(input.id, (row) =>
        row.created_at === task.createdAt
          ? { ...row, webhook_token: token, updated_at: iso(now) }
          : undefined,
      ).pipe(
        Effect.mapError((cause) =>
          taskError("Could not rotate webhook token.", { taskId: input.id, cause }),
        ),
      );
      if (!isUpdated) {
        return yield* taskError("Schedule task was deleted or replaced.", { taskId: input.id });
      }
      yield* refreshLogMask;
      yield* notifyChanged;
      return { task: yield* shown(yield* loadTask(input.id)) };
    });

    const deliveryHeaders = (row: WebhookDeliveryRow): Readonly<Record<string, string>> =>
      Option.getOrElse(decodeHeadersJson(row.headers_json), () => ({}));
    const decodeDeliverySummary = (mask: KnownSecrets.Mask, row: WebhookDeliveryRow) => ({
      id: ScheduledTaskWebhookDeliveryId.make(row.delivery_id),
      taskId: ScheduledTaskId.make(row.task_id),
      receivedAt: row.received_at,
      method: row.method,
      contentType: mask.json(deliveryHeaders(row)["content-type"] ?? null),
      bodyBytes: row.body_bytes,
      outcome: row.outcome as ScheduledTaskWebhookDeliveryOutcome,
      signatureVerified: row.signature_verified === 1,
      pendingWindow: row.outcome === "accepted" && row.pending_window === 1,
      missingFields: mask.json(
        Option.getOrElse(decodeMissingFieldsJson(row.missing_fields_json), () => []),
      ),
      error: mask.json(row.error),
    });

    const listWebhookDeliveries: ScheduledTaskService["Service"]["listWebhookDeliveries"] = (
      input,
    ) =>
      sql<WebhookDeliveryRow>`
        SELECT d.*, EXISTS (SELECT 1 FROM scheduled_task_webhook_pending p
          WHERE p.delivery_id = d.delivery_id AND p.state IN ('pending', 'dispatching') AND p.coalesce_key <> '') AS pending_window
        FROM scheduled_task_webhook_deliveries d WHERE task_id = ${input.id}
        ORDER BY received_at DESC, rowid DESC
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.zip(secrets),
        Effect.map(([rows, mask]) => ({
          deliveries: rows
            .filter(
              (row) => input.acceptAnyOutcome === true || LEGACY_DELIVERY_OUTCOMES.has(row.outcome),
            )
            .map((row) => decodeDeliverySummary(mask, row)),
        })),
        Effect.mapError((cause) =>
          taskError("Could not list webhook deliveries.", { taskId: input.id, cause }),
        ),
      );

    const getWebhookDelivery: ScheduledTaskService["Service"]["getWebhookDelivery"] = Effect.fn(
      "ScheduledTaskService.getWebhookDelivery",
    )(function* (input) {
      const rows = yield* sql<WebhookDeliveryRow>`
          SELECT d.*, EXISTS (SELECT 1 FROM scheduled_task_webhook_pending p
            WHERE p.delivery_id = d.delivery_id AND p.state IN ('pending', 'dispatching') AND p.coalesce_key <> '') AS pending_window
          FROM scheduled_task_webhook_deliveries d WHERE task_id = ${input.id} AND delivery_id = ${input.deliveryId}
        `.pipe(
        NodeSqliteClient.readOnly,
        Effect.mapError((cause) =>
          taskError("Could not load webhook delivery.", { taskId: input.id, cause }),
        ),
      );
      const row = rows[0];
      if (
        row === undefined ||
        (input.acceptAnyOutcome !== true && !LEGACY_DELIVERY_OUTCOMES.has(row.outcome))
      ) {
        return yield* taskError("Webhook delivery not found.", { taskId: input.id });
      }
      const mask = yield* secrets;
      return {
        delivery: {
          ...decodeDeliverySummary(mask, row),
          query: mask.text(row.query),
          headers: mask.json(deliveryHeaders(row)),
          body: mask.json(row.body),
          bodyTruncated: row.body_truncated === 1,
          renderedPrompt: mask.json(row.rendered_prompt),
        },
      };
    });

    const deliveryRequestBody = (mask: KnownSecrets.Mask, request: WebhookTriggerRequest) => {
      const truncated = request.body.byteLength > WEBHOOK_DELIVERY_LOG_BODY_LIMIT;
      const start = new TextDecoder().decode(
        request.body.subarray(0, WEBHOOK_DELIVERY_LOG_BODY_LIMIT),
        // Streaming decode drops a character the byte limit split, instead of ending in U+FFFD.
        { stream: true },
      );
      return {
        truncated,
        body: truncated
          ? start.slice(0, mask.cut(request.bodyText, start.length))
          : request.bodyText,
      };
    };
    const replaceDeliveryRequest = Effect.fnUntraced(function* (
      deliveryId: string,
      request: WebhookTriggerRequest,
    ) {
      const logged = deliveryRequestBody(yield* secrets, request);
      yield* sql`UPDATE scheduled_task_webhook_deliveries SET
        method = ${request.method}, query = ${redactQuery(request.query)},
        headers_json = ${encodeHeadersJson(redactHeaders(request.headers))}, body = ${logged.body},
        body_bytes = ${request.body.byteLength}, body_truncated = ${logged.truncated ? 1 : 0}
        WHERE delivery_id = ${deliveryId}`.pipe(Effect.mapError(dedupeError));
    });

    // Each suppression bucket retains its own rows, never real run history.
    const deliveryBucket = (outcome: string, error: string | undefined) =>
      outcome === "filtered"
        ? "filtered"
        : outcome === "duplicate" ||
            outcome === "coalesced" ||
            outcome === "rate_limited" ||
            error === PROMPT_TOO_LONG
          ? "dedupe"
          : "main";
    const pruneDeliveries = (
      taskId: string,
      retentionBucket: ReturnType<typeof deliveryBucket>,
    ) => {
      const rowBucket = sql.literal(`CASE WHEN outcome = 'filtered' THEN 'filtered'
        WHEN outcome IN ('duplicate', 'coalesced', 'rate_limited') OR error = 'The filled-in prompt is too long.' THEN 'dedupe'
        ELSE 'main' END`);
      return sql`
        DELETE FROM scheduled_task_webhook_deliveries
        WHERE task_id = ${taskId} AND ${rowBucket} = ${retentionBucket}
          AND delivery_id NOT IN (
            SELECT delivery_id FROM scheduled_task_webhook_deliveries
            WHERE task_id = ${taskId} AND ${rowBucket} = ${retentionBucket}
            ORDER BY received_at DESC, rowid DESC
            LIMIT ${retentionBucket === "main" ? WEBHOOK_DELIVERY_RETENTION : retentionBucket === "filtered" ? WEBHOOK_FILTERED_DELIVERY_RETENTION : WEBHOOK_DEDUPE_DELIVERY_RETENTION}
          )
      `;
    };

    const recordDelivery = Effect.fnUntraced(function* (input: {
      readonly id: string;
      readonly taskId: ScheduledTaskId;
      readonly receivedAt: string;
      readonly request: WebhookTriggerRequest;
      readonly outcome: ScheduledTaskWebhookDeliveryOutcome;
      readonly signatureVerified: boolean;
      readonly missing: ReadonlyArray<string>;
      readonly renderedPrompt: string | null;
      readonly error?: string;
    }) {
      const mask = yield* secrets;
      const { truncated, body: loggedBody } = deliveryRequestBody(mask, input.request);
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            // Require the task to exist so deletes cannot leave deliveries for a recreated task.
            yield* sql`
              INSERT INTO scheduled_task_webhook_deliveries (
                delivery_id, task_id, received_at, method, query, headers_json, body,
                body_bytes, body_truncated, outcome, signature_verified,
                missing_fields_json, rendered_prompt, error
              )
              SELECT
                ${input.id}, ${input.taskId}, ${input.receivedAt}, ${input.request.method},
                ${redactQuery(input.request.query)},
                ${encodeHeadersJson(redactHeaders(input.request.headers))},
                ${loggedBody},
                ${input.request.body.byteLength}, ${truncated ? 1 : 0}, ${input.outcome},
                ${input.signatureVerified ? 1 : 0}, ${encodeMissingFieldsJson(input.missing)},
                ${input.renderedPrompt === null ? null : loggedWebhookPrompt(mask, input.renderedPrompt)},
                ${input.error ?? null}
              WHERE EXISTS (SELECT 1 FROM automation_tasks WHERE task_id = ${input.taskId})
              ON CONFLICT (delivery_id) DO UPDATE SET
                outcome = excluded.outcome,
                signature_verified = excluded.signature_verified,
                missing_fields_json = excluded.missing_fields_json,
                rendered_prompt = excluded.rendered_prompt,
                error = excluded.error
            `;
            yield* pruneDeliveries(input.taskId, deliveryBucket(input.outcome, input.error));
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            taskError("Could not record webhook delivery.", { taskId: input.taskId, cause }),
          ),
        );
    });

    const noteDeliveryFailed = (deliveryId: string, message: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const [updated] = yield* sql<{ task_id: string }>`
            UPDATE scheduled_task_webhook_deliveries
            SET outcome = 'dispatch_failed', error = ${message}
            WHERE delivery_id = ${deliveryId}
            RETURNING task_id
          `;
          // An oversized prompt moves the row into the suppression bucket.
          if (updated !== undefined)
            yield* pruneDeliveries(updated.task_id, deliveryBucket("dispatch_failed", message));
        }),
      );
    const markDeliveryFailed = (deliveryId: string, message: string) =>
      noteDeliveryFailed(deliveryId, message).pipe(Effect.ignore);

    /** Sliding one-minute window for deliveries that can start work. */
    const takeRateSlot = (
      id: ScheduledTaskId,
      nowMs: number,
      rateWindows = webhookRateWindows,
      reservation = { at: nowMs },
    ) =>
      Ref.modify(
        rateWindows,
        (
          windows,
        ): readonly [
          "allowed" | "first_rejected" | "rejected",
          ReadonlyMap<ScheduledTaskId, RateWindow>,
        ] => {
          const [slot, window] = takeSlot(windows.get(id), nowMs, reservation);
          return [slot, new Map(windows).set(id, window)];
        },
      );

    const takeDedupeLogSlot = (id: ScheduledTaskId, nowMs: number) =>
      Ref.modify(webhookDedupeLogWindows, (windows) => {
        const recent = (windows.get(id) ?? []).filter((at) => nowMs - at < 60_000);
        return recent.length >= WEBHOOK_DEDUPE_LOG_PER_MINUTE
          ? ([false, windows] as const)
          : ([true, new Map(windows).set(id, [...recent, nowMs])] as const);
      });
    const releaseReplay = (deliveryId: string) =>
      releaseWebhookReplay(deliveryId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(dedupeError),
      );
    /** Sliding one-minute window of filtered and expired requests written to the delivery log. */
    const takeFilteredLogSlot = (id: ScheduledTaskId, nowMs: number) =>
      Ref.modify(
        webhookFilteredLogWindows,
        (windows): readonly [boolean, ReadonlyMap<ScheduledTaskId, ReadonlyArray<number>>] => {
          const recent = (windows.get(id) ?? []).filter((at) => nowMs - at < 60_000);
          return recent.length >= WEBHOOK_FILTERED_LOG_PER_MINUTE
            ? [false, windows]
            : [true, new Map(windows).set(id, [...recent, nowMs])];
        },
      );

    const releaseFailedDelivery = Effect.fn("ScheduledTaskService.releaseFailedDelivery")(
      function* (deliveryId: string) {
        yield* releaseReplay(deliveryId);
      },
      (effect) => sql.withTransaction(effect).pipe(Effect.mapError(dedupeError)),
    );

    /** Gives whether the call is done with; one that is not stays stored, and is tried again. */
    const runWebhookDelivery = Effect.fn("ScheduledTaskService.runWebhookDelivery")(function* (
      task: ScheduledTask,
      deliveryId: string,
      prompt: string,
    ) {
      const runOutcome = (outcome: "started" | "skipped" | "failed") =>
        Effect.all([
          Effect.annotateCurrentSpan({ "scheduled_task.webhook.run_outcome": outcome }),
          Metrics.increment(Metrics.webhookRunsTotal, { outcome }),
        ]);
      const state = yield* Ref.make<CallState>("failed");
      return yield* runTask(task, "webhook", { deliveryId, prompt, state }).pipe(
        Effect.flatMap(
          Effect.fnUntraced(function* ({ dispatchFailed }) {
            const reached = yield* Ref.get(state);
            if (reached === "waits") return false;
            yield* runOutcome(dispatchFailed ? "failed" : "started");
            // Its owner can make a paused run go on: sent again, the call would start a second one.
            if (dispatchFailed && reached !== "paused") {
              yield* markDeliveryFailed(deliveryId, "The run failed to start.");
              yield* releaseFailedDelivery(deliveryId);
            }
            return true;
          }),
        ),
        Effect.catchTags({
          WebhookDeliverySkipped: (skipped) =>
            runOutcome("skipped").pipe(
              Effect.andThen(markDeliveryFailed(deliveryId, skipped.reason)),
              Effect.andThen(releaseFailedDelivery(deliveryId)),
              Effect.as(true),
            ),
        }),
        // A run that began owns the replay key even if later bookkeeping fails.
        Effect.catchCause((cause) =>
          Effect.gen(function* () {
            const reached = yield* Ref.get(state);
            const started = reached === "sent" || reached === "paused";
            yield* Effect.logWarning("Webhook dispatch failed", { taskId: task.id, cause });
            if (reached === "waits") return false;
            yield* runOutcome(started ? "started" : "failed");
            yield* markDeliveryFailed(
              deliveryId,
              started
                ? "The run started, but completion could not be recorded."
                : "The run failed to start.",
            );
            if (!started) {
              yield* sql
                .withTransaction(
                  Effect.gen(function* () {
                    const counted =
                      yield* sql`UPDATE scheduled_task_webhook_pending SET state = 'failed'
                WHERE delivery_id = ${deliveryId} AND state = 'running' RETURNING delivery_id`;
                    if (counted.length > 0)
                      yield* changeRow(task.id, (row) =>
                        row.created_at === task.createdAt
                          ? { ...row, run_count: row.run_count + 1 }
                          : undefined,
                      );
                  }),
                )
                .pipe(Effect.mapError(dedupeError));
              yield* releaseFailedDelivery(deliveryId);
            }
            // Pending windows retry the same command id to finish bookkeeping.
            return !started;
          }),
        ),
      );
    });

    // Delivery attributes belong to the enclosing triggerWebhook span.
    const observeDelivery = Effect.fnUntraced(function* (outcome: WebhookDeliveryOutcome) {
      yield* Effect.annotateCurrentSpan({ "scheduled_task.webhook.outcome": outcome });
      yield* Metrics.increment(Metrics.webhookDeliveriesTotal, { outcome });
    });

    /** What a request that started nothing is told, once its task may be deleted meanwhile. */
    const unlessDeleted = Effect.fnUntraced(function* (
      request: WebhookTriggerRequest,
      result: WebhookTriggerResult,
    ) {
      const startedNothing =
        result._tag === "disabled" ||
        ("outcome" in result &&
          (result.outcome === "queue_full" ||
            result.outcome === "filtered" ||
            result.outcome === "prompt_too_long"));
      if (!startedNothing) return result;
      const kept =
        yield* sql`SELECT 1 FROM automation_tasks WHERE task_id = ${request.hookId}`.pipe(
          Effect.mapError((cause) => taskError("Could not load schedule task.", { cause })),
        );
      return kept.length === 0 ? { _tag: "not_found" as const } : result;
    });

    const triggerWebhook: ScheduledTaskService["Service"]["triggerWebhook"] = (request) =>
      triggerWebhookUnobserved(request).pipe(
        Effect.flatMap((result) => unlessDeleted(request, result)),
        // Accepted deliveries may have queued a coalescing window.
        Effect.ensuring(pendingWebhooks.invalidate),
        Effect.tapError(() => observeDelivery("error")),
        Metrics.withMetrics({ timer: Metrics.webhookDeliveryDuration }),
        Effect.withSpan("ScheduledTaskService.triggerWebhook", {
          attributes: {
            "scheduled_task.webhook.method": request.method,
            "scheduled_task.webhook.body_bytes": request.body.byteLength,
          },
        }),
      );

    // triggerWebhook owns the operation span and its task-id annotation.
    const triggerWebhookUnobserved = Effect.fnUntraced(function* (request: WebhookTriggerRequest) {
      // Refused before any lookup or log, so a blocked hook neither runs nor records a delivery.
      if (webhookPolicyBlock !== undefined) {
        return yield* observeDelivery("blocked_by_policy").pipe(
          Effect.as({ _tag: "blocked_by_policy" as const }),
        );
      }
      const taskId = decodeTaskId(request.hookId);
      const notFound = observeDelivery("not_found").pipe(Effect.as({ _tag: "not_found" as const }));
      if (Option.isNone(taskId)) return yield* notFound;
      const row = (yield* findStored(taskId.value))?.row;
      // A wrong token is indistinguishable from an unknown hook, so the URL
      // does not reveal which hooks exist.
      if (
        row === undefined ||
        row.webhook_token === null ||
        !(yield* constantTimeEquals(request.token, row.webhook_token).pipe(
          Effect.provideService(Digest.Digest, digest),
        ))
      ) {
        return yield* notFound;
      }
      const task = yield* decodeRow(row);
      yield* Effect.annotateCurrentSpan({ "scheduled_task.id": task.id });
      const schedule = task.schedule;
      if (schedule.type !== "webhook") return yield* notFound;

      const now = yield* localNow;
      const observe = observeDelivery;
      const deliveryId = ScheduledTaskWebhookDeliveryId.make(
        `delivery:${yield* random
          .uuidV4()
          .pipe(
            Effect.mapError((cause) => taskError("Could not generate delivery id.", { cause })),
          )}`,
      );
      // From the replay claim until the run is forked nothing may interrupt: a
      // request dropped in between would leave a queue slot that is never released.
      return yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const log = (
            outcome: ScheduledTaskWebhookDeliveryOutcome,
            details: {
              readonly signatureVerified?: boolean;
              readonly missing?: ReadonlyArray<string>;
              readonly renderedPrompt?: string;
              readonly error?: string;
            } = {},
          ) =>
            recordDelivery({
              id: deliveryId,
              taskId: task.id,
              receivedAt: iso(now),
              request,
              outcome,
              signatureVerified: details.signatureVerified ?? false,
              missing: details.missing ?? [],
              renderedPrompt: details.renderedPrompt ?? null,
              ...(details.error === undefined ? {} : { error: details.error }),
            });

          const signature = schedule.signature;
          const isSigned =
            signature !== null &&
            row.webhook_secret !== null &&
            task.enabled &&
            (yield* verifyWebhookSignature({
              signature,
              secret: row.webhook_secret,
              headers: request.headers,
              body: request.body,
            }).pipe(Effect.provideService(Mac.Mac, mac)));
          // Reject floods before the body is read or the rejection is logged. Valid
          // deliveries give this reservation back once validation succeeds, and a
          // signed one goes on though a flood took every place.
          const rejectionReservation = { at: DateTime.toEpochMillis(now) };
          const rejectionSlot = yield* takeRateSlot(
            task.id,
            DateTime.toEpochMillis(now),
            webhookRejectedRateWindows,
            rejectionReservation,
          );
          if (rejectionSlot !== "allowed" && !isSigned) {
            if (rejectionSlot === "first_rejected") yield* log("rate_limited");
            yield* observe("rate_limited");
            return { _tag: "rate_limited", outcome: "rate_limited" } as const;
          }
          const disabled = Effect.andThen(log("disabled"), observe("disabled")).pipe(
            Effect.as({ _tag: "disabled" as const }),
          );
          if (!task.enabled) return yield* disabled;
          if (signature !== null && !isSigned) {
            yield* log("rejected_signature");
            yield* observe("rejected_signature");
            return { _tag: "rejected_signature" as const };
          }
          const refundRejectionSlot = Ref.update(webhookRejectedRateWindows, (windows) => {
            const current = windows.get(task.id);
            if (current === undefined) return windows;
            return new Map(windows).set(
              task.id,
              giveBackRateSlot(current, rejectionReservation, rejectionSlot),
            );
          });

          const maxAgeMinutes = schedule.maxDeliveryAgeMinutes ?? null;
          if (
            maxAgeMinutes !== null &&
            isOlderThan(request, maxAgeMinutes, DateTime.toEpochMillis(now))
          ) {
            if (yield* takeFilteredLogSlot(task.id, DateTime.toEpochMillis(now))) {
              yield* log("expired", { signatureVerified: signature !== null });
            }
            yield* refundRejectionSlot;
            yield* observe("expired");
            return { _tag: "expired" as const };
          }

          const failedFilter = findFailedWebhookFilter(schedule.filters ?? [], request);
          if (failedFilter !== null) {
            if (yield* takeFilteredLogSlot(task.id, DateTime.toEpochMillis(now))) {
              yield* log("filtered", {
                signatureVerified: signature !== null,
                error: describeFailedWebhookFilter(failedFilter),
              });
            }
            yield* refundRejectionSlot;
            yield* observe("filtered");
            return {
              _tag: "accepted" as const,
              deliveryId,
              outcome: "filtered" as const,
            };
          }

          const runWindow = (yield* Ref.get(webhookRateWindows)).get(task.id);
          if (
            schedule.dedupe === undefined &&
            (runWindow?.accepted.filter((entry) => DateTime.toEpochMillis(now) - entry.at < 60_000)
              .length ?? 0) >= WEBHOOK_RATE_LIMIT_PER_MINUTE
          ) {
            if ((yield* takeRateSlot(task.id, DateTime.toEpochMillis(now))) === "first_rejected")
              yield* log("rate_limited");
            yield* observe("rate_limited");
            return { _tag: "rate_limited", outcome: "rate_limited" } as const;
          }
          const reserve = takeRateSlot(task.id, DateTime.toEpochMillis(now)).pipe(
            Effect.flatMap((slot) => (slot === "allowed" ? Effect.void : Effect.fail(slot))),
          );
          const checkCapacity = Effect.gen(function* () {
            const [row] = yield* sql<{
              count: number;
            }>`SELECT COUNT(*) AS count FROM scheduled_task_webhook_pending
              WHERE task_id = ${task.id} AND state IN ('pending', 'dispatching', 'running')`;
            if ((row?.count ?? 0) >= WEBHOOK_MAX_QUEUED_PER_TASK)
              return yield* Effect.fail("queue_full" as const);
          }).pipe(
            Effect.mapError((cause) => (cause === "queue_full" ? cause : dedupeError(cause))),
          );
          // Its run would find no task, or one that is paused: the sender hears so instead of "accepted".
          const stillTaken = Effect.gen(function* () {
            const kept = yield* tasks.get(task.id);
            // Nor does it start one whose address was deleted since, even if it has another by now.
            if (
              kept?.row.created_at !== task.createdAt ||
              kept.row.webhook_token !== row.webhook_token
            )
              return yield* Effect.fail("not_found" as const);
            // Paused since it was read: its calls were dropped then, and this one comes after.
            if (kept.row.enabled === 0) return yield* Effect.fail("disabled" as const);
          });
          const admit = <A, E>(effect: Effect.Effect<A, E>) =>
            sql.withTransaction(Effect.andThen(stillTaken, effect)).pipe(
              Effect.catch((cause) =>
                cause === "first_rejected" ||
                cause === "rejected" ||
                cause === "queue_full" ||
                cause === "not_found" ||
                cause === "disabled"
                  ? Effect.succeed({
                      outcome:
                        cause === "queue_full"
                          ? ("queue_full" as const)
                          : cause === "not_found"
                            ? ("not_found" as const)
                            : cause === "disabled"
                              ? ("disabled" as const)
                              : ("rate_limited" as const),
                      log: cause === "first_rejected",
                    })
                  : Effect.fail(isScheduledTaskError(cause) ? cause : dedupeError(cause)),
              ),
            );
          // A signed request gives its validation slot back, so its coalesced ones are counted apart.
          const reserveCoalesced = (
            signature === null
              ? Effect.void
              : takeRateSlot(
                  task.id,
                  DateTime.toEpochMillis(now),
                  webhookCoalescedRateWindows,
                ).pipe(
                  Effect.flatMap((slot) => (slot === "allowed" ? Effect.void : Effect.fail(slot))),
                )
          ).pipe(Effect.andThen(takeDedupeLogSlot(task.id, DateTime.toEpochMillis(now))));
          const deduped =
            schedule.dedupe === undefined
              ? "run"
              : yield* admit(
                  Effect.gen(function* () {
                    const outcome = yield* acceptWebhookDedupe(
                      task,
                      request,
                      deliveryId,
                      DateTime.toEpochMillis(now),
                      reserve,
                      reserveCoalesced,
                      checkCapacity,
                      (ownerId) => replaceDeliveryRequest(ownerId, request),
                    ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
                    if (
                      outcome === "pending" ||
                      outcome === "coalesced" ||
                      (outcome === "duplicate" &&
                        (yield* takeDedupeLogSlot(task.id, DateTime.toEpochMillis(now))))
                    )
                      yield* log(outcome === "pending" ? "accepted" : outcome, {
                        signatureVerified: signature !== null,
                      });
                    return outcome;
                  }),
                );
          if (typeof deduped !== "string") {
            yield* refundRejectionSlot;
            if (deduped.outcome === "not_found") return yield* notFound;
            if (deduped.outcome === "disabled") return yield* disabled;
            if (deduped.log) yield* log("rate_limited");
            yield* observe(deduped.outcome);
            return { _tag: "rate_limited", outcome: deduped.outcome } as const;
          }
          if (deduped !== "run") {
            if (signature !== null || (deduped !== "coalesced" && deduped !== "coalesced_unlogged"))
              yield* refundRejectionSlot;
            const outcome =
              deduped === "pending"
                ? "accepted"
                : deduped === "coalesced_unlogged"
                  ? "coalesced"
                  : deduped;
            yield* observe(outcome);
            return { _tag: "accepted", deliveryId, outcome } as const;
          }
          const frameId = yield* random.randomBytes(6).pipe(
            Effect.map((bytes) => Buffer.from(bytes).toString("hex")),
            Effect.mapError((cause) => taskError("Could not generate frame id.", { cause })),
          );
          const rendered = renderWebhookPrompt(task.prompt, request, frameId);
          // Providers trim the prompt before checking, so whitespace around
          // it is free.
          if (rendered.prompt.trim().length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
            yield* refundRejectionSlot;
            const slot = yield* takeRateSlot(
              task.id,
              DateTime.toEpochMillis(now),
              webhookTooLongRateWindows,
            );
            if (slot !== "allowed") {
              if (slot === "first_rejected") yield* log("rate_limited");
              yield* observe("rate_limited");
              return { _tag: "rate_limited", outcome: "rate_limited" } as const;
            }
            yield* log("dispatch_failed", {
              signatureVerified: signature !== null,
              missing: rendered.missing,
              renderedPrompt: rendered.prompt,
              error: PROMPT_TOO_LONG,
            });
            yield* releaseReplay(deliveryId);
            yield* observe("prompt_too_long");
            return {
              _tag: "accepted" as const,
              deliveryId,
              outcome: "prompt_too_long" as const,
            };
          }
          yield* refundRejectionSlot;
          const admitted = yield* admit(
            Effect.gen(function* () {
              const outcome = yield* acceptImmediateWebhookDedupe(
                task,
                request,
                deliveryId,
                DateTime.toEpochMillis(now),
                // Bound the calls one task holds, so steady traffic to a stuck task cannot pile up.
                Effect.andThen(checkCapacity, reserve),
              ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
              if (outcome === "duplicate") {
                if (yield* takeDedupeLogSlot(task.id, DateTime.toEpochMillis(now)))
                  yield* log("duplicate", { signatureVerified: signature !== null });
              } else
                yield* log("accepted", {
                  signatureVerified: signature !== null,
                  missing: rendered.missing,
                  renderedPrompt: rendered.prompt,
                });
              return outcome;
            }),
          );
          if (typeof admitted !== "string") {
            if (admitted.outcome === "not_found") return yield* notFound;
            if (admitted.outcome === "disabled") return yield* disabled;
            if (admitted.log) yield* log("rate_limited");
            yield* observe(admitted.outcome);
            return {
              _tag: "rate_limited",
              outcome: admitted.outcome,
            } as const;
          }
          if (admitted === "duplicate") {
            yield* observe("duplicate");
            return {
              _tag: "accepted",
              deliveryId,
              outcome: "duplicate",
            } as const;
          }
          yield* observe("accepted");
          yield* Effect.forkIn(inTurn(task.id), serviceScope);
          return { _tag: "accepted" as const, deliveryId, outcome: "accepted" as const };
        }).pipe(Effect.onError(() => releaseReplay(deliveryId).pipe(Effect.ignore))),
      );
    });

    /** Runs a task's stored calls, oldest first: each goes once the one before it was sent. */
    const dispatchCalls = Effect.fnUntraced(function* (taskId: ScheduledTaskId) {
      while (true) {
        // A run it had begun before calls could start it goes first: the next tick looks again.
        if ((yield* Ref.get(activeRuns)).has(taskId)) return;
        if ((putOffUntil.get(taskId) ?? 0) > DateTime.toEpochMillis(yield* localNow)) return;
        const [entry] = yield* sql<{
          delivery_id: string;
          task_json: string;
          request_json: string;
          state: string;
        }>`
          SELECT delivery_id, task_json, request_json, state FROM scheduled_task_webhook_pending
          WHERE task_id = ${taskId} AND state IN ('dispatching', 'running', 'completed', 'failed') ORDER BY due_at, rowid LIMIT 1
        `.pipe(NodeSqliteClient.readOnly);
        if (entry === undefined) return;
        const remove = sql`DELETE FROM scheduled_task_webhook_pending WHERE delivery_id = ${entry.delivery_id}`;
        if (entry.state === "completed" || entry.state === "failed") {
          if (entry.state === "failed") {
            yield* markDeliveryFailed(entry.delivery_id, "The run failed to start.");
            yield* releaseFailedDelivery(entry.delivery_id);
          }
          yield* remove;
          continue;
        }
        const prepared = yield* Effect.gen(function* () {
          // A running row was already sent, so recovery keeps the prompt it was sent with.
          const current = entry.state === "dispatching" ? yield* findTask(taskId) : null;
          const snapshot = yield* decodePendingTask(entry.task_json);
          // The snapshot keeps the identity runTask checks; the prompt is the one saved now.
          const task =
            current?.createdAt === snapshot.createdAt && current.prompt !== snapshot.prompt
              ? { ...snapshot, prompt: current.prompt }
              : snapshot;
          const request = yield* decodePendingRequest(entry.request_json);
          const frameId = Buffer.from(yield* random.randomBytes(6)).toString("hex");
          return {
            task,
            taskJson: task === snapshot ? null : yield* encodePendingTask(task),
            rendered: renderWebhookPrompt(task.prompt, request, frameId),
          };
        }).pipe(Effect.exit);
        if (Exit.isFailure(prepared)) {
          if (Cause.hasInterruptsOnly(prepared.cause))
            return yield* Effect.failCause(prepared.cause);
          yield* markDeliveryFailed(
            entry.delivery_id,
            "The pending webhook payload could not be prepared.",
          );
          yield* releaseFailedDelivery(entry.delivery_id);
          yield* remove;
          continue;
        }
        const { task, taskJson, rendered } = prepared.value;
        if (rendered.prompt.trim().length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
          yield* markDeliveryFailed(entry.delivery_id, PROMPT_TOO_LONG);
          yield* releaseFailedDelivery(entry.delivery_id);
        } else {
          if (taskJson !== null)
            yield* sql`UPDATE scheduled_task_webhook_pending SET task_json = ${taskJson} WHERE delivery_id = ${entry.delivery_id}`;
          yield* sql`UPDATE scheduled_task_webhook_deliveries SET outcome = 'accepted', error = NULL, rendered_prompt = ${loggedWebhookPrompt(yield* secrets, rendered.prompt)}, missing_fields_json = ${encodeMissingFieldsJson(rendered.missing)} WHERE delivery_id = ${entry.delivery_id}
            AND delivery_id IN (SELECT delivery_id FROM scheduled_task_webhook_pending)`;
          if (!(yield* runWebhookDelivery(task, entry.delivery_id, rendered.prompt))) return;
        }
        yield* remove;
      }
    });
    const inTurn = (taskId: ScheduledTaskId) =>
      webhookPermit(taskId).pipe(
        Effect.flatMap((permit) => dispatchCalls(taskId).pipe(permit.withPermits(1))),
        Effect.catch((cause) => Effect.logWarning("Pending webhook dispatch failed", { cause })),
        Effect.withSpan("ScheduledTaskService.dispatchPendingWebhook", { root: true }),
      );

    const dispatchPending = Effect.fn("ScheduledTaskService.dispatchPendingWebhooks", {
      attributes: routineSpan,
    })(function* () {
      const now = DateTime.toEpochMillis(yield* localNow);
      if (yield* pendingWebhooks.isIdle(now)) return;
      const readVersion = yield* pendingWebhooks.version;
      yield* sql`UPDATE scheduled_task_webhook_pending SET state = 'dispatching' WHERE state = 'pending' AND due_at <= ${now}`;
      const tasks = yield* sql<{ task_id: ScheduledTaskId }>`
        SELECT DISTINCT task_id FROM scheduled_task_webhook_pending WHERE state IN ('dispatching', 'running', 'completed', 'failed')
      `.pipe(NodeSqliteClient.readOnly);
      // Workers can leave rows behind to retry, so keep polling while any are claimed.
      if (tasks.length === 0) {
        const [next] = yield* sql<{ due_at: number | null }>`
          SELECT MIN(due_at) AS due_at FROM scheduled_task_webhook_pending WHERE state = 'pending'
        `.pipe(NodeSqliteClient.readOnly);
        yield* pendingWebhooks.record(readVersion, next?.due_at ?? Infinity, now);
      }
      yield* Effect.forEach(
        tasks,
        ({ task_id: taskId }) => {
          // The worker owns its reservation, so an interrupt anywhere still releases it.
          return Effect.acquireUseRelease(
            Ref.modify(pendingInFlight, (active) =>
              active.has(taskId)
                ? ([false, active] as const)
                : ([true, new Set(active).add(taskId)] as const),
            ),
            (reserved) => (reserved ? inTurn(taskId) : Effect.void),
            (reserved) =>
              reserved
                ? Ref.update(pendingInFlight, (active) => {
                    const next = new Set(active);
                    next.delete(taskId);
                    return next;
                  })
                : Effect.void,
          ).pipe(Effect.forkIn(serviceScope));
        },
        { discard: true },
      );
    });
    yield* scheduler.register("webhook-coalescing", dispatchPending());

    return ScheduledTaskService.of({
      list,
      subscribeList,
      upsert,
      setEnabled,
      delete: deleteTask,
      deleteForThread,
      deleteForBot,
      setThreadTasksBot,
      moveThreadTasks,
      runNow,
      startNow,
      turnOnRefusal,
      publishRefusal,
      rotateWebhookToken,
      listWebhookDeliveries,
      getWebhookDelivery,
      triggerWebhook,
    });
  }),
);
