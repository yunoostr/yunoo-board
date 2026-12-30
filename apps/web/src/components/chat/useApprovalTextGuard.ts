import {
  approvalTextShown,
  isApprovalAnswerMeant,
} from "@yunoo/client-runtime/state/approval-text-arrival";
import type { ProviderApprovalDecision, RuntimeRequestId } from "@yunoo/contracts";
import { useLayoutEffect } from "react";

/** Whether a press on a request's card is an answer to what it shows: see `isApprovalAnswerMeant`. */
export function useApprovalTextGuard(request: {
  readonly requestId: RuntimeRequestId;
  readonly detailPending?: true;
}) {
  const { requestId, detailPending } = request;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- times when the text came on the screen, which only a commit tells
  useLayoutEffect(() => {
    approvalTextShown({ requestId, ...(detailPending ? { detailPending } : {}) });
  }, [requestId, detailPending]);
  return (decision: ProviderApprovalDecision) => isApprovalAnswerMeant(request, decision);
}
