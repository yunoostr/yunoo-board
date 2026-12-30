import type { ProviderApprovalDecision, RuntimeRequestId } from "@yunoo/contracts";

import { canAnswerApproval } from "./threadRequests.ts";

/** How long a press aimed at what a card showed without its text can still land on what replaced it. */
const SETTLE_MS = 500;

interface ApprovalText {
  readonly requestId: RuntimeRequestId;
  readonly detailPending?: true;
}

/**
 * The requests shown without their text: null until it is shown, then when it was. Kept by request
 * and not by card, since a thread draws the card again in another place once the text is there.
 */
const arrivals = new Map<RuntimeRequestId, number | null>();

/** Call when a card with this request is on screen, and again when its text comes. */
export function approvalTextShown({ requestId, detailPending }: ApprovalText): void {
  if (detailPending) {
    if (!arrivals.has(requestId)) arrivals.set(requestId, null);
  } else if (arrivals.get(requestId) === null) arrivals.set(requestId, performance.now());
}

/**
 * Whether a press on a card is this answer: the text's arrival brings the buttons that allow under
 * a finger that was refusing, so those wait a moment. A request that came with its text never waits.
 */
export function isApprovalAnswerMeant(
  request: ApprovalText,
  decision: ProviderApprovalDecision,
): boolean {
  if (!canAnswerApproval(request, decision)) return false;
  if (decision === "decline" || decision === "cancel") return true;
  const arrivedAt = arrivals.get(request.requestId);
  if (arrivedAt === undefined) return true;
  // Another card still waits for the text this one shows: the wait starts here.
  if (arrivedAt === null) approvalTextShown(request);
  if (arrivedAt === null || performance.now() - arrivedAt < SETTLE_MS) return false;
  arrivals.delete(request.requestId);
  return true;
}
