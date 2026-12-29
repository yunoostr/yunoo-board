import { BotFace } from "../../components/BotFace";
import { Button } from "../../components/ui/Button";
import { useBot } from "../../state/bot-directory";
import { QuestionAttachments } from "./QuestionAttachments";
import type { BotId, EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import type { ThreadUserInputQuestion } from "@yunoo/client-runtime/state/thread-requests";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@yunoo/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { T, useGT } from "gt-react-native";
import { useEffect, useRef } from "react";
import { Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { useLiveThreadLinkLabels } from "../../state/entities";
import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import type { PendingUserInput } from "@yunoo/client-runtime/work-log/thread-feed";

/** Long enough to see which option took the tap, as on web. */
const OPTION_SEND_DELAY_MS = 200;

export interface PendingUserInputCardProps {
  readonly environmentId: EnvironmentId;
  /** The bot that asks; its face stands beside the question. */
  readonly botId: BotId | null;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopThread?: () => void;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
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
}

function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
  /** "context": small and muted, before a question. "title": large and bold, what it asks. */
  readonly variant?: "context" | "title";
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(props.workspaceRoot, link.path);
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path,
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={
        props.variant === "context"
          ? styles.contextTextStyle
          : props.variant === "title"
            ? styles.titleTextStyle
            : styles.nativeTextStyle
      }
      writingDirection={markdownProseDirection(markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks={props.preserveSoftBreaks}
    />
  );
}

function AskingFace(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly size: number;
}) {
  const bot = useBot(props.environmentId, props.botId);
  return bot === null ? null : (
    <BotFace environmentId={props.environmentId} bot={bot.bot} mood="waiting" size={props.size} />
  );
}

/** What an agent asks, over the composer. A single choice goes with one tap. */
export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const parts = userInputQuestionParts(props.pendingUserInput.questions);
  const { questions, requestId } = props.pendingUserInput;
  const onlyQuestion = questions.length === 1 ? questions[0] : undefined;
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === requestId;
  const responseDisabled = !canRespond || isResponding;
  const canSubmit = props.canOperateThread && !responseDisabled;
  // One choice among several is the whole answer: the tap sends it.
  const tapSends =
    onlyQuestion !== undefined &&
    onlyQuestion.multiSelect !== true &&
    onlyQuestion.options.length > 0;
  // The user's own words go with the button beside them, unless choices have to go with them.
  const fieldSends =
    onlyQuestion !== undefined &&
    onlyQuestion.multiSelect !== true &&
    onlyQuestion.allowCustomAnswer !== false;
  const showsSubmit = !fieldSends && !(tapSends && onlyQuestion?.required !== false);
  const optionSend = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelOptionSend = () => {
    if (optionSend.current !== null) clearTimeout(optionSend.current);
    optionSend.current = null;
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- drops a tapped option's pending send when its question goes away; the card is keyed by request
  useEffect(
    () => () => {
      if (optionSend.current !== null) clearTimeout(optionSend.current);
      optionSend.current = null;
    },
    [],
  );
  const selectOption = (question: ThreadUserInputQuestion, value: string) => {
    cancelOptionSend();
    if (!props.onSelectOption(requestId, question, value) || !tapSends || !canSubmit) return;
    const { onSubmit } = props;
    optionSend.current = setTimeout(() => {
      optionSend.current = null;
      void onSubmit();
    }, OPTION_SEND_DELAY_MS);
  };
  const submit = () => {
    cancelOptionSend();
    void props.onSubmit();
  };
  const excerpt = markdownExcerpt(parts.questions[0]?.title ?? "");
  const setDirection = markdownProseDirection(
    questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );

  const { cardCoverage, cardProgress, maxHeight } = props;
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const notifyCoverage = () => {
    // The card resizes with the keyboard every frame, so easing each sample would leave the
    // feed inset and floating controls trailing it.
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  };
  const handleBarLayout = (event: LayoutChangeEvent) => {
    barHeightRef.current = event.nativeEvent.layout.height;
    notifyCoverage();
  };
  const handleCardLayout = (event: LayoutChangeEvent) => {
    cardHeightRef.current = event.nativeEvent.layout.height;
    cardHeight.set(event.nativeEvent.layout.height);
    notifyCoverage();
  };
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    const travel = Platform.OS === "android" ? cardCoverage.value : cardHeight.value;
    return {
      maxHeight: maxHeight.value,
      opacity:
        Platform.OS === "android"
          ? Math.min(1, (progress * cardHeight.value) / Math.max(1, cardHeight.value - travel))
          : 1,
      transform: [{ translateY: (1 - progress) * travel }],
    };
  });
  // Android hit-tests inside the parent; its height is also the space the card takes below the feed.
  const androidBoundsStyle = useAnimatedStyle(() => ({
    paddingTop: cardCoverage.value * cardProgress.value,
  }));
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const stopButton = props.onStopThread ? (
    <ControlPill
      accessibilityLabel={gt({ context: "verb, stops the thread" })`Stop`}
      icon="stop.fill"
      variant="danger"
      className="h-9 w-9"
      disabled={!props.canOperateThread}
      onPress={props.onStopThread}
    />
  ) : null;
  const bar = (
    <View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center gap-2 rounded-full border border-border bg-card-alt py-1.5 pl-3 pr-1.5"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={excerpt}
        accessibilityHint={gt`Show the question and its options`}
        onPress={props.onToggleCollapsed}
        className="min-h-10 flex-1 flex-row items-center gap-2 active:opacity-70"
      >
        {props.botId === null ? null : (
          <AskingFace environmentId={props.environmentId} botId={props.botId} size={24} />
        )}
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 font-yunoo-medium text-sm text-foreground"
          style={proseDirectionStyle(excerpt, setDirection)}
        >
          {excerpt}
        </Text>
        <SymbolView
          name="chevron.up"
          size={12}
          tintColorClassName={"accent-icon-subtle"}
          type="monochrome"
        />
      </Pressable>
      {stopButton}
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-3.5"
      style={cardAnimatedStyle}
    >
      <ScrollView
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-2.5 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
      >
        {!canRespond ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            <T>
              The provider process for this request is no longer available. Interrupt or restart the
              run to continue.
            </T>
          </Text>
        ) : null}
        {questions.map((question, index) => {
          const draft = props.drafts[question.id];
          // As in the inbox: the question in large type, the context before it small, once.
          const questionPart = parts.questions[index];
          const title = questionPart?.title ?? question.question;
          const contexts = [index === 0 ? parts.context : null, questionPart?.context ?? null];
          return (
            <View key={question.id} className={cn("gap-2.5", index > 0 && "pt-2")}>
              <View className="flex-row items-start gap-2.5">
                {index === 0 && props.botId !== null ? (
                  <AskingFace environmentId={props.environmentId} botId={props.botId} size={32} />
                ) : null}
                <View className="min-w-0 flex-1 gap-1">
                  {contexts.map((context) =>
                    context === null ? null : (
                      <QuestionText
                        key={context}
                        markdown={context}
                        environmentId={props.environmentId}
                        threadId={props.threadId}
                        workspaceRoot={props.workspaceRoot}
                        setDirection={setDirection}
                        preserveSoftBreaks
                        variant="context"
                      />
                    ),
                  )}
                  <QuestionText
                    markdown={title}
                    environmentId={props.environmentId}
                    threadId={props.threadId}
                    workspaceRoot={props.workspaceRoot}
                    setDirection={setDirection}
                    preserveSoftBreaks
                    variant="title"
                  />
                </View>
                {index === 0 ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Hide the question and its options`}
                      hitSlop={6}
                      onPress={props.onToggleCollapsed}
                      className="h-9 w-9 items-center justify-center rounded-full bg-subtle-strong active:opacity-70"
                    >
                      <SymbolView
                        name="chevron.down"
                        size={13}
                        tintColorClassName={"accent-icon-subtle"}
                        type="monochrome"
                      />
                    </Pressable>
                    {stopButton}
                  </>
                ) : null}
              </View>
              <View className="gap-2">
                {question.options.map((option) => {
                  const optionValue = option.value ?? option.label.trim();
                  const selected = isPendingUserInputOptionSelected(question, draft, optionValue);
                  const description =
                    option.description !== option.label ? option.description : undefined;
                  return (
                    <View key={optionValue} className="gap-1.5">
                      <Pressable
                        accessibilityRole={
                          tapSends ? "button" : question.multiSelect ? "checkbox" : "radio"
                        }
                        accessibilityState={
                          tapSends
                            ? { selected, disabled: responseDisabled }
                            : { checked: selected, disabled: responseDisabled }
                        }
                        disabled={responseDisabled}
                        className={cn(
                          "min-h-12 w-full flex-row items-center gap-3 rounded-2xl border px-3.5 py-2.5 active:opacity-70",
                          selected ? "border-primary bg-primary/10" : "border-border bg-input",
                          isResponding && "opacity-50",
                        )}
                        onPress={() => selectOption(question, optionValue)}
                      >
                        {question.multiSelect ? (
                          <View
                            className={cn(
                              "h-5 w-5 items-center justify-center rounded-md border",
                              selected ? "border-primary bg-primary" : "border-foreground-tertiary",
                            )}
                          >
                            {selected ? (
                              <SymbolView
                                name="checkmark"
                                size={12}
                                tintColorClassName="accent-primary-foreground"
                                type="monochrome"
                              />
                            ) : null}
                          </View>
                        ) : null}
                        <View className="min-w-0 flex-1 gap-0.5">
                          <Text
                            className="font-yunoo-medium text-base text-foreground"
                            style={proseDirectionStyle(option.label, setDirection)}
                          >
                            {option.label}
                          </Text>
                          {description ? (
                            <Text
                              className="font-sans text-sm leading-5 text-foreground-muted"
                              style={proseDirectionStyle(description, setDirection)}
                            >
                              {description}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>
                      {option.preview ? (
                        <View className="px-3.5">
                          <QuestionText
                            markdown={option.preview}
                            environmentId={props.environmentId}
                            threadId={props.threadId}
                            workspaceRoot={props.workspaceRoot}
                            setDirection={setDirection}
                            preserveSoftBreaks
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
              {question.allowCustomAnswer !== false ? (
                <QuestionAttachments
                  key={`${requestId}:${question.id}`}
                  requestId={requestId}
                  question={question}
                  questions={questions}
                  disabled={responseDisabled}
                  value={draft?.customAnswer ?? ""}
                  onChangeText={(value) => {
                    cancelOptionSend();
                    props.onChangeCustomAnswer(requestId, question.id, value);
                  }}
                  {...(fieldSends
                    ? { send: { enabled: canSubmit && props.answers !== null, onPress: submit } }
                    : {})}
                  onInputFocusChange={props.onInputFocusChange}
                />
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      {showsSubmit ? (
        <Button
          label={questions.length > 1 ? gt`Submit answers` : gt`Submit answer`}
          fullWidth
          tone={props.answers ? "primary" : "secondary"}
          loading={isResponding}
          disabled={!canSubmit || props.answers === null}
          onPress={submit}
        />
      ) : null}
      {props.pendingUserInput.dismissible ? (
        <Button
          label={gt`Dismiss question without answering`}
          tone="text"
          disabled={isResponding}
          onPress={() => void props.onDismiss()}
        />
      ) : null}
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-tertiary">
          <T>This connection cannot submit answers.</T>
        </Text>
      ) : null}
    </Animated.View>
  );
  return (
    <Animated.View
      className="relative"
      style={Platform.OS === "android" ? androidBoundsStyle : undefined}
      onLayout={props.onLayout}
    >
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}
