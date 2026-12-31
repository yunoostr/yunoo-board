import { useAtomValue } from "@effect/atom-react";
import { textsNotIn, typedTexts } from "@yunoo/client-runtime/state/questionAnswer";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import type {
  EnvironmentId,
  ProviderUserInputAnswers,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import { View } from "react-native";

import { QuestionFiles } from "../../features/threads/QuestionAttachments";
import { clearAnswerFiles } from "../../state/question-answer-parts";
import {
  forgetAnswerDraft,
  forgetUnsentText,
  placeQuestion,
  questionAnswersAtom,
  useAnswerSend,
} from "../../state/question-answers";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
} from "../../state/question-attachments";
import { questionAttachmentDraftsAtom } from "../../state/use-composer-drafts";
import { UnsentText } from "./UnsentText";

/** What was typed and attached for a closed question, and did not leave. */
export function LeftInQuestion({
  asked,
  answers,
}: {
  readonly asked: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly requestId: RuntimeRequestId;
    readonly questions: ReadonlyArray<{ readonly id: string }>;
  };
  readonly answers: ProviderUserInputAnswers | null;
}) {
  const { environmentId, threadId, requestId, questions } = asked;
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const sending = useAnswerSend(key)?.status === "sending";
  const kept = useAtomValue(questionAnswersAtom, ({ unsent }) => unsent[key]);
  // A question that this phone did not follow to its end leaves the text where it was typed.
  const typed = useAtomValue(questionAnswersAtom, ({ drafts }) => drafts[key]);
  const drafts = useAtomValue(
    questionAttachmentDraftsAtom(questionAttachmentDraftPrefix(environmentId, threadId)),
  );
  const withFiles = questions.filter(({ id }) => {
    const files = drafts[questionAttachmentDraftKey(environmentId, threadId, requestId, id)];
    return (files?.attachments.length ?? 0) > 0;
  });
  const text = textsNotIn(answers, kept ?? typedTexts(typed)).join("\n\n");
  // While an answer leaves, nobody knows yet that it did not.
  if (sending || (text === "" && withFiles.length === 0)) return null;
  return (
    <UnsentText
      text={text}
      onErase={() => {
        forgetUnsentText(key);
        forgetAnswerDraft(key);
        clearAnswerFiles(
          asked,
          questions.map(({ id }) => id),
        );
        placeQuestion(key, null);
      }}
    >
      {withFiles.map(({ id }) => (
        <View key={id} className="pt-2">
          <QuestionFiles
            threadRef={{ environmentId, threadId }}
            requestId={requestId}
            questionId={id}
            disabled={false}
          />
        </View>
      ))}
    </UnsentText>
  );
}
