import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import type { ThreadFeedActivity } from "@yunoo/client-runtime/work-log/thread-feed";
import { getQuestionAnswerText } from "@yunoo/client-runtime/work-log/user-input";
import type {
  EnvironmentId,
  OrchestrationV2TurnItem,
  UserInputAttachmentAnswerPayload,
  UserInputAttachments,
} from "@yunoo/contracts";
import { markdownProseDirection } from "@yunoo/shared/textDirection";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { type ColorValue, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { assetImageSource } from "../../lib/assetImageSource";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useAssetUrl } from "../../state/assets";

export function AnswerFile(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: UserInputAttachments[string][number];
  /** The color of its name: a bubble's words by default. */
  readonly nameClassName?: string;
}) {
  const resource = { _tag: "attachment", attachmentId: props.attachment.id } as const;
  const url = useAssetUrl(props.environmentId, resource);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.attachment.name}
      disabled={!url}
      onPress={() => {
        if (url) void tryOpenExternalUrl(url);
      }}
      className="gap-1"
    >
      {props.attachment.type === "image" ? (
        // The space is held before the image has its address, so nothing moves when it shows.
        <View style={{ width: 160, height: 96 }}>
          {url ? (
            <Image
              source={assetImageSource(props.environmentId, resource, url)}
              cachePolicy="memory-disk"
              style={{ width: 160, height: 96 }}
              contentFit="contain"
            />
          ) : null}
        </View>
      ) : null}
      <Text
        className={cn("text-sm underline", props.nameClassName ?? "text-user-bubble-foreground")}
      >
        {props.attachment.name}
      </Text>
    </Pressable>
  );
}

export interface ThreadQuestionExchangeProps {
  readonly environmentId: EnvironmentId;
  readonly item: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
  readonly answer: UserInputAttachmentAnswerPayload;
  readonly time: string;
  readonly bubbleColor: ColorValue;
  readonly bubbleMaxWidth: number | `${number}%`;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly onLinkPress: (href: string) => void;
}

/** The answered question of a row, null for any other row. */
export function answeredQuestion(activity: ThreadFeedActivity | undefined) {
  const item = activity?.projectedItem.item;
  const answer = activity?.workEntry.questionAnswer;
  return activity !== undefined && item?.type === "user_input_request" && answer !== undefined
    ? { activity, item, answer }
    : null;
}

/**
 * An answered question, read like any exchange, as on web: what the agent asked, then what the user
 * chose or wrote. Each answer sits under its own question.
 */
export function ThreadQuestionExchange(props: ThreadQuestionExchangeProps) {
  const gt = useGT();
  const { answer, item } = props;
  const { reply, ...textStyle } = props.textStyle;
  const contextColor = reply?.quietColor ?? textStyle.mutedColor;
  const parts = userInputQuestionParts(item.questions);
  const questionText = (markdown: string, style: NativeMarkdownTextStyle) => (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={style}
      writingDirection={markdownProseDirection(markdown)}
      onLinkPress={props.onLinkPress}
      preserveSoftBreaks
    />
  );
  return (
    <View className="mb-3 gap-3 px-1 pt-1">
      {parts.questions.map((part, index) => {
        const given = answer.answers[part.id];
        const text =
          Array.isArray(given) && given.length === 0
            ? gt`None selected`
            : getQuestionAnswerText(given, item.questions[index]);
        const attached = answer.attachmentsByQuestionId[part.id] ?? [];
        const context = [index === 0 ? parts.context : null, part.context]
          .filter((value) => value !== null)
          .join("\n\n");
        return (
          <View key={part.id} className="gap-2">
            {context === ""
              ? null
              : questionText(context, {
                  ...textStyle,
                  color: contextColor,
                  strongColor: contextColor,
                })}
            {questionText(part.title, {
              ...textStyle,
              color: textStyle.strongColor,
              fontFamily: textStyle.boldFontFamily,
            })}
            {text === "" && attached.length === 0 ? null : (
              <View
                className="min-w-0 gap-2 self-end rounded-[20px] px-3.5 py-2.5"
                style={{ backgroundColor: props.bubbleColor, maxWidth: props.bubbleMaxWidth }}
              >
                {text === "" ? null : (
                  <Text selectable className="text-base text-user-bubble-foreground">
                    {text}
                  </Text>
                )}
                {attached.map((attachment) => (
                  <AnswerFile
                    key={attachment.id}
                    environmentId={props.environmentId}
                    attachment={attachment}
                  />
                ))}
              </View>
            )}
          </View>
        );
      })}
      <Text className="self-end pr-1 text-xs tabular-nums text-foreground-secondary">
        {props.time}
      </Text>
    </View>
  );
}
