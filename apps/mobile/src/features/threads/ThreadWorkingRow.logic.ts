import {
  type ThreadFeedEntry,
  workEntryRowLabel,
} from "@yunoo/client-runtime/work-log/thread-feed";
import type { useMessages } from "gt-react-native";

/** The label of the last tool call of the turn in progress; null before the agent has done any. */
export function latestActivityLabel(
  feed: ReadonlyArray<ThreadFeedEntry>,
  resolve: ReturnType<typeof useMessages>,
): string | null {
  for (let index = feed.length - 1; index >= 0; index--) {
    const entry = feed[index];
    if (entry?.type === "message" && entry.message.role === "user") return null;
    if (entry?.type !== "activity-group") continue;
    const activity = entry.activities.findLast((candidate) => candidate.toolLike);
    if (activity) return workEntryRowLabel(activity.workEntry, false, resolve).trim() || null;
  }
  return null;
}
