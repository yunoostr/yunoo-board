import { toastManager } from "../ui/toast";
import { isClosedQuestionError, thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { seedUserInputDraftAnswers } from "@yunoo/client-runtime/state/thread-requests";
import {
  recommendedUserInputDrafts,
  inboxQuestionContext,
  userInputQuestionParts,
} from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentId, InboxQuestionItem } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { m } from "~/i18n/messages";
import { inboxDecision } from "~/state/inbox";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
type Drafts = Record<string, PendingUserInputDraftAnswer>;

/** A question's draft, what each button would send, and the ways to send it. */
export function useInboxQuestion(props: {
  readonly item: InboxQuestionItem;
  readonly environmentId: EnvironmentId;
  readonly onSent: () => void;
}) {
  const { item } = props;
  const gt = useGT();
  const decision$ = inboxDecision(props.environmentId, item);
  const [edits, setEdits] = useState<Drafts>(decision$.restored()?.edits ?? {});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const drafts = seedUserInputDraftAnswers(item.questions, edits);

  const resumable = item.responseCapability !== "not_resumable";
  const submit = async (
    given: ReturnType<typeof buildPendingUserInputAnswers>,
    reply: string | undefined,
    /** The answers as picked, which come back if this does not go through. */
    kept: Drafts = edits,
  ) => {
    if (given === null || sending || !resumable) return false;
    setSending(true);
    setError(null);
    decision$.begin(
      "answered",
      reply === undefined ? { edits: kept } : { edits: kept, text: reply },
    );
    props.onSent();
    const result = await respond({
      environmentId: props.environmentId,
      input: { threadId: item.threadId, requestId: item.requestId, answers: given },
    });
    return settle(result);
  };

  // A send that did not go through brings the item back with its draft.
  const settle = <A, E>(result: AtomCommandResult<A, E>) => {
    if (result._tag === "Success") return true;
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    const message = failure === null ? null : (thrownErrorMessage(failure, m) ?? null);
    // Answered from another window: nothing failed, and the item belongs in "Done".
    if (isClosedQuestionError(failure)) {
      toastManager.add({ type: "info", title: message });
      return true;
    }
    decision$.rollback(gt`The answer was not sent`, message);
    setError(message);
    setSending(false);
    return false;
  };

  // Untouched, the main button and Y send the recommended option of each question; once the
  // owner picks, they send the picks, completed by the recommended option. Reply does the same.
  const recommended = item.ask?.type === "answer" ? item.ask.recommended : undefined;
  const onlyRecommended = recommendedUserInputDrafts(item.questions, recommended);
  const withRecommended: Drafts = { ...onlyRecommended, ...drafts };
  const recommendedAnswers = buildPendingUserInputAnswers(item.questions, onlyRecommended);
  const touched = Object.keys(edits).length > 0;
  const pickedAnswers = buildPendingUserInputAnswers(item.questions, withRecommended);
  const [first] = item.questions;
  const parts = userInputQuestionParts(item.questions);
  const context = inboxQuestionContext(item, parts);

  const stop = async () => {
    if (sending) return;
    setSending(true);
    setError(null);
    decision$.begin("stopped", { edits });
    props.onSent();
    settle(
      await interrupt({ environmentId: props.environmentId, input: { threadId: item.threadId } }),
    );
  };

  /** The text answers the first question; the others keep what is picked or recommended. */
  const sendText = (text: string) =>
    first === undefined
      ? Promise.resolve(false)
      : submit(
          buildPendingUserInputAnswers(item.questions, {
            ...withRecommended,
            [first.id]: setPendingUserInputCustomAnswer(first, undefined, text),
          }),
          text,
        );

  return {
    context,
    drafts,
    edits,
    error,
    first,
    parts,
    pickedAnswers,
    recommendedAnswers,
    restoredText: decision$.restored()?.text,
    resumable,
    sendText,
    sending,
    setEdits,
    stop,
    submit,
    touched,
  };
}
