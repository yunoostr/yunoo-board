import {
  type PendingUserInputDraftAnswer,
  buildPendingUserInputAnswers,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@yunoo/client-runtime/state/pending-user-input";
import type { EnvironmentId, InboxQuestionItem } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { ChevronLeftIcon, EllipsisIcon } from "lucide-react";
import { type Ref, useContext, useState } from "react";

import { InboxActionsHeld } from "../../inbox/InboxActions";
import { useInboxQuestion } from "../../inbox/InboxQuestionDetail";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { AnswerField, type AnswerFieldHandle } from "../requests/AnswerField";
import {
  AnswerButton,
  REQUEST_LINK_CLASS,
  RequestButton,
  RequestCard,
  RequestError,
  RequestFooter,
  RequestFooterSpace,
  RequestNote,
} from "../requests/RequestCard";
import { questionChoices, RequestChoices } from "../requests/RequestChoices";
import { plainTitle, RequestContext, RequestTitle } from "./RequestPage";

/** A bot's questions, one at a time: a numbered answer, or the owner's own words. */
export function QuestionRequest(props: {
  readonly item: InboxQuestionItem;
  readonly environmentId: EnvironmentId;
  /** The bot the answer goes to, or null for a thread no bot runs. */
  readonly botName: string | null;
  readonly fieldRef: Ref<AnswerFieldHandle>;
  readonly onSent: () => void;
}) {
  // Apart from the rest: the compiler takes everything read beside a ref for the ref itself.
  const { fieldRef, ...request } = props;
  const { item, environmentId, botName } = request;
  const gt = useGT();
  const held = useContext(InboxActionsHeld);
  const {
    context,
    drafts,
    edits,
    error,
    parts,
    recommendedAnswers,
    restoredText,
    resumable,
    sending,
    setEdits,
    stop,
    submit,
  } = useInboxQuestion(request);
  const { questions } = item;
  const [step, setStep] = useState(0);
  const question = questions[step];
  if (question === undefined) return null;
  const part = parts.questions[step];
  const several = questions.length > 1;
  const isLast = step === questions.length - 1;
  const disabled = sending || held || !resumable;
  const draft = drafts[question.id];
  const answered =
    resolvePendingUserInputAnswer(question, draft) !== null || question.required === false;

  /** Keeps the answer to this question and goes on: to the next one, or out. */
  const goOn = (next: Record<string, PendingUserInputDraftAnswer>, text?: string) => {
    setEdits(next);
    if (!isLast) {
      setStep(step + 1);
      return Promise.resolve(true);
    }
    return submit(buildPendingUserInputAnswers(questions, { ...drafts, ...next }), text, next);
  };
  const pick = (index: number) => {
    const option = question.options[index];
    if (option === undefined) return;
    const value = option.value ?? option.label;
    if (question.multiSelect === true) {
      const picked = togglePendingUserInputOptionSelection(question, draft, value);
      return setEdits({ ...edits, [question.id]: picked });
    }
    // Picked again on the way back, it stays picked: a choice is never taken off by its own press.
    const picked = togglePendingUserInputOptionSelection(question, undefined, value);
    void goOn({ ...edits, [question.id]: picked });
  };
  const takesText = question.allowCustomAnswer !== false;
  const isAnswerOnly = question.options.length === 0;

  return (
    <>
      {several ? (
        <p className="mb-1 text-nd-control text-nd-text-faint tabular-nums">
          {gt`Question ${{ step: step + 1 }} of ${{ total: questions.length }}`}
        </p>
      ) : null}
      <RequestTitle>{plainTitle(part?.title ?? question.question)}</RequestTitle>
      {context === null ? null : <RequestContext text={context} environmentId={environmentId} />}
      {part?.context == null ? null : (
        <RequestContext text={part.context} environmentId={environmentId} />
      )}
      {isAnswerOnly ? null : (
        <RequestCard className="mt-4">
          <RequestChoices
            key={question.id}
            choices={questionChoices(question, draft)}
            multiple={question.multiSelect === true}
            disabled={disabled}
            label={plainTitle(part?.title ?? question.question)}
            onPick={pick}
          />
          {question.multiSelect === true && question.minSelections !== undefined ? (
            <RequestNote>{gt`Choose at least ${{ count: question.minSelections }}.`}</RequestNote>
          ) : null}
        </RequestCard>
      )}
      {resumable ? (
        <>
          {takesText ? (
            <AnswerField
              key={question.id}
              ref={fieldRef}
              environmentId={environmentId}
              ownerKey={`inbox-answer:${environmentId}:${item.id}:${question.id}`}
              placeholder={
                isAnswerOnly || botName === null
                  ? gt`Your answer`
                  : gt`Or answer something else to ${{ name: botName }}`
              }
              initialText={draft?.customAnswer ?? (several ? "" : restoredText)}
              disabled={disabled}
              onSend={(text) =>
                goOn(
                  {
                    ...edits,
                    [question.id]: setPendingUserInputCustomAnswer(question, undefined, text),
                  },
                  several ? undefined : text,
                )
              }
              // Typed and not sent, it still counts for "Next question", as in the thread.
              onTextChange={(text) =>
                setEdits({
                  ...edits,
                  [question.id]: setPendingUserInputCustomAnswer(question, draft, text),
                })
              }
            />
          ) : null}
          <RequestFooter>
            {step > 0 ? (
              <button
                type="button"
                className={REQUEST_LINK_CLASS}
                disabled={disabled}
                onClick={() => setStep(step - 1)}
              >
                <ChevronLeftIcon aria-hidden />
                <T>Previous question</T>
              </button>
            ) : null}
            <RequestFooterSpace />
            <Menu>
              <MenuTrigger
                disabled={disabled}
                render={
                  <RequestButton
                    variant="ghost"
                    size="icon-xs"
                    className="w-(--nd-control-height) sm:w-(--nd-control-height)"
                    aria-label={gt`Other answers`}
                  />
                }
              >
                <EllipsisIcon aria-hidden />
              </MenuTrigger>
              <MenuPopup align="end">
                {several && recommendedAnswers !== null ? (
                  <MenuItem onClick={() => void submit(recommendedAnswers, undefined)}>
                    <T>Send the recommended answers</T>
                  </MenuItem>
                ) : null}
                <MenuItem onClick={() => void stop()}>
                  <T>Stop this run</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
            {several || question.multiSelect === true ? (
              <AnswerButton
                key={question.id}
                variant="default"
                disabled={disabled || !answered}
                onAnswer={() => void goOn(edits)}
              >
                {!isLast ? gt`Next question` : several ? gt`Send the answers` : gt`Send answer`}
              </AnswerButton>
            ) : null}
          </RequestFooter>
          <RequestError>{error}</RequestError>
        </>
      ) : (
        <p className="mt-4 text-nd-text-muted">
          <T>This question can no longer be answered here. Open the thread to continue.</T>
        </p>
      )}
    </>
  );
}
