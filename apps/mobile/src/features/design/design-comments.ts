import {
  designCommentStore,
  type FileComments,
  type SentComments,
} from "@yunoo/client-runtime/state/design-comments";
import type { DesignTarget, EnvironmentId } from "@yunoo/contracts";
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";

const NAME = "design-comments.json";
/** What the file holds. This process is the only one that writes it. */
let held: string | null | undefined;

/** Beside the client cache, so clearing cached data keeps what was not sent. */
export const designComments = designCommentStore({
  read: () => {
    if (held === undefined) {
      const file = new File(Paths.document, NAME);
      held = file.exists ? file.textSync() : null;
    }
    return held;
  },
  write: (text) => {
    const next = new File(Paths.document, `${NAME}.tmp`);
    next.writeSync(text);
    next.moveSync(new File(Paths.document, NAME), { overwrite: true });
    held = text;
  },
});

/** Names a file and its server. */
export const commentsKey = (environmentId: EnvironmentId, target: DesignTarget) =>
  `${environmentId}:${target.type}:${target.type === "project" ? target.projectId : target.threadId}`;

export const useDesignComments = (fileKey: string): FileComments =>
  useSyncExternalStore(designComments.subscribe, () => designComments.read(fileKey));

const inFlight = new Set<string>();

/**
 * Hands the comments to the phone's outbox, which sends them once the machine answers, even from
 * another page or after a restart. False when the phone could not write them down: they are then
 * still here. Null for a message that is being handed over already.
 */
export async function handOver(fileKey: string, sent: SentComments): Promise<boolean | null> {
  const { commandId, records } = sent;
  if (inFlight.has(commandId)) return null;
  inFlight.add(commandId);
  const isQueued = await enqueueThreadOutboxMessage({
    environmentId: sent.environmentId,
    threadId: sent.threadId,
    messageId: sent.messageId,
    commandId,
    text: sent.text,
    context: { version: 1, records },
    attachments: [],
    runtimeMode: sent.runtimeMode,
    interactionMode: sent.interactionMode,
    // Never into the work in progress: that one may change the whole design.
    dispatchMode: "queue",
    createdAt: new Date().toISOString(),
  }).then(
    () => true,
    () => false,
  );
  inFlight.delete(commandId);
  designComments.endSending(fileKey, commandId, isQueued);
  return isQueued;
}
