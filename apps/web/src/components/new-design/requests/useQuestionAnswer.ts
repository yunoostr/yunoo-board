import {
  isClosedQuestionError,
  isDispatchCommandError,
  isUnansweredQuestionError,
  thrownErrorMessage,
} from "@yunoo/client-runtime/errors";
import {
  buildPendingUserInputAnswers,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";

import { usePendingUserInputDraft } from "~/components/chat/usePendingThreadRequests";
import { prepareQuestionAnswer } from "~/components/chat/prepareQuestionAnswer";
import { toastManager } from "~/components/ui/toast";
import {
  claimAnswer,
  endAnswer,
  forgetAnswerDraft,
  isWaitedQuestion,
  keepUnsentText,
  placeQuestion,
  textsNotIn,
  typedTexts,
  useAnswerSends,
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
} from "~/questionAnswers";
import {
  clearQuestionAttachmentDraft,
  questionAttachmentDraftId,
  setQuestionAttachmentsAside,
} from "~/questionAttachments";
import type { PendingUserInput } from "~/session-logic";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

type Answers = NonNullable<ReturnType<typeof buildPendingUserInputAnswers>>;

/**
 * An open question's answer: what is typed and picked, and its one way to the server. It belongs to
 * the thread that asks, so every card of the question shows the same.
 */
export function useQuestionAnswer(input: {
  /** The thread that asks. */
  readonly threadRef: ScopedThreadRef;
  readonly question: PendingUserInput;
}) {
  const { environmentId, threadId } = input.threadRef;
  const { questions, requestId } = input.question;
  const gt = useGT();
  const m = useMessages();
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const {
    activePendingDraftAnswers: drafts,
    activePendingProgress: progress,
    activePendingResolvedAnswers: resolved,
  } = usePendingUserInputDraft({
    environmentId,
    activeThreadId: threadId,
    activePendingUserInput: input.question,
    supportsQuestionAttachments: true,
  });
  const send = useAnswerSends((state) => state[key]);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const active = progress?.activeQuestion ?? null;
  const index = progress?.questionIndex ?? 0;
  const isLast = progress?.isLastQuestion ?? true;
  /** One choice of one question leaves as it is picked; anything else has its button. */
  const picksAtOnce = questions.length === 1 && active?.multiSelect !== true;
  const targets = questions.map(({ id }) =>
    questionAttachmentDraftId(environmentId, threadId, requestId, id),
  );
  const target = targets[index] ?? null;

  const submit = async (answers: Answers, option: string | null) => {
    if (!claimAnswer(key, option)) return;
    const typed = usePendingUserInputAnswers.getState()[key] ?? {};
    const close = (here: boolean) => {
      endAnswer(key, { status: "closed", here });
      const texts = typedTexts(typed);
      keepUnsentText(
        key,
        here
          ? // What was typed and is not part of this answer.
            Object.fromEntries(
              Object.entries(texts).filter(([id, kept]) => textsNotIn(answers, { [id]: kept })[0]),
            )
          : texts,
      );
      forgetAnswerDraft(key);
      if (here) placeQuestion(key, null);
      // The conversation that waits keeps the files that did not leave on the question's line.
      if (!here && isWaitedQuestion(key)) return;
      for (const draft of targets) clearQuestionAttachmentDraft(draft);
    };
    const wasGivenBack = () => useAnswerSends.getState()[key]?.status === "closed";
    /** Closed on the way, the question took what was typed with it. */
    const keepIfClosed = () => {
      if (usePendingUserInputAnswers.getState()[key] === undefined && !wasGivenBack()) {
        keepUnsentText(key, typedTexts(typed));
      }
    };
    try {
      const prepared = await prepareQuestionAnswer({
        environmentId,
        threadId,
        requestId,
        questions,
        answers,
        threadDraftTarget: input.threadRef,
      });
      if ("problem" in prepared) {
        if (wasGivenBack()) return;
        keepIfClosed();
        endAnswer(
          key,
          prepared.problem === null ? null : { status: "failed", message: prepared.problem },
        );
        return;
      }
      const result = await respond({
        environmentId,
        input: { threadId, requestId, ...prepared },
      });
      if (result._tag === "Success") return close(true);
      if (isAtomCommandInterrupted(result)) {
        keepIfClosed();
        return endAnswer(key, null);
      }
      const failure = squashAtomCommandFailure(result);
      if (isClosedQuestionError(failure)) {
        toastManager.add({ type: "info", title: thrownErrorMessage(failure, m) });
        // Nobody answered. In its own task the question gives everything back to the message field
        // as it closes there, or has done so already.
        if (isUnansweredQuestionError(failure) && !isWaitedQuestion(key)) {
          return endAnswer(key, { status: "closed", here: false });
        }
        return close(false);
      }
      keepIfClosed();
      // Only the server's own refusal proves that it does not have the answer.
      const refusal = isDispatchCommandError(failure) ? thrownErrorMessage(failure, m) : null;
      endAnswer(key, {
        status: "failed",
        message:
          refusal === null
            ? gt`We could not confirm that the answer went through. Nothing is lost: send it again, only the first one counts.`
            : gt`The answer did not go through: ${{ reason: refusal }} Nothing is lost: send it again.`,
      });
    } catch (error) {
      keepIfClosed();
      endAnswer(key, null);
      throw error;
    }
  };

  const goTo = (next: number) =>
    usePendingUserInputQuestionIndex.setState({ [key]: Math.max(0, next) });
  const forgetFailure = () => {
    if (send?.status === "failed") endAnswer(key, null);
  };
  const keep = (id: string, draft: ReturnType<typeof setPendingUserInputCustomAnswer>) =>
    usePendingUserInputAnswers.setState((state) => ({ [key]: { ...state[key], [id]: draft } }));

  return {
    key,
    active,
    index,
    isLast,
    picksAtOnce,
    target,
    targets,
    draft: active === null ? undefined : drafts[active.id],
    text: progress?.customAnswer ?? "",
    send,
    /** Whether the button of the question shown has something to do. */
    ready: isLast ? resolved !== null : progress?.canAdvance === true,
    type: (text: string) => {
      if (active === null) return;
      forgetFailure();
      keep(active.id, setPendingUserInputCustomAnswer(active, drafts[active.id], text));
    },
    pick: (option: string) => {
      if (active === null) return;
      const files =
        target === null
          ? []
          : setQuestionAttachmentsAside(target, input.threadRef, input.threadRef);
      if (files === null) {
        toastManager.add({ type: "error", title: gt`The attachment limit has been reached.` });
        return;
      }
      if (files.length > 0) {
        toastManager.add({
          type: "info",
          title: gt`Your files did not leave with this choice`,
          description: gt`They wait in the message field of the thread that asks.`,
        });
      }
      const typed = usePendingUserInputAnswers.getState()[key]?.[active.id];
      const picked = togglePendingUserInputOptionSelection(active, typed, option);
      if (picksAtOnce) {
        const answers = buildPendingUserInputAnswers(questions, { [active.id]: picked });
        // What was typed stays in the field until the choice went through.
        if (answers !== null) void submit(answers, option);
        return;
      }
      forgetFailure();
      if (typed !== undefined) keepUnsentText(key, typedTexts({ [active.id]: typed }));
      keep(active.id, picked);
    },
    previous: () => goTo(index - 1),
    advance: () => {
      if (!isLast) {
        if (progress?.canAdvance) goTo(index + 1);
        return;
      }
      if (resolved !== null) return void submit(resolved, null);
      const missing = questions.findIndex(
        (question) =>
          question.required !== false &&
          resolvePendingUserInputAnswer(question, drafts[question.id]) === null,
      );
      if (missing >= 0) goTo(missing);
    },
  };
}
