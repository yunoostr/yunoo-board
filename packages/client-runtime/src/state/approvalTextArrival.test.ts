import { RuntimeRequestId } from "@yunoo/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { approvalTextShown, isApprovalAnswerMeant } from "./approvalTextArrival.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

it("allows a request that came with its text at once", () => {
  const request = { requestId: RuntimeRequestId.make("whole") };
  approvalTextShown(request);
  expect(isApprovalAnswerMeant(request, "accept")).toBe(true);
});

it("allows a request a moment after its text is shown, and refuses it at any time", () => {
  const request = { requestId: RuntimeRequestId.make("early") };
  approvalTextShown({ ...request, detailPending: true });
  expect(isApprovalAnswerMeant({ ...request, detailPending: true }, "accept")).toBe(false);
  expect(isApprovalAnswerMeant({ ...request, detailPending: true }, "decline")).toBe(true);
  vi.advanceTimersByTime(5000);
  approvalTextShown(request);
  vi.advanceTimersByTime(499);
  // Drawn again in another place: the wait does not start over.
  approvalTextShown(request);
  expect(isApprovalAnswerMeant(request, "acceptForSession")).toBe(false);
  expect(isApprovalAnswerMeant(request, "decline")).toBe(true);
  vi.advanceTimersByTime(1);
  expect(isApprovalAnswerMeant(request, "acceptForSession")).toBe(true);
});
