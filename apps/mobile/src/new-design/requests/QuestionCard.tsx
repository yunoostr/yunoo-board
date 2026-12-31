import { useAtomValue } from "@effect/atom-react";
import { isClosedQuestionError, thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  isRecommendedOption,
  optionTitle,
  userInputQuestionParts,
} from "@yunoo/client-runtime/state/inbox";
import { isPendingUserInputOptionSelected } from "@yunoo/client-runtime/state/pending-user-input";
import type { WaitedQuestion } from "@yunoo/client-runtime/state/questionAnswer";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type {
  ThreadPendingUserInput,
  ThreadUserInputQuestion,
} from "@yunoo/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { markdownProseDirection } from "@yunoo/shared/textDirection";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Keyboard, type LayoutChangeEvent, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import * as Dialog from "../../components/ui/Dialog";
import { QuestionAttachments } from "../../features/threads/QuestionAttachments";
import { QuestionText } from "../../features/threads/QuestionParts";
import { cn } from "../../lib/cn";
import type { ComposerMediaSource } from "../../lib/composerImages";
import {
  dismissedHere,
  forgetUnsentText,
  placeQuestion,
  questionAnswersAtom,
} from "../../state/question-answers";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ChatSheet } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { NdText, useNewDesignTextStyle } from "../NdText";
import { useLargeText } from "../useLargeText";
import { AskTextWidth } from "./AskTextWidth";
import {
  CardButton,
  type CardHeadRef,
  CardLine,
  ConversationCard,
  useTitleInset,
  WaitsForYou,
} from "./ConversationCard";
import { optionValue } from "./questionSteps";
import { UnsentText } from "./UnsentText";
import { useAnswerGuard } from "./useAnswerGuard";
import { useQuestionAnswer } from "./useQuestionAnswer";

const MAX_LINES = 5;
/** The room around the text of the field, which stands in a line as tall as a button. */
const FIELD_PADDING = 10;

export interface QuestionCardProps {
  readonly question: ThreadPendingUserInput;
  /** The thread that asks, which the answer goes to. */
  readonly threadRef: ScopedThreadRef;
  readonly bot: ShownBot | null;
  /** The name to show; null for a thread without a bot. */
  readonly name: string | null;
  /** The conversation that shows it, when it waits for the thread that asks. */
  readonly waitedIn: WaitedQuestion["waiting"] | null;
  readonly time: string;
  readonly workspaceRoot: string | null;
  /** The machine does not respond: nothing can be sent until it is back. */
  readonly offline: boolean;
  readonly machine: string | null;
  readonly headRef: CardHeadRef;
  readonly onWritingChange: (writing: boolean) => void;
  /** Where the line of the field ends, from the top of the card. */
  readonly onFieldLayout: (bottom: number) => void;
}

/**
 * A question put to the person, open where it came in the conversation. It is the one place that
 * writes it, in the thread that asks as in the one that waits for its bot.
 */
export function QuestionCard(props: QuestionCardProps) {
  const { question, threadRef, bot, name, waitedIn } = props;
  const { environmentId, threadId } = threadRef;
  const { questions, requestId } = question;
  const gt = useGT();
  const mayAnswer = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const answer = useQuestionAnswer({ environmentId, threadId, requestId, questions });
  const { active, index, key, send, text } = answer;
  const inset = useTitleInset(bot !== null);
  const titleSize = useNewDesignTextStyle("body");
  const detailSize = useNewDesignTextStyle("secondary");
  const guarded = useAnswerGuard(`${requestId}:${index}`);
  const unsent = useAtomValue(questionAnswersAtom, (state) => state.unsent[key]);
  const [dismissing, setDismissing] = useState(false);
  const stopped = question.responseCapability === "not_resumable";
  const sending = send?.status === "sending";
  const locked = sending || send?.status === "closed" || dismissing;
  // What is written meanwhile stays, and leaves once the machine is back.
  const held = locked || props.offline;
  const botId = bot?.id ?? null;
  const begun = text !== "" || answer.hasFiles || sending;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- remembers, in this phone's storage, the conversation that shows what was begun
  useEffect(() => {
    if (!begun) return;
    placeQuestion(
      key,
      waitedIn === null
        ? null
        : {
            waiting: waitedIn,
            threadId,
            botId,
            requestId,
            createdAt: question.createdAt,
            questions,
          },
    );
  }, [begun, key, waitedIn, threadId, botId, requestId, question.createdAt, questions]);

  if (active === null) return null;
  const parts = userInputQuestionParts(questions);
  const title = parts.questions[index]?.title ?? active.question;
  const detail = [parts.context, parts.questions[index]?.context ?? null]
    .filter((part) => part !== null && part !== "")
    .join("\n\n");
  const direction = markdownProseDirection([title, detail].join(" "));
  const said = (markdown: string, variant: "title" | "context") => (
    <AskTextWidth inset={inset}>
      <QuestionText
        markdown={markdown}
        environmentId={environmentId}
        threadId={threadId}
        workspaceRoot={props.workspaceRoot}
        setDirection={direction}
        preserveSoftBreaks
        variant={variant}
        size={variant === "title" ? sizeOf(titleSize) : sizeOf(detailSize)}
      />
    </AskTextWidth>
  );
  const open = mayAnswer && !stopped;
  const multiple = active.multiSelect === true;
  const takesText = active.allowCustomAnswer !== false;
  const spokenTitle = markdownExcerpt(title);
  const submit = () => {
    if (!open || held || !answer.ready) return;
    guarded(() => {
      if (answer.isLast) Keyboard.dismiss();
      answer.advance();
    });
  };
  const button = (
    <CardButton
      label={
        sending && send.option === null
          ? gt`Sending`
          : answer.isLast
            ? gt({ context: "button that sends an answer" })`Send`
            : gt({ context: "button that goes to the next question" })`Next`
      }
      tone={answer.ready && !props.offline ? "strong" : "quiet"}
      disabled={held || !answer.ready}
      busy={sending}
      onPress={submit}
    >
      {sending && send.option === null ? (
        <AppActivityIndicator size="small" colorClassName="accent-nd-strong-text" />
      ) : null}
    </CardButton>
  );

  return (
    <ConversationCard
      bot={bot}
      environmentId={environmentId}
      headRef={props.headRef}
      who={<WaitsForYou name={name} />}
      spoken={
        name === null
          ? gt`The agent asks: ${{ question: spokenTitle }}`
          : gt`${{ name }} asks: ${{ question: spokenTitle }}`
      }
      time={props.time}
      count={
        questions.length > 1 ? gt`${{ step: index + 1 }} of ${{ total: questions.length }}` : null
      }
      title={said(title, "title")}
      detail={detail === "" ? null : said(detail, "context")}
      corner={
        question.dismissible && mayAnswer ? (
          <DismissButton
            threadRef={threadRef}
            requestId={requestId}
            answerKey={key}
            disabled={held}
            onBusy={setDismissing}
          />
        ) : undefined
      }
    >
      {active.options.length === 0 ? null : (
        <Choices
          question={active}
          inset={inset}
          hasFace={bot !== null}
          role={multiple ? "checkbox" : answer.picksAtOnce ? "button" : "radio"}
          selected={(value) =>
            isPendingUserInputOptionSelected(active, answer.drafts[active.id], value)
          }
          sending={sending ? send.option : null}
          enabled={open && !held}
          onPick={(value) => {
            if (answer.picksAtOnce) guarded(() => answer.pick(value));
            else answer.pick(value);
          }}
          preview={(markdown) => (
            <AskTextWidth inset={inset}>
              <QuestionText
                markdown={markdown}
                environmentId={environmentId}
                threadId={threadId}
                workspaceRoot={props.workspaceRoot}
                setDirection={direction}
                preserveSoftBreaks
                size={sizeOf(detailSize)}
              />
            </AskTextWidth>
          )}
        />
      )}
      {!open ? null : takesText ? (
        <AnswerField
          key={active.id}
          threadRef={threadRef}
          requestId={requestId}
          question={active}
          questions={questions}
          text={text}
          forWhom={name}
          locked={locked}
          button={button}
          onType={answer.type}
          onPrevious={index > 0 && !locked ? answer.previous : null}
          onWritingChange={props.onWritingChange}
          onLayout={({ nativeEvent: { layout } }) => props.onFieldLayout(layout.y + layout.height)}
        />
      ) : answer.picksAtOnce ? null : (
        <View className="border-t border-nd-fill px-4 py-1">
          {index > 0 && !locked ? <PreviousQuestion onPress={answer.previous} /> : null}
          <View className="flex-row items-center gap-3">
            <NdText size="secondary" className="min-w-0 flex-1 text-nd-muted">
              {multiple ? gt`You can choose several.` : null}
            </NdText>
            {button}
          </View>
        </View>
      )}
      {send?.status === "failed" ? (
        <CardLine inset={inset}>
          <NdText
            size="secondary"
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-nd-negative"
          >
            {send.message}
          </NdText>
        </CardLine>
      ) : null}
      {unsent === undefined ? null : (
        <CardLine inset={inset}>
          <UnsentText
            text={Object.values(unsent).flat().join("\n\n")}
            onErase={() => forgetUnsentText(key)}
          />
        </CardLine>
      )}
      {stopped ? (
        <CardNote inset={inset}>
          {gt`The agent has stopped: this request can no longer be answered.`}
        </CardNote>
      ) : !mayAnswer ? (
        <CardNote inset={inset}>{gt`This device can read the question, not answer it.`}</CardNote>
      ) : props.offline ? (
        <CardNote inset={inset}>
          {props.machine === null
            ? gt`The machine does not respond. You can answer once it is back.`
            : gt`The machine ${{ machine: props.machine }} does not respond. You can answer once it is back.`}
        </CardNote>
      ) : null}
    </ConversationCard>
  );
}

const sizeOf = ({ fontSize = 17, lineHeight = 23 }: ReturnType<typeof useNewDesignTextStyle>) => ({
  fontSize,
  lineHeight,
});

const CardNote = (props: { readonly inset: number; readonly children: string }) => (
  <CardLine inset={props.inset}>
    <NdText size="secondary" accessibilityLiveRegion="polite" className="text-nd-muted">
      {props.children}
    </NdText>
  </CardLine>
);

/** The answers a bot offers, each on a line of its own with all it says. */
function Choices(props: {
  readonly question: ThreadUserInputQuestion;
  readonly inset: number;
  readonly hasFace: boolean;
  readonly role: "button" | "checkbox" | "radio";
  readonly selected: (value: string) => boolean;
  /** The choice on its way: it turns, and the others step back. */
  readonly sending: string | null;
  readonly enabled: boolean;
  readonly onPick: (value: string) => void;
  readonly preview: (markdown: string) => ReactNode;
}) {
  const { enabled, inset, question, role, sending } = props;
  const gt = useGT();
  const large = useLargeText();
  return (
    <View accessibilityRole={role === "radio" ? "radiogroup" : undefined}>
      {question.options.map((option, at) => {
        const value = optionValue(option);
        const on = props.selected(value);
        const leaves = sending === value;
        const title = optionTitle(option.label);
        const description = option.description === option.label ? null : option.description;
        const mark = isRecommendedOption(option.label)
          ? gt({ context: "the answer a bot advises" })`Suggested`
          : null;
        return (
          <View key={value} className="border-t border-nd-fill">
            <Pressable
              accessibilityRole={role}
              accessibilityLabel={[title, description, mark].filter(Boolean).join(". ")}
              accessibilityState={{
                disabled: !enabled,
                busy: leaves,
                ...(role === "button" ? {} : { checked: on }),
              }}
              disabled={!enabled}
              onPress={() => props.onPick(value)}
              className={cn(
                "flex-row items-start active:bg-nd-bubble",
                sending !== null && !leaves && "opacity-45",
              )}
              style={{ minHeight: ND.touch, paddingVertical: 11, paddingRight: 16 }}
            >
              <View
                className="items-center"
                // The number stands in the middle of the bot's face above it.
                style={{ width: props.hasFace && !large ? inset : 52, paddingTop: 1 }}
              >
                {leaves ? (
                  <View className="size-5 items-center justify-center">
                    <AppActivityIndicator size="small" colorClassName="accent-nd-text" />
                  </View>
                ) : (
                  <View
                    className={cn(
                      "min-h-5 min-w-5 items-center justify-center rounded-md border",
                      on ? "border-nd-strong bg-nd-strong" : "border-nd-fill",
                    )}
                  >
                    {on ? (
                      <NdIcon
                        name="checkmark"
                        size={12}
                        tintColorClassName="accent-nd-strong-text"
                      />
                    ) : role === "checkbox" ? null : (
                      <NdText size="note" className="tabular-nums text-nd-muted">
                        {at + 1}
                      </NdText>
                    )}
                  </View>
                )}
              </View>
              <View className="min-w-0 flex-1">
                <View className={cn(!large && "flex-row items-baseline gap-3")}>
                  <NdText size="secondary" weight="medium" className={cn(!large && "flex-1")}>
                    {title}
                  </NdText>
                  {mark === null ? null : (
                    <NdText size="note" className="shrink-0 text-nd-muted">
                      {mark}
                    </NdText>
                  )}
                </View>
                {description ? (
                  <NdText size="secondary" className="text-nd-muted">
                    {description}
                  </NdText>
                ) : null}
              </View>
            </Pressable>
            {option.preview ? (
              <View style={{ paddingLeft: inset, paddingRight: 16, paddingBottom: 11 }}>
                {props.preview(option.preview)}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function PreviousQuestion(props: { readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="-ml-1.5 flex-row items-center gap-1 self-start active:opacity-55"
      style={{ minHeight: ND.touch }}
    >
      <NdIcon name="chevron.left" size={18} tintColorClassName="accent-nd-muted" />
      <NdText size="secondary" className="text-nd-muted">
        {gt`Previous question`}
      </NdText>
    </Pressable>
  );
}

/** The last line of an open question: the person's own words and files, then the button that sends. */
function AnswerField(props: {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: string;
  readonly question: ThreadUserInputQuestion;
  readonly questions: ReadonlyArray<ThreadUserInputQuestion>;
  readonly text: string;
  readonly forWhom: string | null;
  readonly locked: boolean;
  readonly button: ReactNode;
  readonly onType: (text: string) => void;
  readonly onPrevious: (() => void) | null;
  readonly onWritingChange: (writing: boolean) => void;
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  const { forWhom, question } = props;
  const gt = useGT();
  const { fontSize = 17, lineHeight = 23 } = useNewDesignTextStyle("body");
  const [writing, setWriting] = useState(false);
  const label =
    question.options.length > 0
      ? gt({ context: "field for an answer that is not among the choices" })`Another answer`
      : gt`Your answer`;
  const placeholder =
    question.multiSelect === true && question.options.length > 0
      ? gt`Choose several, or write your answer`
      : label;
  const field = {
    placeholder,
    accessibilityLabel: forWhom === null ? label : gt`${{ label }}, for ${{ name: forWhom }}`,
    inputStyle: {
      fontSize,
      lineHeight,
      minHeight: lineHeight + FIELD_PADDING * 2,
      maxHeight: lineHeight * MAX_LINES + FIELD_PADDING * 2,
      paddingTop: FIELD_PADDING,
      paddingBottom: FIELD_PADDING,
      paddingLeft: 0,
      paddingRight: 0,
    },
  };
  return (
    <View
      onLayout={props.onLayout}
      className={cn("border-t border-nd-fill", writing && "bg-nd-bubble")}
      style={{ paddingLeft: 16, paddingRight: 9, paddingVertical: 5 }}
    >
      {props.onPrevious === null ? null : <PreviousQuestion onPress={props.onPrevious} />}
      <QuestionAttachments
        threadRef={props.threadRef}
        requestId={props.requestId}
        question={question}
        questions={props.questions}
        disabled={props.locked}
        value={props.text}
        onChangeText={props.onType}
        onInputFocusChange={(focused) => {
          setWriting(focused);
          props.onWritingChange(focused);
        }}
        chatField={{
          ...field,
          draw: ({ input, onPick, strip }) => (
            <>
              {strip === null ? null : <View className="pt-2">{strip}</View>}
              <View className="flex-row items-end">
                <View className="min-w-0 flex-1">{input}</View>
                <AddFiles onPick={onPick} />
                <View className="shrink-0">{props.button}</View>
              </View>
            </>
          ),
        }}
      />
    </View>
  );
}

function AddFiles(props: {
  readonly onPick: ((kind: ComposerMediaSource | "files") => void) | null;
}) {
  const { onPick } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Attach files`}
        accessibilityState={{ disabled: onPick === null }}
        disabled={onPick === null}
        onPress={() => setOpen(true)}
        className="shrink-0 items-center justify-center active:opacity-55 disabled:opacity-40"
        style={{ width: ND.touch, height: ND.touch }}
      >
        <NdIcon name="plus" size={22} tintColorClassName="accent-nd-muted" />
      </Pressable>
      {open && onPick !== null ? (
        <ChatSheet onClosed={() => setOpen(false)}>
          <FileSources onPick={onPick} />
        </ChatSheet>
      ) : null}
    </>
  );
}

function FileSources(props: { readonly onPick: (kind: ComposerMediaSource | "files") => void }) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const row = (
    icon: "photo" | "camera" | "doc.text",
    title: string,
    kind: "library" | "camera" | "files",
  ) => <NdRow icon={icon} title={title} onPress={() => close(() => props.onPick(kind))} />;
  return (
    <>
      {row("photo", gt`Photo Library`, "library")}
      {row("camera", gt`Camera`, "camera")}
      {row("doc.text", gt`Choose Files`, "files")}
    </>
  );
}

function DismissButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: ThreadPendingUserInput["requestId"];
  readonly answerKey: string;
  readonly disabled: boolean;
  readonly onBusy: (busy: boolean) => void;
}) {
  const { answerKey, requestId, threadRef } = props;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const m = useMessages();
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const guarded = useAnswerGuard(requestId);
  const run = async () => {
    dismissedHere.add(answerKey);
    props.onBusy(true);
    const result = await dismiss({ environmentId, input: { threadId, requestId } });
    if (result._tag === "Success") return;
    dismissedHere.delete(answerKey);
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    // Closed meanwhile: the card is about to say so.
    if (isClosedQuestionError(failure)) return;
    props.onBusy(false);
    if (failure !== null) {
      Dialog.alert(
        gt`Failed to dismiss the question.`,
        thrownErrorMessage(failure, m) ?? undefined,
      );
    }
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Dismiss question without answering`}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => guarded(() => void run())}
      // It keeps its size under the finger, and takes no more room than the line it stands on.
      className="-my-3 -mr-3 items-center justify-center active:opacity-55 disabled:opacity-40"
      style={{ width: ND.touch, height: ND.touch }}
    >
      <NdIcon name="xmark" size={18} tintColorClassName="accent-nd-muted" />
    </Pressable>
  );
}
