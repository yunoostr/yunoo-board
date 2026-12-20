import {
  type InboxDraft,
  type SentInboxDecision,
  recommendedUserInputDrafts,
} from "@yunoo/client-runtime/state/inbox";
import { buildPendingUserInputAnswers } from "@yunoo/client-runtime/state/pending-user-input";
import type { EnvironmentId, InboxItem } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./atom-registry";

/** The decisions sent and not yet published by the server: their items read as done meanwhile. */
export const sentDecisionsAtom = Atom.make<ReadonlyArray<SentInboxDecision>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-inbox-sent-decisions"),
);

/** What the owner typed for an item whose send failed, and why, until it is sent again. */
interface FailedSend {
  readonly draft: InboxDraft | undefined;
  readonly error: string | null;
}
const failedSends = new Map<string, FailedSend>();
/** The items whose answer is on its way: a second press before the first settles is ignored. */
const inFlight = new Set<string>();
const decisionKey = (environmentId: EnvironmentId, id: string) => `${environmentId}/${id}`;

/**
 * Answering an item sends it to "Done" at once, before the server replies. `begin` keeps what
 * was typed and refuses a second answer while the first is in flight; `settle` ends the flight;
 * `rollback` also brings the item back and keeps the draft and the error for `failed`. A decision
 * the server published wins over the provisional one.
 */
export function inboxDecision(
  environmentId: EnvironmentId,
  item: InboxItem,
  onBegin: () => void = () => undefined,
) {
  const key = decisionKey(environmentId, item.id);
  const drop = () => {
    const sent = appAtomRegistry.get(sentDecisionsAtom);
    const decision = sent.find((d) => d.environmentId === environmentId && d.id === item.id);
    appAtomRegistry.set(
      sentDecisionsAtom,
      sent.filter((d) => d !== decision),
    );
    return decision;
  };
  return {
    /** False when this item's previous answer has not settled: nothing is recorded. */
    begin: (outcome: SentInboxDecision["outcome"], draft?: InboxDraft) => {
      if (inFlight.has(key)) return false;
      inFlight.add(key);
      onBegin();
      failedSends.delete(key);
      appAtomRegistry.set(sentDecisionsAtom, [
        ...appAtomRegistry.get(sentDecisionsAtom),
        { environmentId, id: item.id, outcome, doneAt: new Date().toISOString(), draft },
      ]);
      return true;
    },
    settle: () => {
      inFlight.delete(key);
    },
    rollback: (error: string | null) => {
      inFlight.delete(key);
      failedSends.set(key, { draft: drop()?.draft, error });
    },
    /** The draft and error of the last failed send, until the next attempt. */
    failed: (): FailedSend | undefined => failedSends.get(key),
  };
}

/**
 * True when the decision block can answer what the item asks, so that it stands for the card of
 * the thread. A question with several parts and no recommended answer stays on its card.
 */
export function inboxDecisionCoversItem(item: InboxItem): boolean {
  if (item.kind !== "question") return true;
  const recommended = recommendedUserInputDrafts(
    item.questions,
    item.ask?.type === "answer" ? item.ask.recommended : undefined,
  );
  return (
    buildPendingUserInputAnswers(item.questions, recommended) !== null ||
    (item.questions.length === 1 && item.questions[0]?.allowCustomAnswer !== false)
  );
}
