import type { ThreadFeedEntry } from "@yunoo/client-runtime/work-log/thread-feed";
import { resolveUserMessagePresentation } from "@yunoo/client-runtime/user-message";

export interface ThreadReply {
  readonly messageId: string;
  readonly text: string;
}

/** The assistant's latest finished reply that has words to read, or null. */
export function lastReadableReply(feed: ReadonlyArray<ThreadFeedEntry>): ThreadReply | null {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (entry?.type !== "message" || entry.message.role !== "assistant") continue;
    if (entry.message.streaming) return null;
    const text = resolveUserMessagePresentation(entry.message).text;
    if (text.trim().length > 0) return { messageId: entry.message.id, text };
  }
  return null;
}
