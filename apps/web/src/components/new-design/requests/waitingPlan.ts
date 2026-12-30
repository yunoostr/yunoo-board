import type { ThreadStructureVisibleTurnItem } from "@yunoo/client-runtime/state/models";
import type { PlanId, ThreadId } from "@yunoo/contracts";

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
