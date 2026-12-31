import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  answerFailure,
  textsLeftBehind,
  typedTexts,
} from "@yunoo/client-runtime/state/questionAnswer";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  seedUserInputDraftAnswers,
  type ThreadUserInputQuestion,
  userInputDraftKey,
} from "@yunoo/client-runtime/state/thread-requests";
import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  type AskedQuestion,
  clearAnswerFiles,
  readAnswerDrafts,
  readAnswerFiles,
  useAnswerDrafts,
} from "../../state/question-answer-parts";
import {
  changeAnswerDraft,
  claimAnswer,
  endAnswer,
  forgetAnswerDraft,
  isWaitedQuestion,
  keepUnsentText,
  placeQuestion,
  questionAnswersAtom,
  readAnswerSend,
  readQuestionAnswers,
  rememberSentAnswer,
  showQuestionStep,
  useAnswerSend,
} from "../../state/question-answers";
import { moveQuestionAttachmentsToThread } from "../../state/question-attachment-preparation";
import {
  questionAttachmentDraftKey,
  questionAttachmentPreparationAtom,
} from "../../state/question-attachments";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import { questionIsSettled } from "./questionSteps";

type Answers = NonNullable<ReturnType<typeof buildPendingUserInputAnswers>>;

/** The answer an edit starts from: what was typed, else the one the bot suggests. */
const seeded = (
  question: ThreadUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
): PendingUserInputDraftAnswer | undefined =>
  seedUserInputDraftAnswers<PendingUserInputDraftAnswer>(
    [question],
    draft === undefined ? {} : { [question.id]: draft },
  )[question.id];

/**
 * An open question's answer: what is typed and picked, and its one way to the server. It belongs to
 * the thread that asks, so every card of the question shows the same.
 */
export function useQuestionAnswer(asked: AskedQuestion) {
  const { environmentId, threadId, requestId, questions } = asked;
  const gt = useGT();
  const m = useMessages();
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const { drafts, answers: resolved, serverConfig } = useAnswerDrafts(asked);
  const step = useAtomValue(questionAnswersAtom, ({ steps }) => steps[key] ?? 0);
  const send = useAnswerSend(key);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const index = Math.min(step, questions.length - 1);
  const active = questions[index] ?? null;
  const isLast = index >= questions.length - 1;
  /** One choice of one question leaves as it is picked; anything else has its button. */
  const picksAtOnce = questions.length === 1 && active?.multiSelect !== true;
  const settled = active !== null && questionIsSettled(active, drafts);

  const submit = async (answers: Answers, option: string | null) => {
    if (!claimAnswer(key, option)) return;
    void Haptics.selectionAsync();
    const typed = readQuestionAnswers().drafts[key] ?? {};
    const close = (here: boolean) => {
      endAnswer(key, { status: "closed", here });
      keepUnsentText(key, textsLeftBehind(typed, here ? answers : null));
      forgetAnswerDraft(key);
      if (here) placeQuestion(key, null);
      // The conversation that waits keeps the files that did not leave on the question's line.
      if (!here && isWaitedQuestion(key)) return;
      clearAnswerFiles(
        asked,
        questions.map(({ id }) => id),
      );
    };
    const wasGivenBack = () => readAnswerSend(key)?.status === "closed";
    /** Closed on the way, the question took what was typed with it. */
    const keepIfClosed = () => {
      if (readQuestionAnswers().drafts[key] === undefined && !wasGivenBack()) {
        keepUnsentText(key, typedTexts(typed));
      }
    };
    const files = readAnswerFiles(asked);
    if (!files.ready) {
      const message = gt`Wait for uploads to finish, or retry failed uploads.`;
      endAnswer(key, { status: "failed", message });
      return;
    }
    const { attachmentsByQuestionId } = files;
    const joined = attachmentsByQuestionId === undefined ? {} : { attachmentsByQuestionId };
    rememberSentAnswer(key, attachmentsByQuestionId === undefined ? answers : null);
    let result: Awaited<ReturnType<typeof respond>>;
    try {
      result = await respond({
        environmentId,
        input: { threadId, requestId, answers, ...joined },
      });
    } catch (error) {
      keepIfClosed();
      endAnswer(key, null);
      throw error;
    }
    if (result._tag === "Success") return close(true);
    if (isAtomCommandInterrupted(result)) {
      keepIfClosed();
      return endAnswer(key, null);
    }
    const failure = answerFailure(squashAtomCommandFailure(result), m);
    if (failure.status === "closed") {
      // Nobody answered. In its own task the question gives everything back to the message field
      // as it closes there, or has done so already.
      if (!failure.answered && !isWaitedQuestion(key)) {
        return endAnswer(key, { status: "closed", here: false });
      }
      return close(false);
    }
    keepIfClosed();
    endAnswer(key, failure);
  };

  const forgetFailure = () => {
    if (send?.status === "failed") endAnswer(key, null);
  };

  /** False when the files typed beside a choice have nowhere to go: the choice is not taken then. */
  const setFilesAside = (questionId: string): boolean => {
    const files = questionAttachmentDraftKey(environmentId, threadId, requestId, questionId);
    if ((appAtomRegistry.get(questionAttachmentPreparationAtom)[files] ?? 0) > 0) {
      Dialog.alert(gt`Attachments are not ready`);
      return false;
    }
    if (getComposerDraftSnapshot(files).attachments.length === 0) return true;
    if (!moveQuestionAttachmentsToThread(files, scopedThreadKey(environmentId, threadId))) {
      Dialog.alert(gt`Too many attachments`);
      return false;
    }
    Dialog.alert(
      gt`Your files did not leave with this choice`,
      gt`They wait in the message field of the thread that asks.`,
    );
    return true;
  };

  return {
    key,
    active,
    index,
    isLast,
    picksAtOnce,
    drafts,
    text: active === null ? "" : (drafts[active.id]?.customAnswer ?? ""),
    hasFiles: active !== null && (drafts[active.id]?.attachmentCount ?? 0) > 0,
    send,
    /** Whether the button of the question shown has something to do. */
    ready: isLast ? resolved !== null : settled,
    type: (text: string) => {
      if (active === null) return;
      forgetFailure();
      changeAnswerDraft(key, active.id, (draft) =>
        setPendingUserInputCustomAnswer(active, seeded(active, draft), text),
      );
    },
    pick: (option: string) => {
      if (active === null || !setFilesAside(active.id)) return;
      const typed = readQuestionAnswers().drafts[key]?.[active.id];
      const picked = togglePendingUserInputOptionSelection(active, seeded(active, typed), option);
      if (picksAtOnce) {
        const answers = buildPendingUserInputAnswers(questions, { [active.id]: picked });
        // What was typed stays in the field until the choice went through.
        if (answers !== null) void submit(answers, option);
        return;
      }
      void Haptics.selectionAsync();
      forgetFailure();
      if (typed !== undefined) keepUnsentText(key, typedTexts({ [active.id]: typed }));
      changeAnswerDraft(key, active.id, () => picked);
    },
    previous: () => showQuestionStep(key, index - 1),
    advance: () => {
      if (!isLast) {
        if (settled) showQuestionStep(key, index + 1);
        return;
      }
      // Read as they are now: the last letter may not have been drawn yet.
      const current = readAnswerDrafts(asked, serverConfig);
      const answers = buildPendingUserInputAnswers(questions, current);
      if (answers !== null) return void submit(answers, null);
      const missing = questions.findIndex(
        (question) =>
          question.required !== false &&
          resolvePendingUserInputAnswer(question, current[question.id]) === null,
      );
      if (missing >= 0) showQuestionStep(key, missing);
    },
  };
}
