import { useRef, useState } from "react";
import { msg } from "gt-react-native";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ThreadId,
} from "@yunoo/contracts";
import { isClosedQuestionError, thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  canAnswerApproval,
  type PendingThreadRequests,
  seedUserInputDraftAnswers,
  type ThreadUserInputQuestion,
  userInputDraftKey,
} from "@yunoo/client-runtime/state/thread-requests";

import * as Dialog from "../components/ui/Dialog";
import { m } from "../i18n/messages";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import { moveQuestionAttachmentsToThread } from "./question-attachment-preparation";
import {
  questionAttachmentDraftKey,
  questionAttachmentPreparationAtom,
} from "./question-attachments";
import {
  type AskedQuestion,
  pruneAnswers,
  readAnswerDrafts,
  readAnswerFiles,
  useAnswerDrafts,
} from "./question-answer-parts";
import { changeAnswerDraft, dismissedHere, endAnswer } from "./question-answers";
import { readEnvironmentScope } from "./session";
import { environmentThreadDetails, threadEnvironment } from "./threads";
import { useAtomCommand } from "./use-atom-command";
import { useSelectedThreadPendingRequests } from "./use-thread-detail";
import { useThreadSelection } from "./use-thread-selection";

const EMPTY_PENDING_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };

/** The suggested answer that was on screen, for an edit that starts from it. */
const seeded = (
  question: ThreadUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
): PendingUserInputDraftAnswer | undefined =>
  seedUserInputDraftAnswers<PendingUserInputDraftAnswer>(
    [question],
    draft === undefined ? {} : { [question.id]: draft },
  )[question.id];

/**
 * Drops `answeredRequestId`'s drafts as soon as the server accepts the
 * response, before the projection push that resolves it lands.
 */
function collectAnsweredRequestDrafts(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  answeredRequestId: RuntimeRequestId,
) {
  const current = appAtomRegistry.get(
    environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }),
  );
  // Missing detail is not resolution.
  if (current === null) return;
  pruneAnswers(
    environmentId,
    threadId,
    [...current.approvals, ...current.userInputs]
      .map((request) => request.requestId)
      .filter((requestId) => requestId !== answeredRequestId),
  );
}

/**
 * Whether the host closed the question: it took this answer, or refused it because another came
 * first. Says so when the answer was not taken. A closed question stays locked: its card can
 * outlive the answer by a moment, and a second tap would answer it again.
 */
function settleQuestion<A, E>(result: AtomCommandResult<A, E>, failureTitle: string): boolean {
  if (result._tag === "Success") return true;
  if (isAtomCommandInterrupted(result)) return false;
  const error = squashAtomCommandFailure(result);
  const message = thrownErrorMessage(error, m);
  if (isClosedQuestionError(error)) {
    // Nothing failed, so it does not read as an error.
    Dialog.alert(message ?? m(msg("This question has already been answered.")));
    return true;
  }
  Dialog.alert(failureTitle, message ?? undefined);
  return false;
}

export function useSelectedThreadRequests() {
  const respondToApproval = useAtomCommand(
    threadEnvironment.respondToApproval,
    "thread approval response",
  );
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    label: "thread user input response",
    reportFailure: false,
  });
  const dismissUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
    label: "thread user input dismissal",
    reportFailure: false,
  });
  const { selectedThread: selectedThreadShell } = useThreadSelection();
  const pendingRequests = useSelectedThreadPendingRequests();
  const userInputResponsesInFlight = useRef(new Set<string>());
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);

  const activePendingApprovals = pendingRequests?.approvals ?? EMPTY_PENDING_REQUESTS.approvals;
  const activePendingApproval = activePendingApprovals[0] ?? null;
  const activePendingUserInputs = pendingRequests?.userInputs ?? EMPTY_PENDING_REQUESTS.userInputs;
  const activePendingUserInput = activePendingUserInputs[0] ?? null;
  const asked: AskedQuestion | null =
    activePendingUserInput === null || selectedThreadShell === null
      ? null
      : {
          environmentId: selectedThreadShell.environmentId,
          threadId: selectedThreadShell.id,
          requestId: activePendingUserInput.requestId,
          questions: activePendingUserInput.questions,
        };
  const {
    drafts: activePendingUserInputDrafts,
    answers: activePendingUserInputAnswers,
    serverConfig,
  } = useAnswerDrafts(asked);

  /** False when the option could not be taken: nothing is selected then, so nothing is sent. */
  const onSelectUserInputOption = (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ): boolean => {
    if (!selectedThreadShell) {
      return false;
    }

    const requestKey = userInputDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      requestId,
    );
    // The option replaces the custom answer, which can be attachments alone. Left on the
    // question they would be sent with the option, so they move to the thread's own draft,
    // and the option is not taken while they cannot: still being prepared, or no room.
    if (question.allowCustomAnswer !== false) {
      const key = questionAttachmentDraftKey(
        selectedThreadShell.environmentId,
        selectedThreadShell.id,
        requestId,
        question.id,
      );
      if ((appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0) {
        Dialog.alert(m(msg("Attachments are not ready")));
        return false;
      }
      if (
        !moveQuestionAttachmentsToThread(
          key,
          scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id),
        )
      ) {
        Dialog.alert(m(msg("Too many attachments")));
        return false;
      }
    }
    changeAnswerDraft(requestKey, question.id, (draft) =>
      togglePendingUserInputOptionSelection(question, seeded(question, draft), value),
    );
    return true;
  };

  const onChangeUserInputCustomAnswer = (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => {
    const question = activePendingUserInputs
      .find((request) => request.requestId === requestId)
      ?.questions.find((entry) => entry.id === questionId);
    if (!selectedThreadShell || !question) {
      return;
    }

    const requestKey = userInputDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      requestId,
    );
    changeAnswerDraft(requestKey, question.id, (draft) =>
      setPendingUserInputCustomAnswer(question, seeded(question, draft), customAnswer),
    );
  };

  const onRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => {
    if (
      !selectedThreadShell ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const approval = activePendingApprovals.find((candidate) => candidate.requestId === requestId);
    if (approval?.responseCapability !== "live" || !canAnswerApproval(approval, decision)) return;

    setRespondingApprovalId(requestId);
    const result = await respondToApproval({
      environmentId: selectedThreadShell.environmentId,
      input: {
        threadId: selectedThreadShell.id,
        requestId,
        decision,
        ...(feedback === undefined ? {} : { feedback }),
      },
    });
    setRespondingApprovalId((current) => (current === requestId ? null : current));
    return result;
  };

  const unlockQuestion = (responseKey: string, requestId: RuntimeRequestId) => {
    userInputResponsesInFlight.current.delete(responseKey);
    setRespondingUserInputId((current) => (current === requestId ? null : current));
  };

  const onSubmitUserInput = async () => {
    if (
      !selectedThreadShell ||
      !activePendingUserInput ||
      activePendingUserInput.responseCapability === "not_resumable" ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }

    const responseKey = questionAttachmentDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      activePendingUserInput.requestId,
      "",
    );
    if (userInputResponsesInFlight.current.has(responseKey)) return;
    if (asked === null) return;
    // Read as they are now: a tap on an option sends it before the next render has it.
    const answers = buildPendingUserInputAnswers(
      asked.questions,
      readAnswerDrafts(asked, serverConfig),
    );
    if (answers === null) return;
    const files = readAnswerFiles(asked);
    if (!files.ready) {
      if (files.preparing) return;
      Dialog.alert(
        m(msg("Attachments are not ready")),
        m(msg("Wait for uploads to finish, or retry failed uploads.")),
      );
      return;
    }
    const { attachmentsByQuestionId } = files;
    const answerKey = userInputDraftKey(asked.environmentId, asked.threadId, asked.requestId);
    endAnswer(answerKey, { status: "sending", option: null });
    userInputResponsesInFlight.current.add(responseKey);
    setRespondingUserInputId(activePendingUserInput.requestId);
    const result = await respondToUserInput({
      environmentId: selectedThreadShell.environmentId,
      input: {
        threadId: selectedThreadShell.id,
        requestId: activePendingUserInput.requestId,
        answers,
        ...(attachmentsByQuestionId === undefined ? {} : { attachmentsByQuestionId }),
      },
    });
    endAnswer(answerKey, result._tag === "Success" ? { status: "closed", here: true } : null);
    if (!settleQuestion(result, m(msg("Failed to submit user input.")))) {
      unlockQuestion(responseKey, activePendingUserInput.requestId);
    }
    if (result._tag === "Success") {
      collectAnsweredRequestDrafts(
        selectedThreadShell.environmentId,
        selectedThreadShell.id,
        activePendingUserInput.requestId,
      );
    }
    return result;
  };

  const onDismissUserInput = async () => {
    if (
      !selectedThreadShell ||
      !activePendingUserInput ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }

    const responseKey = questionAttachmentDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      activePendingUserInput.requestId,
      "",
    );
    if (userInputResponsesInFlight.current.has(responseKey)) return;
    userInputResponsesInFlight.current.add(responseKey);
    setRespondingUserInputId(activePendingUserInput.requestId);
    const answerKey = userInputDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      activePendingUserInput.requestId,
    );
    dismissedHere.add(answerKey);
    const result = await dismissUserInput({
      environmentId: selectedThreadShell.environmentId,
      input: {
        threadId: selectedThreadShell.id,
        requestId: activePendingUserInput.requestId,
      },
    });
    if (result._tag !== "Success") dismissedHere.delete(answerKey);
    if (!settleQuestion(result, m(msg("Failed to dismiss the question.")))) {
      unlockQuestion(responseKey, activePendingUserInput.requestId);
    }
    if (result._tag === "Success") {
      collectAnsweredRequestDrafts(
        selectedThreadShell.environmentId,
        selectedThreadShell.id,
        activePendingUserInput.requestId,
      );
    }
    return result;
  };

  return {
    activePendingApproval,
    activePendingApprovals,
    activePendingUserInput,
    activePendingUserInputDrafts,
    activePendingUserInputAnswers,
    respondingApprovalId,
    respondingUserInputId,
    onRespondToApproval,
    onSelectUserInputOption,
    onChangeUserInputCustomAnswer,
    onSubmitUserInput,
    onDismissUserInput,
  };
}
