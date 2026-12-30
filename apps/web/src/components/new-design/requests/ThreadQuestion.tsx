import type { PendingUserInputDraftAnswer } from "@yunoo/client-runtime/state/pending-user-input";
import type { RuntimeRequestId, ScopedThreadRef } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { T, useGT } from "gt-react";
import { ChevronLeftIcon } from "lucide-react";

import { derivePendingUserInputProgress } from "~/pendingUserInput";
import type { PendingUserInput } from "~/session-logic";
import { usePendingUserInputCard } from "../../chat/ComposerPendingUserInputPanel";
import ChatMarkdown from "../../ChatMarkdown";
import { ASK_FOOTER_CLASS, AskCard } from "./AskCard";
import { questionChoices, RequestChoices } from "./RequestChoices";
import {
  AnswerButton,
  REQUEST_LINK_CLASS,
  RequestFooter,
  RequestFooterSpace,
  RequestNote,
} from "./RequestCard";

/** A bot's questions in its thread, over the message field, which takes the answer in own words. */
export function ThreadQuestion(props: {
  readonly prompt: PendingUserInput;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly disabled: boolean;
  readonly isResponding: boolean;
  /** Another request comes after this one. */
  readonly moreWait: boolean;
  readonly answers: Record<string, PendingUserInputDraftAnswer>;
  readonly questionIndex: number;
  /** False when the option could not be taken. */
  readonly onToggleOption: (questionId: string, optionValue: string) => boolean;
  readonly onAdvance: () => void;
  readonly onPrevious: () => void;
  readonly onDismiss: (requestId: RuntimeRequestId) => void;
}) {
  const { prompt, cwd, threadRef, isResponding, questionIndex } = props;
  const gt = useGT();
  const {
    activeContext,
    activeQuestion,
    activeTitle,
    bot,
    selected,
    handleOptionSelection,
    isCollapsed,
    promptDirection,
    responseDisabled,
    setCollapsedQuestionId,
    shortcuts,
  } = usePendingUserInputCard(props);
  if (!activeQuestion) return null;
  const count = prompt.questions.length;
  const progress = derivePendingUserInputProgress(prompt.questions, props.answers, questionIndex);
  const last = progress.isLastQuestion;
  // One choice of one question is sent as it is picked; anything else has its own button.
  const hasFooter = count > 1 || activeQuestion.multiSelect;
  const markdown = (text: string) => (
    <ChatMarkdown text={text} cwd={cwd} threadRef={threadRef} lineBreaks className="text-inherit" />
  );
  const stopped = prompt.responseCapability === "not_resumable";
  return (
    <AskCard
      dir={promptDirection}
      label={markdownExcerpt(activeTitle)}
      bot={bot ?? null}
      environmentId={threadRef.environmentId}
      waiting={!stopped}
      title={markdown(activeTitle)}
      note={
        <>
          {activeContext === "" ? null : markdown(activeContext)}
          {activeQuestion.multiSelect ? (
            <p>
              <T>You can choose several.</T>
            </p>
          ) : null}
          {props.moreWait ? (
            <p className="text-nd-text-faint">
              <T>Another request comes after this one.</T>
            </p>
          ) : null}
        </>
      }
      position={count > 1 ? gt`${{ step: questionIndex + 1 }} of ${{ total: count }}` : undefined}
      {...(prompt.dismissible
        ? {
            dismiss: {
              label: gt`Dismiss question without answering`,
              disabled: isResponding,
              run: () => props.onDismiss(prompt.requestId),
            },
          }
        : {})}
      optionShortcuts={shortcuts.count}
      collapsed={isCollapsed}
      onCollapsedChange={(collapsed) =>
        setCollapsedQuestionId(collapsed ? activeQuestion.id : null)
      }
      footer={
        hasFooter && !stopped ? (
          <RequestFooter className={ASK_FOOTER_CLASS}>
            {questionIndex > 0 ? (
              <button
                type="button"
                className={REQUEST_LINK_CLASS}
                disabled={responseDisabled}
                onClick={props.onPrevious}
              >
                <ChevronLeftIcon aria-hidden />
                <T>Previous question</T>
              </button>
            ) : null}
            <RequestFooterSpace />
            <AnswerButton
              // Its press guard starts anew with each question.
              key={activeQuestion.id}
              variant="default"
              disabled={responseDisabled || !(last ? progress.isComplete : progress.canAdvance)}
              onAnswer={props.onAdvance}
            >
              {last ? <T>Send the answers</T> : <T>Next question</T>}
            </AnswerButton>
          </RequestFooter>
        ) : undefined
      }
    >
      {activeQuestion.options.length === 0 && !stopped ? undefined : (
        <>
          {activeQuestion.options.length === 0 ? null : (
            <RequestChoices
              key={activeQuestion.id}
              label={markdownExcerpt(activeTitle)}
              choices={questionChoices(activeQuestion, undefined).map((choice, index) => ({
                ...choice,
                selected: selected[index] === true,
              }))}
              multiple={activeQuestion.multiSelect}
              disabled={responseDisabled}
              shortcuts={shortcuts}
              onPick={(index) => {
                const option = activeQuestion.options[index];
                if (option) handleOptionSelection(activeQuestion.id, option.value ?? option.label);
              }}
            />
          )}
          {stopped ? (
            <RequestNote>
              <T>The agent has stopped: this request can no longer be answered.</T>
            </RequestNote>
          ) : null}
        </>
      )}
    </AskCard>
  );
}
