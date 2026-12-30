import type { ThreadStructureVisibleTurnItem } from "@yunoo/client-runtime/state/models";
import type { OrchestrationV2PlanArtifact, PlanId, ThreadId } from "@yunoo/contracts";

/** A plan, and the thread it was made in. */
export interface PlanRef {
  readonly threadId: ThreadId;
  readonly planId: PlanId;
}

/** The plan a thread ends on, while nothing has been said about it. */
export function waitingPlan(
  rows: ReadonlyArray<Pick<ThreadStructureVisibleTurnItem, "item" | "sourceThreadId">>,
): PlanRef | null {
  const last = rows.findLast(
    ({ item }) => item.type === "proposed_plan" || item.type === "user_message",
  );
  return last?.item.type === "proposed_plan" &&
    !last.item.streaming &&
    last.item.markdown.trim() !== ""
    ? { threadId: last.sourceThreadId, planId: last.item.planId }
    : null;
}

/**
 * Whether the server still takes an acceptance of this very plan in this thread. It does not for
 * one that "Edit from here" brought back, which stays accepted or replaced, nor for the plan a fork
 * shows, which belongs to the thread it comes from. A plain message says yes to those.
 */
export function isOpenPlan(
  plan: PlanRef,
  threadId: ThreadId | null,
  plans: ReadonlyArray<Pick<OrchestrationV2PlanArtifact, "id" | "threadId" | "status">>,
): boolean {
  return (
    plan.threadId === threadId &&
    plans.some(
      (made) =>
        made.id === plan.planId && made.threadId === plan.threadId && made.status === "active",
    )
  );
}
