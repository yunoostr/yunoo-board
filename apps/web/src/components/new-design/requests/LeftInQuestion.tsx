import {
  textsNotIn,
  typedTexts,
  type WaitedQuestion,
} from "@yunoo/client-runtime/state/questionAnswer";
import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import type {
  EnvironmentId,
  ProviderUserInputAnswers,
  RuntimeRequestId,
  ScopedThreadRef,
  ThreadId,
} from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useShallow } from "zustand/react/shallow";

import { type ComposerFileAttachment, useComposerDraftStore } from "~/composerDraftStore";
import {
  forgetAnswerDraft,
  forgetUnsentText,
  placeQuestion,
  useAnswerSends,
  usePendingUserInputAnswers,
  useUnsentAnswerText,
  useWaitedQuestions,
} from "~/questionAnswers";
import { clearQuestionAttachmentDraft, questionAttachmentDraftId } from "~/questionAttachments";
import { UNSENT_LINK_CLASS, UnsentText } from "./UnsentText";

interface AskedQuestion {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
  readonly questions: ReadonlyArray<{ readonly id: string }>;
}

type Drafts = ReturnType<typeof useComposerDraftStore.getState>["draftsByThreadKey"];

const targetsOf = ({ environmentId, threadId, requestId, questions }: AskedQuestion) =>
  questions.map(({ id }) => questionAttachmentDraftId(environmentId, threadId, requestId, id));

const filesOf = (asked: AskedQuestion, drafts: Drafts) =>
  targetsOf(asked).flatMap((target) => {
    const draft = drafts[target];
    return draft === undefined ? [] : [...draft.images, ...draft.files];
  });

const NONE: ReadonlyArray<WaitedQuestion> = [];

/** The questions this conversation showed for the bots it waits for that hold something unsent. */
export function useLeftInQuestions(
  threadRef: ScopedThreadRef | null,
): ReadonlyArray<WaitedQuestion> {
  const waiting = threadRef === null ? null : scopedThreadKey(threadRef);
  const placed = useWaitedQuestions(
    useShallow((state) =>
      waiting === null ? NONE : Object.values(state).filter((one) => one.waiting === waiting),
    ),
  );
  const environmentId = threadRef?.environmentId;
  const keyOf = ({ threadId, requestId }: WaitedQuestion) =>
    userInputDraftKey(environmentId!, threadId, requestId);
  const withKept = useUnsentAnswerText(
    useShallow((state) => placed.filter((one) => state[keyOf(one)] !== undefined)),
  );
  const withTyped = usePendingUserInputAnswers(
    useShallow((state) =>
      placed.filter((one) => Object.keys(typedTexts(state[keyOf(one)])).length > 0),
    ),
  );
  const withFiles = useComposerDraftStore(
    useShallow((state) =>
      environmentId === undefined
        ? NONE
        : placed.filter(
            (one) => filesOf({ environmentId, ...one }, state.draftsByThreadKey).length > 0,
          ),
    ),
  );
  return placed.filter((one) =>
    [withKept, withTyped, withFiles].some((some) => some.includes(one)),
  );
}

/** What was typed and attached for a closed question, and did not leave. */
export function LeftInQuestion({
  asked,
  answers,
  className,
}: {
  readonly asked: AskedQuestion;
  readonly answers: ProviderUserInputAnswers | null;
  readonly className: string;
}) {
  const key = userInputDraftKey(asked.environmentId, asked.threadId, asked.requestId);
  const sending = useAnswerSends((state) => state[key]?.status === "sending");
  const kept = useUnsentAnswerText((state) => state[key]);
  // A question that this window did not follow to its end leaves the text where it was typed.
  const typed = usePendingUserInputAnswers((state) => state[key]);
  const files = useComposerDraftStore(
    useShallow((state) => filesOf(asked, state.draftsByThreadKey)),
  );
  const text = textsNotIn(answers, kept ?? typedTexts(typed)).join("\n\n");
  // While an answer leaves, nobody knows yet that it did not.
  if (sending || (text === "" && files.length === 0)) return null;
  return (
    <div className={className}>
      <UnsentText
        text={text}
        onErase={() => {
          forgetUnsentText(key);
          forgetAnswerDraft(key);
          for (const target of targetsOf(asked)) clearQuestionAttachmentDraft(target);
          placeQuestion(key, null);
        }}
      >
        {files.length === 0 ? null : (
          <ul className="flex flex-wrap gap-x-3.5">
            {files.map((file) => (
              <li key={file.id} className="min-w-0">
                <UnsentFile file={file} />
              </li>
            ))}
          </ul>
        )}
      </UnsentText>
    </div>
  );
}

function UnsentFile({
  file: { file, name },
}: {
  readonly file: Pick<ComposerFileAttachment, "file" | "name">;
}) {
  const gt = useGT();
  // After a reload, only the name of a file that is not an image is still here.
  if (file === null) return <bdi className="text-nd-text">{name}</bdi>;
  const download = () => {
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return (
    <button
      type="button"
      className={UNSENT_LINK_CLASS}
      aria-label={gt`Download ${{ name }}`}
      onClick={download}
    >
      <bdi>{name}</bdi>
    </button>
  );
}
