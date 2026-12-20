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

export type WorkingRowTitle =
  | { readonly kind: "working"; readonly name: string }
  | { readonly kind: "bot-activity"; readonly name: string; readonly activity: string }
  | { readonly kind: "agent-activity"; readonly name: string; readonly activity: string };

/**
 * What the row says. A bot is named first and its activity follows; a thread without a bot says
 * its agent works, then the activity. `agentLabel` is null when the thread's provider is not in
 * the server's list, which reads as `unknownAgent`.
 */
export function workingRowTitle(input: {
  readonly botName: string | null;
  readonly agentLabel: string | null;
  readonly unknownAgent: string;
  readonly activity: string | null;
}): WorkingRowTitle {
  const name = input.botName ?? input.agentLabel ?? input.unknownAgent;
  if (input.activity === null) return { kind: "working", name };
  return input.botName === null
    ? { kind: "agent-activity", name, activity: input.activity }
    : { kind: "bot-activity", name, activity: input.activity };
}
