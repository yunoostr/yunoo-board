import {
  type AutomationStep,
  type AutomationTrigger,
  isRuntimeModeAbove,
  type RuntimeMode,
  ScheduledTask,
  ScheduledTaskSchedule,
  scheduledTaskScheduleOf,
} from "@yunoo/contracts";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export type PromptStep = Extract<AutomationStep, { readonly type: "prompt" }>;
export type TaskTrigger = Extract<AutomationTrigger, { readonly type: "scheduledTask" }>;
export type ScheduleKind = ScheduledTaskSchedule["type"];

const { modelSelection, runtimeMode, workspaceStrategy } = ScheduledTask.fields;
const readModel = Schema.decodeUnknownOption(modelSelection);
const readAccess = Schema.decodeUnknownOption(runtimeMode);
const readWorkspace = Schema.decodeUnknownOption(workspaceStrategy);
const workspaceJson = Schema.encodeSync(Schema.toCodecJson(workspaceStrategy));
/** How a scheduled task runs, each setting apart: null for one a newer version wrote. */
export const runsWith = (step: PromptStep) => ({
  model: Option.getOrNull(readModel(step.modelSelection)),
  access: Option.getOrNull(readAccess(step.runtimeMode)),
  workspace: Option.getOrNull(readWorkspace(step.workspaceStrategy)),
});

const HOUR_MS = 3_600_000;
const SOON_MS = 15 * 60_000;
/** What a schedule of this kind starts as: `published` when it is the one that runs. */
export const startSchedule = (
  kind: Exclude<ScheduleKind, "webhook">,
  published: ScheduledTaskSchedule | null,
  now: number,
): ScheduledTaskSchedule => {
  if (published?.type === kind) return published;
  switch (kind) {
    case "fixed_time":
      return { type: kind, timeOfDay: "09:00", weekdays: [1] };
    case "interval":
      return { type: kind, everyMs: HOUR_MS };
    case "once":
      // The next full hour, with the time left to publish it.
      return {
        type: kind,
        runAt: new Date(Math.ceil((now + SOON_MS) / HOUR_MS) * HOUR_MS).toISOString(),
      };
  }
};
/** A schedule as the graph of its automation has it. */
export const scheduleJson = Schema.encodeSync(Schema.toCodecJson(ScheduledTaskSchedule));
export const scheduleOf = (trigger: AutomationTrigger | null | undefined) =>
  trigger?.type === "scheduledTask" ? scheduledTaskScheduleOf(trigger) : null;

/** The scheduled task an automation holds, as the server has it. */
export type HeldTask = Pick<ScheduledTask, "id" | "projectId" | "threadId" | "workspaceStrategy">;

/** Whether `step` still sends in the thread its task is bound to: one belongs to its project. */
export const staysInThread = (task: HeldTask, step: PromptStep) =>
  task.threadId !== null && step.threadMode !== "new_thread" && step.project === task.projectId;

/** What each run starts from: the branch as its remote has it. */
export const freshWorktree = (baseRef: string) =>
  ({ type: "worktree", baseRef, startFromOrigin: true }) as const;
/** Whether a task runs in the same project, thread and workspace in both, whatever it is asked. */
export const isInSamePlace = (one: PromptStep, other: PromptStep) =>
  one.project === other.project &&
  one.threadMode === other.threadMode &&
  Equal.equals(one.workspaceStrategy, other.workspaceStrategy);
/** The project or the kind of thread a task is moved to. */
export type TaskMove = Partial<Pick<PromptStep, "project" | "threadMode">>;
/**
 * `step` moved, and whether it then runs in a new worktree, whose branch its project has yet to
 * tell. A checkout is its project's own, and a task that leaves its thread keeps out of the shared
 * folder, as it does in the settings. Back where its task runs, it runs as that task does.
 */
export const movedTo = (
  task: HeldTask,
  step: PromptStep,
  to: TaskMove,
): { readonly next: PromptStep; readonly needsBranch: boolean } => {
  const next = { ...step, ...to };
  const stayed = staysInThread(task, step);
  const stays = staysInThread(task, next);
  const isRoot = runsWith(step).workspace?.type === "root";
  if (next.project !== step.project && next.project !== task.projectId) {
    return { next, needsBranch: !isRoot || stayed };
  }
  const isBack = next.project !== step.project || (stays && !stayed);
  const isOut = task.threadId !== null && !stays;
  if (!isBack) return { next, needsBranch: stayed && isOut && isRoot };
  return isOut && task.workspaceStrategy.type === "root"
    ? { next, needsBranch: true }
    : {
        next: { ...next, workspaceStrategy: workspaceJson(task.workspaceStrategy) },
        needsBranch: false,
      };
};
/** What it may do when it runs: no more than its bot, and in its thread, as that thread. */
export const accessWhenRun = (
  step: PromptStep,
  bot: { readonly permissions: RuntimeMode } | undefined,
  /** Null while it is not read. Undefined: it opens a thread. */
  thread: { readonly runtimeMode: RuntimeMode } | null | undefined,
): RuntimeMode | null => {
  if (thread !== undefined) return thread?.runtimeMode ?? null;
  const { access } = runsWith(step);
  return access !== null && bot !== undefined && isRuntimeModeAbove(access, bot.permissions)
    ? bot.permissions
    : access;
};
