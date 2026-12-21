import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";

/** `row` closes a chat, `stack` fills the page of an item. */
export type InboxDecisionLayout = "row" | "stack";

export interface InboxDecisionAction {
  readonly label: string;
  readonly onPress: () => void;
}

export interface InboxDecisionReply {
  readonly placeholder: string;
  /** What a failed send left in the field; the field opens with it. */
  readonly restored: string | undefined;
  /** Resolves true once the text is sent. */
  readonly onSend: (text: string) => Promise<boolean>;
}

export interface InboxDecisionOption {
  readonly label: string;
  readonly description: string;
  readonly recommended: boolean;
  readonly selected: boolean;
}

/** One question of a bot, in large type, with the context it came with and its options. */
export interface InboxDecisionQuestion {
  readonly id: string;
  readonly title: string;
  /** Markdown: context of this question alone. */
  readonly context: string | null;
  readonly options: ReadonlyArray<InboxDecisionOption>;
  /** Several options can be picked: each option is a checkbox, not a radio. */
  readonly multiSelect: boolean;
  readonly onSelect: (index: number) => void;
}

type ButtonTone = "primary" | "outline" | "quiet";

const TONE_CLASS_NAMES = {
  primary: ["bg-primary", "text-primary-foreground"],
  outline: ["border border-border bg-transparent", "text-foreground"],
  quiet: ["bg-transparent", "text-foreground-muted"],
} as const satisfies Record<ButtonTone, readonly [string, string]>;

function DecisionButton(props: {
  readonly label: string;
  readonly tone: ButtonTone;
  readonly disabled: boolean;
  readonly fullWidth: boolean;
  readonly onPress: () => void;
}) {
  const [containerClassName, labelClassName] = TONE_CLASS_NAMES[props.tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "min-h-12 items-center justify-center rounded-full px-5 active:opacity-70",
        props.fullWidth ? "w-full" : "self-start",
        containerClassName,
        props.disabled && "opacity-50",
      )}
    >
      <AppText className={cn("text-center font-yunoo-semibold text-base", labelClassName)}>
        {props.label}
      </AppText>
    </Pressable>
  );
}

function OptionCard(props: {
  readonly option: InboxDecisionOption;
  readonly multiSelect: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { option } = props;
  return (
    <Pressable
      accessibilityRole={props.multiSelect ? "checkbox" : "radio"}
      accessibilityLabel={option.label}
      accessibilityState={{ checked: option.selected, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      // As the thread's question card draws its options.
      className={cn(
        "min-h-12 rounded-2xl border px-3.5 py-3 active:opacity-70",
        option.selected ? "border-primary bg-primary/10" : "border-border bg-input",
        props.disabled && "opacity-50",
      )}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row flex-wrap items-center gap-x-2">
          <AppText
            className={cn(
              "font-yunoo-bold text-sm",
              option.selected ? "text-foreground" : "text-foreground-secondary",
            )}
          >
            {option.label}
          </AppText>
          {option.recommended ? (
            <AppText className="text-sm text-primary-text">{gt`Recommended`}</AppText>
          ) : null}
        </View>
        {option.description === "" ? null : (
          <AppText className="text-sm text-foreground-muted">{option.description}</AppText>
        )}
      </View>
    </Pressable>
  );
}

function ReplyField(props: {
  readonly reply: InboxDecisionReply;
  /** The owner just asked to reply; a field restored after a failure waits for a touch. */
  readonly autoFocus: boolean;
  readonly disabled: boolean;
  readonly layout: InboxDecisionLayout;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [text, setText] = useState(props.reply.restored ?? "");
  const trimmed = text.trim();
  const stack = props.layout === "stack";
  // A ref, not state: a second press before the next render must not send again.
  const sending = useRef(false);
  const send = async () => {
    if (trimmed === "" || props.disabled || sending.current) return;
    sending.current = true;
    const sent = await props.reply.onSend(trimmed).finally(() => {
      sending.current = false;
    });
    if (sent) setText("");
  };
  return (
    <View className="gap-3">
      <AppTextInput
        autoFocus={props.autoFocus}
        multiline
        accessibilityLabel={props.reply.placeholder}
        placeholder={props.reply.placeholder}
        value={text}
        editable={!props.disabled}
        onChangeText={setText}
        textAlignVertical="top"
        className="min-h-24"
      />
      <View className={cn("gap-2", stack ? "flex-col" : "flex-row items-center")}>
        <DecisionButton
          label={gt`Send`}
          tone="primary"
          fullWidth={stack}
          disabled={props.disabled || trimmed === ""}
          onPress={() => void send()}
        />
        <DecisionButton
          label={gt`Cancel`}
          tone="quiet"
          fullWidth={stack}
          disabled={props.disabled}
          onPress={() => {
            setText("");
            props.onCancel();
          }}
        />
      </View>
    </View>
  );
}

/**
 * What the owner decides, as the desktop words it: the question in bold, the sentence around it,
 * and the one row of buttons. Reply swaps the row for a field.
 */
export function InboxDecisionView(props: {
  readonly layout: InboxDecisionLayout;
  readonly question: string;
  /** A bot's questions. They replace `question` as the heading, under the context. */
  readonly questions: ReadonlyArray<InboxDecisionQuestion> | null;
  /** Markdown: a pull request or a ticket in it opens its page. */
  readonly context: string | null;
  readonly onOpenLink: (href: string) => void;
  /** The recommended answer. Absent, there is no filled button. */
  readonly primary: InboxDecisionAction | null;
  readonly secondary?: InboxDecisionAction | null;
  /** Stop, or Deny: a quiet button. */
  readonly stop?: InboxDecisionAction | null;
  readonly reply?: InboxDecisionReply | null;
  readonly disabled: boolean;
  /** Why nothing can be sent: the machine is away, or the question can no longer be answered here. */
  readonly notice: string | null;
  readonly error: string | null;
}) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const [replying, setReplying] = useState<"restored" | "opened" | null>(
    (props.reply?.restored ?? "") !== "" ? "restored" : null,
  );
  const stack = props.layout === "stack";
  const disabled = props.disabled || props.notice !== null;
  const reply = props.reply;

  return (
    <View className={cn("gap-3", stack ? "px-5" : "px-4")}>
      {props.questions === null ? (
        <AppText
          accessibilityRole="header"
          className={cn("font-yunoo-bold", stack ? "text-3xl" : "text-xl")}
        >
          {markdownExcerpt(props.question)}
        </AppText>
      ) : null}
      {props.context === null ? null : (
        <SelectableMarkdownText
          markdown={props.context}
          textStyle={styles.contextTextStyle}
          onLinkPress={props.onOpenLink}
        />
      )}
      {(props.questions ?? []).map((question) => (
        <View key={question.id} className="gap-2 pt-1">
          {question.context === null ? null : (
            <SelectableMarkdownText
              markdown={question.context}
              textStyle={styles.contextTextStyle}
              onLinkPress={props.onOpenLink}
            />
          )}
          <AppText
            accessibilityRole="header"
            className={cn("font-yunoo-bold", stack ? "text-2xl" : "text-lg")}
          >
            {markdownExcerpt(question.title)}
          </AppText>
          {question.options.map((option, index) => (
            <OptionCard
              key={option.label}
              option={option}
              multiSelect={question.multiSelect}
              disabled={disabled}
              onPress={() => question.onSelect(index)}
            />
          ))}
        </View>
      ))}
      {replying !== null && reply ? (
        <ReplyField
          reply={reply}
          autoFocus={replying === "opened"}
          disabled={disabled}
          layout={props.layout}
          onCancel={() => setReplying(null)}
        />
      ) : (
        <View className={cn("gap-2 pt-1", stack ? "flex-col" : "flex-row flex-wrap items-center")}>
          {props.primary ? (
            <DecisionButton
              label={props.primary.label}
              tone="primary"
              fullWidth={stack}
              disabled={disabled}
              onPress={props.primary.onPress}
            />
          ) : null}
          {props.secondary ? (
            <DecisionButton
              label={props.secondary.label}
              tone="outline"
              fullWidth={stack}
              disabled={disabled}
              onPress={props.secondary.onPress}
            />
          ) : null}
          {reply ? (
            <DecisionButton
              label={gt`Reply`}
              tone="outline"
              fullWidth={stack}
              disabled={disabled}
              onPress={() => setReplying("opened")}
            />
          ) : null}
          {props.stop ? (
            <DecisionButton
              label={props.stop.label}
              tone="quiet"
              fullWidth={stack}
              disabled={disabled}
              onPress={props.stop.onPress}
            />
          ) : null}
        </View>
      )}
      {props.notice === null ? null : (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="text-sm text-foreground-muted"
        >
          {props.notice}
        </AppText>
      )}
      {props.error === null ? null : (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="text-sm text-danger-foreground"
        >
          {props.error}
        </AppText>
      )}
    </View>
  );
}
