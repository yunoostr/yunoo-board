import { useAtomValue } from "@effect/atom-react";
import { isClosedQuestionError, thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  afterBotAnswer,
  type BotAnswerDraft,
  botQuestionStep,
} from "@yunoo/client-runtime/state/botQuestion";
import {
  type PendingUserInputDraftAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@yunoo/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentId, InboxQuestionItem } from "@yunoo/contracts";
import { markdownProseDirection } from "@yunoo/shared/textDirection";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { cn } from "../../lib/cn";
import { keepBotAnswerDraft, useBotAnswerDraft } from "../../state/bot-wait-panel";
import { inboxDecision } from "../../state/inbox";
import { sentDecisionsAtom } from "../../state/inbox-decision";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { QuestionOption, QuestionText } from "./QuestionParts";

/** A short answer, or what to do about a bot: a finger's height, as wide as it says. */
export function AnswerButton(props: {
  readonly label: string;
  readonly hint?: string;
  readonly disabled: boolean;
  /** Less in sight than the answers beside it. */
  readonly quiet?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={props.hint}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "min-h-11 items-center justify-center rounded-full active:opacity-70 android:min-h-12",
        props.quiet ? "px-1" : "border border-border bg-input px-5",
        props.disabled && "opacity-50",
      )}
    >
      <AppText
        className={cn(
          "text-center font-yunoo-medium text-sm",
          props.quiet ? "text-foreground-muted" : "text-foreground",
        )}
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}

/**
 * A bot's question with its answers, on its row over the message field. It has everything the bot
 * asks: nothing is cut, so nobody says yes to what they did not see.
 */
export function BotWaitQuestion(props: {
  readonly item: InboxQuestionItem;
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly workspaceRoot: string | null;
  readonly mayAnswer: boolean;
  /** False for a press made for what stood there a moment ago. */
  readonly claimPress: () => boolean;
  /** The keyboard comes out for this answer, or goes. */
  readonly onWritingChange: (writing: boolean) => void;
}) {
  const { item, environmentId, name, mayAnswer, claimPress, onWritingChange } = props;
  const { requestId, questions } = item;
  const gt = useGT();
  const m = useMessages();
  const draft = useBotAnswerDraft(requestId);
  // The inbox shows the same question: whichever sends the answer locks both, until the server has it.
  const sent = useAtomValue(sentDecisionsAtom, (decisions) =>
    decisions.some(
      (decision) => decision.environmentId === environmentId && decision.id === item.id,
    ),
  );
  // Only a press on "Another answer" brings the keyboard out, not a panel that opens again.
  const [begun, setBegun] = useState(false);
  const [closed, setClosed] = useState<string | null>(null);
  const [error, setError] = useState(() => inboxDecision(environmentId, item).failed()?.error);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });

  const step = botQuestionStep(questions, draft);
  if (step === null) return null;
  const { question, index, answers, answer, written, writing, isLast } = step;
  const locked = sent || closed !== null || !mayAnswer;
  const setDirection = markdownProseDirection(`${step.context} ${step.title}`);
  const text = {
    environmentId,
    threadId: item.threadId,
    workspaceRoot: props.workspaceRoot,
    setDirection,
  };

  const keep = (change: Partial<BotAnswerDraft>) =>
    keepBotAnswerDraft(requestId, { answers: {}, index, writing, ...draft, ...change });

  const goOn = async (next: PendingUserInputDraftAnswer) => {
    const after = afterBotAnswer(questions, step, next);
    if (after?.type === "ask") keep(after.draft);
    if (after?.type !== "send") return;
    const decision = inboxDecision(environmentId, item);
    // Refused while an answer to it is on its way, from here or from the inbox.
    if (!decision.begin("answered", { edits: { ...answers, [question.id]: next } })) return;
    setError(undefined);
    const result = await respond({
      environmentId,
      input: { threadId: item.threadId, requestId, answers: after.answers },
    });
    decision.settle();
    // What was answered stays in sight, locked, until the server no longer has the question.
    if (result._tag === "Success") return;
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    const message =
      failure === null ? null : (thrownErrorMessage(failure, m) ?? gt`The answer was not sent`);
    // Answered elsewhere, or no longer asked: nothing left, and nothing failed.
    if (isClosedQuestionError(failure)) {
      decision.rollback(null);
      setClosed(message);
      return;
    }
    decision.rollback(message);
    setError(message);
  };
  const pick = (value: string) => {
    if (locked || !claimPress()) return;
    const next = togglePendingUserInputOptionSelection(question, answer, value);
    if (question.multiSelect) keep({ answers: { ...answers, [question.id]: next } });
    else void goOn(next);
  };
  const submitWritten = () => {
    if (locked || written.trim() === "" || !claimPress()) return;
    void goOn(setPendingUserInputCustomAnswer(question, answer, written));
  };

  return (
    <View className="gap-2 pt-0.5">
      {step.context === "" ? null : (
        <QuestionText {...text} markdown={step.context} preserveSoftBreaks variant="context" />
      )}
      <QuestionText {...text} markdown={step.title} preserveSoftBreaks />
      {mayAnswer ? (
        <>
          {step.chips
            ? null
            : step.options.map(({ option, value, selected }) => (
                <QuestionOption
                  key={value}
                  {...text}
                  question={question}
                  option={option}
                  selected={selected}
                  role={question.multiSelect ? "checkbox" : "button"}
                  disabled={locked}
                  busy={sent}
                  onPress={() => pick(value)}
                />
              ))}
          {writing ? (
            <AnswerField
              // A draft of another question must not show in this one's field.
              key={question.id}
              label={gt`Your answer for ${{ name }}`}
              text={written}
              autoFocus={begun}
              disabled={locked}
              sendLabel={isLast ? gt`Send the answer to ${{ name }}` : gt`Next question`}
              onChangeText={(value) =>
                keep({
                  answers: {
                    ...answers,
                    [question.id]: setPendingUserInputCustomAnswer(question, answer, value),
                  },
                })
              }
              onSend={submitWritten}
              onFocusChange={onWritingChange}
              onCancel={question.options.length === 0 ? null : () => keep({ writing: false })}
            />
          ) : (
            <View className="flex-row flex-wrap items-center gap-2">
              {step.chips
                ? step.options.map(({ option, value }) => (
                    <AnswerButton
                      key={value}
                      label={option.label}
                      disabled={locked}
                      onPress={() => pick(value)}
                    />
                  ))
                : null}
              {question.multiSelect ? (
                <AnswerButton
                  label={isLast ? gt`Send answer` : gt`Next question`}
                  disabled={locked || !step.answered}
                  onPress={() => {
                    if (claimPress()) void goOn(answer ?? {});
                  }}
                />
              ) : null}
              {step.mayWrite ? (
                <AnswerButton
                  label={gt`Another answer`}
                  quiet
                  disabled={locked}
                  onPress={() => {
                    // Before the keyboard comes out, which would close the panel otherwise.
                    onWritingChange(true);
                    setBegun(true);
                    keep({ writing: true });
                  }}
                />
              ) : null}
            </View>
          )}
          {questions.length > 1 ? (
            <View className="flex-row items-center justify-between gap-3">
              {index > 0 ? (
                <AnswerButton
                  label={gt`Previous question`}
                  quiet
                  disabled={locked}
                  onPress={() => keep({ index: index - 1, writing: false })}
                />
              ) : (
                <View />
              )}
              <AppText className="text-xs tabular-nums text-foreground-muted">
                {index + 1}/{questions.length}
              </AppText>
            </View>
          ) : null}
          {(closed ?? error ?? null) === null ? null : (
            <AppText
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className={cn(
                "text-sm",
                closed === null ? "text-danger-foreground" : "text-foreground-muted",
              )}
            >
              {closed ?? error}
            </AppText>
          )}
        </>
      ) : null}
    </View>
  );
}

function AnswerField(props: {
  readonly label: string;
  readonly text: string;
  readonly autoFocus: boolean;
  readonly disabled: boolean;
  readonly sendLabel: string;
  readonly onChangeText: (text: string) => void;
  readonly onSend: () => void;
  readonly onFocusChange: (focused: boolean) => void;
  /** Back to the offered answers; null when there are none. */
  readonly onCancel: (() => void) | null;
}) {
  const gt = useGT();
  // The input owns its text: a controlled value would discard iOS's pending autocorrection.
  const [initialText] = useState(props.text);
  const focused = useRef(props.autoFocus);
  const { onFocusChange } = props;
  // An unmounted native input never emits blur.
  const releaseFocus = useEffectEvent(() => {
    if (focused.current) onFocusChange(false);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- releases keyboard ownership on unmount, since an unmounted native input never emits blur
  useEffect(() => () => releaseFocus(), []);
  return (
    <View className="flex-row items-center gap-1.5">
      <View className="min-w-0 flex-1 flex-row items-end rounded-[24px] border border-input-border bg-input p-0.5 pl-3.5">
        <AppTextInput
          accessibilityLabel={props.label}
          placeholder={gt`Your answer`}
          defaultValue={initialText}
          autoFocus={props.autoFocus}
          editable={!props.disabled}
          onChangeText={props.onChangeText}
          onFocus={() => {
            focused.current = true;
            onFocusChange(true);
          }}
          onBlur={() => {
            focused.current = false;
            onFocusChange(false);
          }}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={props.onSend}
          className="min-h-[44px] min-w-0 flex-1 bg-transparent py-2.5 pr-3 font-sans text-base text-foreground"
        />
        <ControlPill
          accessibilityLabel={props.sendLabel}
          icon="arrow.up"
          variant="primary"
          disabled={props.disabled || props.text.trim() === ""}
          onPress={props.onSend}
        />
      </View>
      {props.onCancel === null ? null : (
        <ControlPill
          accessibilityLabel={gt`Back to the offered answers`}
          icon="xmark"
          disabled={props.disabled}
          onPress={props.onCancel}
        />
      )}
    </View>
  );
}
