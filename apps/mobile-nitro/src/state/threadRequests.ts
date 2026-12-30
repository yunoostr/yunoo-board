import { isClosedQuestionError, thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { isApprovalAnswerMeant } from "@yunoo/client-runtime/state/approval-text-arrival";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  declinePendingApprovals,
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  sendApprovalFeedback,
  seedUserInputDraftAnswers,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
  userInputDraftKey,
} from "@yunoo/client-runtime/state/thread-requests";
import type {
  EnvironmentId,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { type Msg, msg } from "gt-i18n";

import { m as mNow } from "../i18n/messages.ts";
import { alert } from "../ui/uikit.ts";
import { appAtomRegistry } from "./registry.ts";
import { environmentThreadDetails, threadEnvironment } from "./threads.ts";

type ThreadRef = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

/** Edited answers per request; suggested answers show until the user changes them. */
export const userInputDraftsAtom = Atom.make<
  Record<string, Record<string, PendingUserInputDraftAnswer>>
>({}).pipe(Atom.keepAlive);

/** The request a response is in flight for, so its buttons disable until the server answers. */
export const respondingRequestsAtom = Atom.make<Readonly<Record<string, true>>>({}).pipe(
  Atom.keepAlive,
);

// Another device, an interrupt or the turn ending can resolve a request; its drafts go with it.
onThreadRequestsResolved(({ environmentId, threadId, pendingRequestIds }) => {
  const drafts = appAtomRegistry.get(userInputDraftsAtom);
  const pruned = pruneResolvedUserInputDrafts(drafts, environmentId, threadId, pendingRequestIds);
  if (pruned !== drafts) appAtomRegistry.set(userInputDraftsAtom, pruned);
});

/** The question drafts the card shows: edits over the provider's suggested answers. */
export function userInputDrafts(
  drafts: Record<string, Record<string, PendingUserInputDraftAnswer>>,
  ref: ThreadRef,
  request: ThreadPendingUserInput,
): Record<string, PendingUserInputDraftAnswer> {
  return seedUserInputDraftAnswers(
    request.questions,
    drafts[userInputDraftKey(ref.environmentId, ref.threadId, request.requestId)] ?? {},
  );
}

function updateDraft(
  ref: ThreadRef,
  request: ThreadPendingUserInput,
  question: ThreadUserInputQuestion,
  change: (draft: PendingUserInputDraftAnswer | undefined) => PendingUserInputDraftAnswer,
) {
  const all = appAtomRegistry.get(userInputDraftsAtom);
  const key = userInputDraftKey(ref.environmentId, ref.threadId, request.requestId);
  const seeded = userInputDrafts(all, ref, request)[question.id];
  appAtomRegistry.set(userInputDraftsAtom, {
    ...all,
    [key]: { ...all[key], [question.id]: change(seeded) },
  });
}

export function selectUserInputOption(
  ref: ThreadRef,
  request: ThreadPendingUserInput,
  question: ThreadUserInputQuestion,
  value: string,
) {
  updateDraft(ref, request, question, (draft) =>
    togglePendingUserInputOptionSelection(question, draft, value),
  );
}

export function setUserInputCustomAnswer(
  ref: ThreadRef,
  request: ThreadPendingUserInput,
  question: ThreadUserInputQuestion,
  text: string,
) {
  updateDraft(ref, request, question, (draft) =>
    setPendingUserInputCustomAnswer(question, draft, text),
  );
}

function claimRequest(requestId: RuntimeRequestId): boolean {
  const current = appAtomRegistry.get(respondingRequestsAtom);
  if (current[requestId]) return false;
  appAtomRegistry.set(respondingRequestsAtom, { ...current, [requestId]: true });
  return true;
}

function releaseRequest(requestId: RuntimeRequestId) {
  const { [requestId]: _done, ...rest } = appAtomRegistry.get(respondingRequestsAtom);
  appAtomRegistry.set(respondingRequestsAtom, rest);
}

async function whileResponding<A>(requestId: RuntimeRequestId, run: () => Promise<A>) {
  if (!claimRequest(requestId)) return undefined;
  try {
    return await run();
  } finally {
    releaseRequest(requestId);
  }
}

/**
 * Sends a question's answer or its dismissal once. A question the host closed stays claimed: its
 * card can outlive the answer by a moment, and a second tap would answer it again.
 */
async function closeQuestion<A, E>(
  requestId: RuntimeRequestId,
  failureTitle: string | Msg,
  run: () => Promise<AtomCommandResult<A, E>>,
) {
  if (!claimRequest(requestId)) return undefined;
  let closed = false;
  try {
    const result = await run();
    closed = result._tag === "Success";
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message = thrownErrorMessage(error, mNow);
      closed = isClosedQuestionError(error);
      // Nothing failed when another answer came first, so it does not read as an error.
      if (closed) alert(message ?? mNow(msg("This question has already been answered.")), "");
      else alert(mNow(failureTitle), message ?? "");
    }
    return result;
  } finally {
    if (!closed) releaseRequest(requestId);
  }
}

export function respondToApproval(
  ref: ThreadRef,
  requestId: RuntimeRequestId,
  decision: ProviderApprovalDecision,
  feedback?: string,
) {
  const approval = appAtomRegistry
    .get(environmentThreadDetails.pendingRequestsAtom(ref))
    ?.approvals.find((entry) => entry.requestId === requestId);
  if (approval?.responseCapability !== "live" || !isApprovalAnswerMeant(approval, decision)) {
    return Promise.resolve(undefined);
  }
  return whileResponding(requestId, () =>
    runAtomCommand(appAtomRegistry, threadEnvironment.respondToApproval, {
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        requestId,
        decision,
        ...(feedback === undefined ? {} : { feedback }),
      },
    }),
  );
}

/**
 * apps/mobile's send while approvals wait: the text is the first approval's decline feedback
 * when it takes feedback (resolves "responded"), else every approval is declined first and the
 * message steers the agent (resolves whether it may send).
 */
export async function declineForSend(
  ref: ThreadRef,
  approvals: ReadonlyArray<ThreadPendingApproval>,
  text: string,
): Promise<"responded" | boolean> {
  const respond = (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => respondToApproval(ref, requestId, decision, feedback);
  const first = approvals[0];
  if (first?.supportsFeedback) {
    return (await sendApprovalFeedback(first, text, respond)) ? "responded" : false;
  }
  return declinePendingApprovals(approvals, respond);
}

export function submitUserInput(ref: ThreadRef, request: ThreadPendingUserInput) {
  const answers = buildPendingUserInputAnswers(
    request.questions,
    userInputDrafts(appAtomRegistry.get(userInputDraftsAtom), ref, request),
  );
  if (answers === null || request.responseCapability === "not_resumable") {
    return Promise.resolve(undefined);
  }
  return closeQuestion(request.requestId, msg("Failed to submit user input."), () =>
    runAtomCommand(
      appAtomRegistry,
      threadEnvironment.respondToUserInput,
      {
        environmentId: ref.environmentId,
        input: { threadId: ref.threadId, requestId: request.requestId, answers },
      },
      { reportFailure: false },
    ),
  );
}

export function dismissUserInput(ref: ThreadRef, request: ThreadPendingUserInput) {
  return closeQuestion(request.requestId, msg("Failed to dismiss the question."), () =>
    runAtomCommand(
      appAtomRegistry,
      threadEnvironment.dismissUserInput,
      {
        environmentId: ref.environmentId,
        input: { threadId: ref.threadId, requestId: request.requestId },
      },
      { reportFailure: false },
    ),
  );
}
