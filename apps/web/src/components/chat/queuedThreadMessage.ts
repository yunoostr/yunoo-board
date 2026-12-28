import type { ThreadStructureThread } from "@yunoo/client-runtime/state/models";

import type { TimelineEntry } from "../../session-logic";

/**
 * The timeline of a thread that has not started: the message it starts with, which the server keeps
 * on the thread until then. Null once it started, when that message is in the timeline itself.
 */
export function queuedThreadEntries(
  thread: Pick<ThreadStructureThread, "queue" | "createdBy" | "creationSource"> | undefined,
): ReadonlyArray<TimelineEntry> | null {
  const queue = thread?.queue;
  if (thread === undefined || queue == null) return null;
  const { messageId, text, attachments, context, senderThreadId, scheduledTaskId } = queue.message;
  return [
    {
      // The id it keeps once sent, so the row stays in place when the thread starts.
      id: messageId,
      kind: "message",
      createdAt: queue.queuedAt,
      message: {
        id: messageId,
        role: "user",
        text,
        ...(context === undefined ? {} : { context }),
        ...(attachments.length === 0 ? {} : { attachments }),
        runId: null,
        streaming: false,
        createdBy: thread.createdBy,
        creationSource: thread.creationSource,
        ...(senderThreadId === undefined ? {} : { senderThreadId }),
        ...(scheduledTaskId === undefined ? {} : { scheduledTaskId }),
        createdAt: queue.queuedAt,
        updatedAt: queue.queuedAt,
      },
    },
  ];
}
