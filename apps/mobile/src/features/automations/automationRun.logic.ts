import {
  AUTOMATION_TRIGGER_ID,
  type AutomationGraph,
  type AutomationStep,
  TRIGGER_BODY,
  type WorkflowRunDetail,
  type WorkflowRunStatus,
  type WorkflowStep,
} from "@yunoo/contracts";
import type { WorkflowRunFollowed } from "@yunoo/client-runtime/workflows";
import type * as Schema from "effect/Schema";

/** Where a run stands on one step of its graph; `cut` when the run ended or was paused on it. */
export type RanState = "none" | "running" | "waiting" | "done" | "failed" | "cut";

/** What a run did with one step of its graph. */
export interface RanStep {
  readonly state: RanState;
  /** The engine's step of the same name, which holds the result. */
  readonly main: WorkflowStep | undefined;
  /** The one that failed: the step itself, or a part of it such as `ask/open`. */
  readonly failed: WorkflowStep | undefined;
  /** When a wait is over, as an ISO time. */
  readonly until: string | null;
}

/**
 * Whether a waiting run waits for a person: not for its bot, a delay, a workflow or its turn.
 * `type` is the type of the step it is on, when known.
 */
export const waitsForPerson = (status: string, detail: string | null, type?: string) =>
  status === "waiting" &&
  type !== "wait" &&
  type !== "workflow" &&
  !/^(agent|away|sleep|queue) /.test(detail ?? "");

const ENDED: ReadonlySet<WorkflowRunStatus> = new Set<WorkflowRunStatus>([
  "completed",
  "stopped",
  "skipped",
  "cancelled",
]);

/** Whether a run is over: nothing more comes of it. */
export const hasEnded = (status: WorkflowRunStatus) => ENDED.has(status);

/** The parts the engine runs after a step's own result, without which it is not over. */
const LAST_PART: Readonly<Record<string, string>> = { bot: "uses", approval: "close" };

/** Whether the workflow a step ran was stopped, and so gave it nothing. */
export const ranStopped = (step: Pick<AutomationStep, "type">, result: Schema.Json) =>
  step.type === "workflow" &&
  typeof result === "object" &&
  result !== null &&
  "outcome" in result &&
  (result["outcome"] === "cancelled" || result["outcome"] === "stopped");

/** What the run did with a step. */
export function ranStep(
  detail: WorkflowRunFollowed,
  step: Pick<AutomationStep, "id" | "type"> | { readonly id: string; readonly type: "trigger" },
): RanStep {
  const own = detail.steps.filter(
    (each) => each.name === step.id || each.name.startsWith(`${step.id}/`),
  );
  const main = own.find((each) => each.name === (step.type === "trigger" ? TRIGGER_BODY : step.id));
  // Stopping a run marks what it was doing as failed: that step did not fail, it was cut short.
  // Resumed, a run is on its failed step again a moment before the step says so.
  const failed = own.findLast(
    (each) =>
      each.status === "failed" &&
      detail.run.status !== "running" &&
      detail.run.status !== "waiting" &&
      !(detail.run.status === "cancelled" && each.detail === "cancelled"),
  );
  const wakes = own.find((each) => each.name === `${step.id}/until`)?.result;
  const last = LAST_PART[step.type];
  const closing =
    last === undefined ? main : own.find((each) => each.name === `${step.id}/${last}`);
  const state = ((): RanState => {
    if (own.length === 0) return "none";
    if (failed !== undefined) return "failed";
    const over = closing?.status === "completed" || detail.run.status === "completed";
    if (main?.status === "completed" && over) return "done";
    if (detail.run.status === "paused" || hasEnded(detail.run.status)) return "cut";
    return step.type === "wait" ||
      detail.pausedBelow?.some((each) => each.step === step.id) === true ||
      detail.asksBelow?.some((each) => each.step === step.id) === true ||
      (step.type === "approval" && main?.status === "running") ||
      detail.run.detail === `asks ${step.id}`
      ? "waiting"
      : "running";
  })();
  return { state, main, failed, until: typeof wakes === "string" ? wakes : null };
}

/** What the run did with what started it: read its description, when a step uses it. */
export function ranTrigger(detail: WorkflowRunDetail): RanStep {
  const ran = ranStep(detail, { id: AUTOMATION_TRIGGER_ID, type: "trigger" });
  return ran.state === "none" ? { ...ran, state: "done" } : ran;
}

/** What the trigger and each step gave, by step id, as the steps after them read it. */
export const ranResults = (
  graph: AutomationGraph,
  detail: WorkflowRunDetail,
  trigger: Readonly<Record<string, Schema.Json>> | null,
): Readonly<Record<string, Schema.Json>> => {
  const body = detail.steps.find((each) => each.name === TRIGGER_BODY)?.result ?? null;
  return Object.fromEntries([
    [AUTOMATION_TRIGGER_ID, body === null ? trigger : { ...trigger, body }],
    ...graph.steps.flatMap((step) => {
      const name = step.type === "bot" ? `${step.id}/uses` : step.id;
      const found = detail.steps.find((each) => each.name === name);
      return found === undefined ? [] : [[step.id, found.result] as const];
    }),
  ]);
};

/**
 * The issue or the pull request a step touched: the one its address names, as a step corrected in
 * the run may have read another first.
 */
export const touchedBy = (
  step: AutomationStep,
  detail: WorkflowRunDetail,
  address: string | undefined,
) => {
  const seen = detail.references.filter(
    ({ kind, steps }) =>
      kind !== "url" &&
      kind !== "thread" &&
      steps.some((name) => name === step.id || name.startsWith(`${step.id}/`)),
  );
  return seen.find(({ url }) => url === address) ?? seen[0];
};

/** Where to read the comment a step posted, when its tracker said. */
export const commentUrl = (detail: WorkflowRunDetail, step: AutomationStep): string | undefined => {
  const result = detail.steps.find((each) => each.name === step.id)?.result ?? null;
  return typeof result === "object" &&
    result !== null &&
    "commented" in result &&
    typeof result["url"] === "string"
    ? result["url"]
    : undefined;
};

/** The path a branching step took; undefined before it did, and for a step with one path. */
export function branchTaken(step: AutomationStep, ran: RanStep): "yes" | "no" | undefined {
  if (ran.state !== "done") return undefined;
  const result = ran.main?.result ?? null;
  if (step.type === "condition") return result === "yes" ? "yes" : "no";
  if (step.type !== "approval") return undefined;
  const approved =
    typeof result === "object" && result !== null && "choice" in result
      ? result.choice === "approve"
      : step.onTimeout === "approve";
  return approved ? "yes" : "no";
}

/**
 * The steps a run came to, in order: from what started it, by the path each of them took. One it
 * stopped on is always there.
 */
export function stepsTaken(
  graph: AutomationGraph,
  detail: WorkflowRunDetail,
): ReadonlyArray<{ readonly step: AutomationStep; readonly ran: RanStep }> {
  const taken: Array<{ readonly step: AutomationStep; readonly ran: RanStep }> = [];
  const take = (step: AutomationStep) => {
    const ran = ranStep(detail, step);
    if (ran.state === "none") return null;
    taken.push({ step, ran });
    return ran;
  };
  const after = (from: string, branch: "yes" | "no" | undefined) => {
    const to = graph.links.find(
      (link) => link.from === from && (link.branch ?? undefined) === branch,
    )?.to;
    return taken.some(({ step }) => step.id === to)
      ? undefined
      : graph.steps.find((step) => step.id === to);
  };
  let next = after(AUTOMATION_TRIGGER_ID, undefined);
  while (next !== undefined) {
    const ran = take(next);
    next = ran?.state === "done" ? after(next.id, branchTaken(next, ran)) : undefined;
  }
  for (const step of graph.steps) {
    if (!taken.some((each) => each.step === step) && ranStep(detail, step).state === "failed") {
      take(step);
    }
  }
  return taken;
}

/** Where the run stopped, when it did: on a step, or on what started it. */
export const stoppedOn = (graph: AutomationGraph, detail: WorkflowRunDetail) => {
  const found = [
    { id: AUTOMATION_TRIGGER_ID, ran: ranTrigger(detail) },
    ...graph.steps.map((step) => ({ id: step.id, ran: ranStep(detail, step) })),
  ].find(({ ran }) => ran.state === "failed");
  return found === undefined ? null : { id: found.id, failure: found.ran.failed?.failure };
};

/** The steps the run finished. */
export const doneSteps = (graph: AutomationGraph, detail: WorkflowRunDetail) =>
  graph.steps.filter((step) => ranStep(detail, step).state === "done");

/** How many whole days before `now` a moment was, on this phone's calendar. */
export function daysAgo(iso: string, now: number): number {
  const midnight = (at: Date) => Date.UTC(at.getFullYear(), at.getMonth(), at.getDate());
  return Math.round((midnight(new Date(now)) - midnight(new Date(iso))) / 86_400_000);
}
