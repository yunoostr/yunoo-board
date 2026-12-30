import type { ThreadStructureVisibleTurnItem } from "@yunoo/client-runtime/state/models";

/** The plan a thread ends on, while nothing has been said about it: its id, or null. */
export function waitingPlanId(
  rows: ReadonlyArray<Pick<ThreadStructureVisibleTurnItem, "item">>,
): string | null {
  const last = rows.findLast(
    ({ item }) => item.type === "proposed_plan" || item.type === "user_message",
  )?.item;
  return last?.type === "proposed_plan" && !last.streaming && last.markdown.trim() !== ""
    ? last.id
    : null;
}
