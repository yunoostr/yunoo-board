import { isRecommendedOption, optionTitle } from "@yunoo/client-runtime/state/inbox";
import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import type { ThreadUserInputQuestion } from "@yunoo/client-runtime/state/thread-requests";
import type { PendingUserInput } from "@yunoo/client-runtime/work-log/thread-feed";
import type { BotId, EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import { markdownProseDirection } from "@yunoo/shared/textDirection";
import { part, plural, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import Animated, { type DerivedValue, useAnimatedStyle } from "react-native-reanimated";

import { QuestionText } from "../../features/threads/QuestionParts";
import { cn } from "../../lib/cn";
import { useEnvironmentBots } from "../../state/bot-directory";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";
import { useLargeText } from "../useLargeText";
import {
  AnswerButton,
  AnswerNote,
  CheckMark,
  FoldedAnswers,
  OfflineNote,
  QuietButton,
} from "./AnswerButton";
import type { AnswerBlock } from "./approvalRequest";
import { QuestionField } from "./QuestionField";
import { optionValue, pickedCount, questionIsSettled, sitsBeside } from "./questionSteps";
import { useAnswerGuard } from "./useAnswerGuard";

/** Long enough to see which answer took the tap. */
const PICK_DELAY_MS = 200;

export interface QuestionAnswersProps {
  readonly request: PendingUserInput;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly botId: BotId | null;
  readonly workspaceRoot: string | null;
  readonly machine: string | null;
  readonly blocked: AnswerBlock | null;
  readonly responding: boolean;
  readonly drafts: Readonly<Record<string, PendingUserInputDraftAnswer>>;
  /** All the questions have their answer, and nothing is still being sent up. */
  readonly complete: boolean;
  readonly step: number;
  readonly onStep: (step: number) => void;
  /** The height the answers and the field can take together. */
  readonly room: DerivedValue<number>;
  /** False when the option could not be taken; nothing is sent then. */
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => boolean;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmit: () => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
  readonly onStop: () => void;
  readonly onInputFocusChange: (focused: boolean) => void;
}

/**
 * What a bot's question waits for, with a message field that takes an answer in one's own words.
 * One question at a time; they leave together after the last one.
 */
export function QuestionAnswers(props: QuestionAnswersProps) {
  const { request, drafts, step } = props;
  const { questions, requestId } = request;
  const question = questions[step];
  const gt = useGT();
  const bots = useEnvironmentBots(props.environmentId);
  const bot = bots.find(({ id }) => id === props.botId)?.name ?? null;
  const stacked = useLargeText();
  const guarded = useAnswerGuard(`${requestId}:${step}`);
  const [writing, setWriting] = useState(false);
  const picked = useRef<ReturnType<typeof setTimeout> | null>(null);
  const forgetPick = () => {
    if (picked.current !== null) clearTimeout(picked.current);
    picked.current = null;
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- drops the pending send of a picked answer when its question goes away
  useEffect(
    () => () => {
      if (picked.current !== null) clearTimeout(picked.current);
      picked.current = null;
    },
    [],
  );
  const { room } = props;
  // The question stays in sight over its answers.
  const listStyle = useAnimatedStyle(() => ({ maxHeight: Math.max(140, room.value * 0.6) }));
  if (question === undefined) return null;

  const live = request.responseCapability !== "not_resumable";
  const canAnswer = live && !props.responding && props.blocked === null;
  const last = step === questions.length - 1;
  const multiple = question.multiSelect === true;
  const writes = question.allowCustomAnswer !== false;
  const count = pickedCount(question, drafts);
  const settled = questionIsSettled(question, drafts);
  const goOn = () => {
    forgetPick();
    if (!last) {
      props.onStep(step + 1);
      return;
    }
    // An earlier answer can have been undone since: its files may still be on their way.
    const missing = questions.findIndex((each) => !questionIsSettled(each, drafts));
    if (missing >= 0 && missing < step) props.onStep(missing);
    else void props.onSubmit();
  };
  const pick = (value: string) => {
    forgetPick();
    if (!props.onSelectOption(requestId, question, value) || multiple) return;
    picked.current = setTimeout(goOn, PICK_DELAY_MS);
  };
  const beside = !stacked && sitsBeside(question);
  const showsSend =
    multiple || (!writes && (question.options.length === 0 || question.required === false));
  const direction = markdownProseDirection(
    question.options.flatMap(({ label, description }) => [label, description ?? ""]).join(" "),
  );

  return (
    <View className="gap-2">
      <View className="gap-2" style={{ paddingHorizontal: ND.bubbleGutter }}>
        {questions.length < 2 ? null : (
          <View className="flex-row items-center justify-between px-1.5">
            {step === 0 ? (
              <View />
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Previous question`}
                accessibilityState={{ disabled: props.responding }}
                disabled={props.responding}
                onPress={() => {
                  forgetPick();
                  props.onStep(step - 1);
                }}
                className="-ml-1.5 flex-row items-center gap-1 active:opacity-55"
                style={{ minHeight: ND.touch }}
              >
                <NdIcon name="chevron.left" size={20} tintColorClassName="accent-nd-muted" />
                <NdText size="secondary" className="text-nd-muted">
                  {gt({ context: "the question before this one" })`Previous`}
                </NdText>
              </Pressable>
            )}
            <NdText size="secondary" className="tabular-nums text-nd-muted">
              {gt`${{ step: step + 1 }} of ${{ total: questions.length }}`}
            </NdText>
          </View>
        )}
        {!live ? (
          <>
            <AnswerNote>
              {bot === null
                ? gt`The agent can no longer receive this answer.`
                : gt`${{ name: bot }} can no longer receive this answer.`}
            </AnswerNote>
            <AnswerButton
              title={bot === null ? gt`Stop the agent` : gt`Stop ${{ name: bot }}`}
              effect={gt`Write afterwards to go on`}
              disabled={props.blocked !== null}
              onPress={() => guarded(props.onStop)}
            />
          </>
        ) : writing && question.options.length > 0 ? (
          <FoldedAnswers onUnfold={() => Keyboard.dismiss()}>
            {gt`${plural(
              { count: question.options.length },
              {
                one: part`${{ count: question.options.length }} suggested answer`,
                other: part`${{ count: question.options.length }} suggested answers`,
              },
            )}`}
          </FoldedAnswers>
        ) : (
          <>
            {props.blocked === "denied" ? (
              <AnswerNote tone="plain">{gt`This connection cannot submit answers.`}</AnswerNote>
            ) : props.blocked === "offline" ? (
              <OfflineNote machine={props.machine} />
            ) : null}
            {question.options.length === 0 ? null : (
              <Animated.ScrollView
                key={question.id}
                accessibilityRole={multiple ? undefined : "radiogroup"}
                style={listStyle}
                className="shrink grow-0"
                contentContainerClassName={cn("gap-2", beside && "flex-row items-stretch")}
                alwaysBounceVertical={false}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
              >
                {question.options.map((option) => {
                  const value = optionValue(option);
                  const on = isPendingUserInputOptionSelected(question, drafts[question.id], value);
                  return (
                    <View key={value} className={cn("gap-1.5", beside && "min-w-0 flex-1")}>
                      <AnswerButton
                        title={optionTitle(option.label)}
                        effect={
                          option.description === option.label ? undefined : option.description
                        }
                        {...(isRecommendedOption(option.label)
                          ? { mark: gt({ context: "the answer a bot advises" })`Suggested` }
                          : {})}
                        role={multiple ? "checkbox" : "radio"}
                        checked={on}
                        {...(multiple ? { leading: <CheckMark on={on} /> } : {})}
                        // Shows which one took the tap, before it leaves.
                        strong={!multiple && on}
                        disabled={!canAnswer}
                        onPress={multiple ? () => pick(value) : () => guarded(() => pick(value))}
                      />
                      {option.preview ? (
                        <View className="px-4 pb-1">
                          <QuestionText
                            markdown={option.preview}
                            environmentId={props.environmentId}
                            threadId={props.threadId}
                            workspaceRoot={props.workspaceRoot}
                            setDirection={direction}
                            preserveSoftBreaks
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </Animated.ScrollView>
            )}
            {showsSend ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !canAnswer || !settled }}
                disabled={!canAnswer || !settled}
                onPress={() => guarded(goOn)}
                className="items-center justify-center rounded-full bg-nd-strong px-5 active:opacity-70 disabled:opacity-40"
                style={{ minHeight: ND.button }}
              >
                <NdText weight="medium" className="text-nd-strong-text">
                  {!last
                    ? gt({ context: "goes to the next question" })`Next`
                    : multiple && count > 0
                      ? gt`${plural(
                          { count },
                          {
                            one: part`Send ${{ count }} answer`,
                            other: part`Send ${{ count }} answers`,
                          },
                        )}`
                      : gt({ context: "verb, sends the answers" })`Send`}
                </NdText>
              </Pressable>
            ) : null}
          </>
        )}
      </View>
      {writes ? (
        <QuestionField
          key={question.id}
          requestId={requestId}
          question={question}
          questions={questions}
          disabled={!canAnswer}
          value={drafts[question.id]?.customAnswer ?? ""}
          canSend={canAnswer && settled && (!last || props.complete)}
          sendLabel={last ? gt`Submit answer` : gt`Next question`}
          onSend={() => guarded(goOn)}
          onChangeText={(value) => {
            forgetPick();
            props.onChangeCustomAnswer(requestId, question.id, value);
          }}
          onInputFocusChange={(focused) => {
            setWriting(focused);
            props.onInputFocusChange(focused);
          }}
          {...(request.dismissible && !props.responding && props.blocked === null
            ? { onDismiss: () => void props.onDismiss() }
            : {})}
          {...(props.blocked === null ? { onStop: props.onStop } : {})}
          stopLabel={bot === null ? gt`Stop the agent` : gt`Stop ${{ name: bot }}`}
        />
      ) : (
        // No field, so no « + » to hold these.
        <View className="flex-row flex-wrap justify-center">
          {request.dismissible ? (
            <QuietButton
              label={gt`Pass without answering`}
              disabled={props.responding || props.blocked !== null}
              onPress={() => guarded(() => void props.onDismiss())}
            />
          ) : null}
          {live ? (
            <QuietButton
              label={bot === null ? gt`Stop the agent` : gt`Stop ${{ name: bot }}`}
              disabled={props.blocked !== null}
              onPress={() => guarded(props.onStop)}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
