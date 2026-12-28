// A scheduled task as the database has it, and the task it is.
import { ScheduledTask, ScheduledTaskError, ScheduledTaskId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { nextScheduledRunAt } from "./Schedule.ts";

export const WEBHOOK_ROUTE_PREFIX = "/api/hooks";

/** What a task is set to do: its automation's graph holds it. */
export interface TaskSettings {
  readonly title: string;
  readonly prompt: string;
  readonly schedule_json: string;
  readonly project_id: string;
  readonly thread_mode: string;
  readonly bot_id: string | null;
  readonly workspace_strategy_json: string;
  readonly model_selection_json: string;
  readonly runtime_mode: string;
  readonly interaction_mode: string;
}

/** The rest of a task: where it is at, and its webhook address. */
export interface TaskState {
  readonly enabled: number;
  readonly thread_id: string | null;
  readonly created_by: string;
  readonly creation_source: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly next_run_at: string | null;
  readonly last_run_at: string | null;
  readonly last_run_status: string;
  readonly last_run_error: string | null;
  readonly run_count: number;
  readonly last_run_webhook_delivery_id: string | null;
  readonly pending_outcome_thread_id: string | null;
  readonly pending_outcome_message_id: string | null;
  readonly webhook_token: string | null;
  readonly webhook_secret: string | null;
}

export interface ScheduledTaskRow extends TaskSettings, TaskState {
  readonly task_id: string;
}

const decodeTask = Schema.decodeUnknownEffect(ScheduledTask);
const decodeTaskId = Schema.decodeUnknownOption(ScheduledTaskId);
const decodeScheduleJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ScheduledTask.fields.schedule),
);
const decodeWorkspaceStrategyJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ScheduledTask.fields.workspaceStrategy),
);
const decodeModelSelectionJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ScheduledTask.fields.modelSelection),
);

export function taskError(
  message: string,
  input?: { taskId?: ScheduledTaskId; cause?: unknown; reason?: "changed" },
): ScheduledTaskError {
  return new ScheduledTaskError({
    message,
    ...(input?.taskId === undefined ? {} : { taskId: input.taskId }),
    ...(input?.reason === undefined ? {} : { reason: input.reason }),
    ...(input?.cause === undefined ? {} : { cause: input.cause }),
  });
}

function webhookEndpoint(
  row: Pick<ScheduledTaskRow, "task_id" | "webhook_token" | "webhook_secret">,
): ScheduledTask["webhook"] {
  if (row.webhook_token === null) return undefined;
  return {
    path: `${WEBHOOK_ROUTE_PREFIX}/${encodeURIComponent(row.task_id)}/${row.webhook_token}`,
    url: null,
    hasSecret: row.webhook_secret !== null,
  };
}

// Runs per task row; list and lookup operations already own the span.
export const decodeRow = Effect.fnUntraced(
  function* (row: ScheduledTaskRow) {
    const schedule = yield* decodeScheduleJson(row.schedule_json);
    const webhook = schedule.type === "webhook" ? webhookEndpoint(row) : undefined;
    const workspaceStrategy = yield* decodeWorkspaceStrategyJson(row.workspace_strategy_json);
    const modelSelection = yield* decodeModelSelectionJson(row.model_selection_json);
    return yield* decodeTask({
      id: row.task_id,
      title: row.title,
      prompt: row.prompt,
      enabled: row.enabled === 1,
      schedule,
      projectId: row.project_id,
      threadId: row.thread_id,
      threadMode: row.thread_mode,
      ...(row.bot_id === null ? {} : { botId: row.bot_id }),
      workspaceStrategy,
      modelSelection,
      runtimeMode: row.runtime_mode,
      interactionMode: row.interaction_mode,
      createdBy: row.created_by,
      creationSource: row.creation_source,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      nextRunAt: row.next_run_at,
      lastRunAt: row.last_run_at,
      lastRunStatus: row.last_run_status,
      lastRunError: row.last_run_error,
      runCount: row.run_count,
      ...(webhook === undefined ? {} : { webhook }),
    });
  },
  (effect, row) =>
    effect.pipe(
      Effect.mapError((cause) => {
        const taskId = decodeTaskId(row.task_id);
        return taskError("Could not decode schedule task row.", {
          ...(Option.isSome(taskId) ? { taskId: taskId.value } : {}),
          cause,
        });
      }),
    ),
);

export function iso(value: DateTime.DateTime): string {
  return DateTime.formatIso(DateTime.toUtc(value));
}

export function nextRunAt(
  task: Pick<ScheduledTask, "enabled" | "schedule">,
  from: DateTime.DateTime,
): string | null {
  if (!task.enabled) return null;
  // Decoded intervals can overflow DateTime; unrepresentable occurrences have no next run.
  try {
    const next = nextScheduledRunAt(task.schedule, from);
    return next !== null && Number.isFinite(DateTime.toEpochMillis(next)) ? iso(next) : null;
  } catch {
    return null;
  }
}
