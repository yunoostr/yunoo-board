import type { ThreadStructureThread } from "@yunoo/client-runtime/state/models";
import { queuedThreadMessage } from "@yunoo/client-runtime/state/queued-thread";

import type { TimelineEntry } from "../../session-logic";

/** The timeline of a thread that has not started: the message it starts with. Null once it did. */
export function queuedThreadEntries(
  thread: Pick<ThreadStructureThread, "queue" | "createdBy" | "creationSource"> | undefined,
): ReadonlyArray<TimelineEntry> | null {
  const queued = queuedThreadMessage(thread);
  if (queued === null) return null;
  const { id, text, attachments, context, createdAt, origin } = queued;
  return [
    {
      id,
      kind: "message",
      createdAt,
      message: {
        id,
        role: "user",
        text,
        ...(context === undefined ? {} : { context }),
        ...(attachments.length === 0 ? {} : { attachments }),
        runId: null,
        streaming: false,
        ...origin,
        createdAt,
        updatedAt: createdAt,
      },
    },
  ];
}
