import { THREAD_WORK_ROW_MIN_HEIGHT } from "../../lib/layout";
import type { ThreadFeedRow } from "./pending-thread-feed";

// Content-driven rows must be measured by LegendList: returning a fixed size
// makes the list skip native measurement entirely.
export const TURN_FOLD_HEIGHT = 42;
const WORK_GROUP_TOGGLE_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;
export const LIVE_STATUS_ROW_HEIGHT = 48;

export function resolveThreadFeedFixedItemSize(
  entryType: ThreadFeedRow["type"],
): number | undefined {
  switch (entryType) {
    case "run-fold":
      return TURN_FOLD_HEIGHT;
    case "work-toggle":
      return WORK_GROUP_TOGGLE_HEIGHT;
    case "live-status":
      return LIVE_STATUS_ROW_HEIGHT;
    case "activity-group":
    case "message":
      return undefined;
  }
}
