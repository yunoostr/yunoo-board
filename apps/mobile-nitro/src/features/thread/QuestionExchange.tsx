import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import type { ThreadFeedActivity } from "@yunoo/client-runtime/work-log/thread-feed";
import { getQuestionAnswerText } from "@yunoo/client-runtime/work-log/user-input";
import type {
  OrchestrationV2TurnItem,
  ScopedThreadRef,
  UserInputAttachmentAnswerPayload,
} from "@yunoo/contracts";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { useTheme } from "../../ui/theme.ts";
import { useTimelineEmbedWidth } from "./embedWidth.ts";
import { AttachmentFileCard } from "./MessageAttachments.tsx";
import { MessageMarkdown } from "./MessageMarkdown.tsx";

/** The answered question of a row, null for any other row. */
export function answeredQuestion(activity: ThreadFeedActivity | undefined) {
  const item = activity?.projectedItem.item;
  const answer = activity?.workEntry.questionAnswer;
  return activity !== undefined && item?.type === "user_input_request" && answer !== undefined
    ? { activity, item, answer }
    : null;
}

/**
 * apps/mobile's ThreadQuestionExchange: what the agent asked, then what the user chose or wrote,
 * each answer under its own question.
 */
export function QuestionExchange(props: {
  readonly threadRef: ScopedThreadRef;
  readonly item: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
  readonly answer: UserInputAttachmentAnswerPayload;
  readonly time: string;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { answer, item, threadRef } = props;
  const bubbleWidth = Math.max(0, useTimelineEmbedWidth() - 40);
  const parts = userInputQuestionParts(item.questions);
  return (
    <View layout={{ paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 12, gap: 12 }}>
      {parts.questions.map((part, index) => {
        const given = answer.answers[part.id];
        const text =
          Array.isArray(given) && given.length === 0
            ? m(msg("None selected"))
            : getQuestionAnswerText(given, item.questions[index]);
        const attached = answer.attachmentsByQuestionId[part.id] ?? [];
        const context = [index === 0 ? parts.context : null, part.context]
          .filter((value) => value !== null)
          .join("\n\n");
        return (
          <View key={part.id} layout={{ gap: 8 }}>
            {context === "" ? null : (
              <MessageMarkdown threadRef={threadRef} text={context} variant="context" />
            )}
            <MessageMarkdown threadRef={threadRef} text={part.title} variant="question" />
            {text === "" && attached.length === 0 ? null : (
              <View
                layout={{
                  alignSelf: "flex-end",
                  maxWidth: bubbleWidth,
                  gap: 8,
                  paddingLeft: 14,
                  paddingRight: 14,
                  paddingTop: 10,
                  paddingBottom: 10,
                }}
                style={{ background: theme.userBubble, cornerRadius: 20 }}
              >
                {text === "" ? null : (
                  <Text fontSize={16} lineHeight={22} color={theme.userBubbleForeground}>
                    {text}
                  </Text>
                )}
                {attached.map((attachment) => (
                  <AttachmentFileCard
                    key={attachment.id}
                    threadRef={threadRef}
                    attachment={attachment}
                    maxWidth={Math.max(0, bubbleWidth - 28)}
                  />
                ))}
              </View>
            )}
          </View>
        );
      })}
      <Text
        fontSize={12}
        fontWeight="medium"
        color={theme.secondary}
        layout={{ alignSelf: "flex-end", marginRight: 2 }}
      >
        {props.time}
      </Text>
    </View>
  );
}
