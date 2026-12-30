import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import type {
  EnvironmentId,
  InboxItem,
  InboxOutcome,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import { useCallback, useState } from "react";

import { useInboxItemForThread } from "./inbox";
import { inboxDecisionCoversItem, sentDecisionsAtom } from "./inbox-decision";

/** The request an item waits on, when the thread has a card for it. */
const requestIdOf = (item: InboxItem): RuntimeRequestId | null =>
  item.kind === "question" || item.kind === "approval" ? item.requestId : null;

export interface AnsweredInboxDecision {
  readonly entry: EnvironmentInboxItem;
  readonly outcome: InboxOutcome;
  /** What the owner typed, when the answer was a text. */
  readonly text: string | undefined;
}

/**
 * The decision of a thread, from the moment it waits to the line that says it was answered: the
 * block stays up while the answer is on its way, and goes when another device answers first.
 */
export function useThreadInboxDecision(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
  /** The thread shows its own questions and approvals itself: only the other decisions stand here. */
  threadAsks = false,
) {
  const waiting = useInboxItemForThread(environmentId, threadId);
  const pending =
    waiting !== null &&
    inboxDecisionCoversItem(waiting.item) &&
    !(threadAsks && requestIdOf(waiting.item) !== null)
      ? waiting
      : null;
  const [heldState, setHeld] = useState<EnvironmentInboxItem | null>(null);
  const [answeredState, setAnswered] = useState<AnsweredInboxDecision | null>(null);
  const sent = useAtomValue(sentDecisionsAtom);

  // The route keeps this component when another thread opens, so what was kept for a thread
  // must not show in the next.
  const ofThread = (entry: EnvironmentInboxItem | undefined) =>
    entry !== undefined &&
    entry.environmentId === environmentId &&
    entry.item.threadId === threadId;
  const held = ofThread(heldState ?? undefined) ? heldState : null;
  const answered = ofThread(answeredState?.entry) ? answeredState : null;

  if (pending !== null && held?.item.id !== pending.item.id) setHeld(pending);

  // Answered here, the item reads as done at once: the block holds until the server takes it.
  const answeredHeld = answered !== null && answered.entry.item.id === held?.item.id;
  const sending =
    held !== null &&
    !answeredHeld &&
    sent.some(
      (decision) => decision.environmentId === held.environmentId && decision.id === held.item.id,
    );
  const block = pending ?? (sending ? held : null);
  const line = block === null && answeredHeld ? answered : null;

  const onSent = useCallback(
    ({ outcome, text }: { readonly outcome: InboxOutcome; readonly text: string | undefined }) => {
      if (held !== null) setAnswered({ entry: held, outcome, text });
    },
    [held],
  );

  const covered = [block?.item, line?.entry.item].flatMap((item) => {
    const requestId = item === undefined ? null : requestIdOf(item);
    return requestId === null ? [] : [requestId];
  });

  return { block, answered: line, onSent, covered };
}
