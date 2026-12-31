import type {
  AnsweredQuestionAsk,
  ClosedBy,
  ConversationAsk,
} from "@yunoo/client-runtime/state/conversationAsks";
import { optionTitle, userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { getQuestionAnswerText } from "@yunoo/client-runtime/work-log/user-input";
import type { EnvironmentId } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { markdownProseDirection } from "@yunoo/shared/textDirection";
import { T, useGT, Var } from "gt-react-native";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { type BotMailFeedView, MailDisclosure } from "../../features/threads/BotMailRows";
import { RowLink } from "../../features/threads/BotMailText";
import { QuestionText } from "../../features/threads/QuestionParts";
import { AnswerFile } from "../../features/threads/ThreadQuestionExchange";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdText, useNewDesignTextStyle } from "../NdText";
import { AskTextWidth } from "./AskTextWidth";
import { BotName } from "./ConversationCard";

/** Who asks, as a line of the conversation names them. */
export interface Asker {
  readonly bot: ShownBot | null;
  readonly name: string | null;
  readonly environmentId: EnvironmentId;
}

const FACE = 18;
/** Where the words of a line start, past the bot's face. */
export const lineInset = ({ bot }: Asker) => (bot === null ? 0 : FACE + 10);

const Face = ({ bot, environmentId, waits }: Asker & { readonly waits: boolean }) =>
  bot === null ? null : (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <BotFace
        environmentId={environmentId}
        bot={bot}
        mood={waits ? "waiting" : "idle"}
        size={FACE}
        smallBadge
      />
    </View>
  );

/** A question that waits while another one is open. A tap opens it in turn. */
export function FoldedAsk({
  asker,
  approval,
  title,
  onOpen,
}: {
  readonly asker: Asker;
  readonly approval: boolean;
  /** Written by the bot. */
  readonly title: string;
  readonly onOpen: () => void;
}) {
  const { name } = asker;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: false }}
      onPress={onOpen}
      className="flex-row items-center gap-2.5 border border-nd-fill px-4 active:opacity-55"
      style={{ minHeight: ND.touch, borderRadius: ND.bubbleRadius }}
    >
      <Face {...asker} waits />
      <NdText size="secondary" numberOfLines={1} className="min-w-0 flex-1 text-nd-muted">
        {name === null ? (
          <T>
            The agent is also waiting for your answer: <Var>{title}</Var>
          </T>
        ) : approval ? (
          <T>
            <Var>
              <BotName>{name}</BotName>
            </Var>{" "}
            is also asking for an approval: <Var>{title}</Var>
          </T>
        ) : (
          <T>
            <Var>
              <BotName>{name}</BotName>
            </Var>{" "}
            is also waiting for your answer: <Var>{title}</Var>
          </T>
        )}
      </NdText>
      <NdIcon name="chevron.down" size={16} tintColorClassName="accent-nd-muted" />
    </Pressable>
  );
}

/** What was answered, on one line for all its questions; empty when only files were sent. */
function useAnswerSummary(ask: AnsweredQuestionAsk): string {
  const gt = useGT();
  const texts = ask.questions
    .map((question) => {
      const given = ask.answers?.[question.id];
      return Array.isArray(given) && given.length === 0
        ? gt`None selected`
        : optionTitle(getQuestionAnswerText(given, question));
    })
    .filter((text) => text !== "");
  const files = Object.values(ask.attachments ?? {})
    .flat()
    .map(({ name }) => name);
  return (texts.length > 0 ? texts.join(" · ") : files.join(", ")).replace(/\s+/g, " ").trim();
}

/** `elsewhere`: the question was open here and another device, or a message sent twice, closed it. */
export type AnsweredBy = ClosedBy | "elsewhere";

function WhoAnswered({ by, name }: { readonly by: AnsweredBy; readonly name: string | null }) {
  const gt = useGT();
  const whom = name === null ? null : <BotName>{name}</BotName>;
  switch (by) {
    case "dismissed":
      return whom === null ? (
        gt`This question is no longer waiting for an answer.`
      ) : (
        <T>
          <Var>{whom}</Var>'s question was dismissed
        </T>
      );
    case "nobody":
      return whom === null ? (
        gt`This question is no longer waiting for an answer.`
      ) : (
        <T>
          <Var>{whom}</Var> no longer waits for your answer
        </T>
      );
    case "agent":
      return whom === null ? (
        <T>An agent answered</T>
      ) : (
        <T>
          An agent answered <Var>{whom}</Var>
        </T>
      );
    case "elsewhere":
      return whom === null ? (
        <T>Already answered</T>
      ) : (
        <T>
          Already answered <Var>{whom}</Var>
        </T>
      );
    case "person":
      return whom === null ? (
        <T>You answered</T>
      ) : (
        <T>
          You answered <Var>{whom}</Var>
        </T>
      );
  }
}

/** The same in one sentence, for a screen reader. */
function useSpokenAnswer(by: AnsweredBy, name: string | null, summary: string): string {
  const gt = useGT();
  const who = () => {
    switch (by) {
      case "dismissed":
        return name === null
          ? gt`This question is no longer waiting for an answer.`
          : gt`${{ name }}'s question was dismissed`;
      case "nobody":
        return name === null
          ? gt`This question is no longer waiting for an answer.`
          : gt`${{ name }} no longer waits for your answer`;
      case "agent":
        return name === null ? gt`An agent answered` : gt`An agent answered ${{ name }}`;
      case "elsewhere":
        return name === null ? gt`Already answered` : gt`Already answered ${{ name }}`;
      case "person":
        return name === null ? gt`You answered` : gt`You answered ${{ name }}`;
    }
  };
  return summary === "" ? who() : `${who()}: ${summary}`;
}

/** An answered question: one line that keeps the answer, and opens to what was asked. */
export function AnsweredAsk({
  asker,
  ask,
  by,
  feed,
  rowId,
  workspaceRoot,
  onOpenTask,
}: {
  readonly asker: Asker;
  readonly ask: AnsweredQuestionAsk;
  readonly by: AnsweredBy;
  readonly feed: BotMailFeedView;
  readonly rowId: string;
  readonly workspaceRoot: string | null;
  /** Leads to the task that asked, when it is not this conversation. */
  readonly onOpenTask: (() => void) | undefined;
}) {
  const gt = useGT();
  const { name } = asker;
  const summary = useAnswerSummary(ask);
  const spoken = useSpokenAnswer(by, name, summary);
  const { fontSize = 15, lineHeight = 21 } = useNewDesignTextStyle("secondary");
  const parts = userInputQuestionParts(ask.questions);
  const markdown = (text: string, variant: "title" | "context") => (
    <AskTextWidth inset={lineInset(asker)}>
      <QuestionText
        markdown={text}
        environmentId={ask.environmentId}
        threadId={ask.threadId}
        workspaceRoot={workspaceRoot}
        setDirection={markdownProseDirection(text)}
        preserveSoftBreaks
        variant={variant}
        size={{ fontSize, lineHeight }}
      />
    </AskTextWidth>
  );
  return (
    <MailDisclosure
      feed={feed}
      toggle={{ ids: [rowId], anchorKey: rowId }}
      faces={<Face {...asker} waits={false} />}
      label={
        summary === "" ? (
          <WhoAnswered by={by} name={name} />
        ) : (
          <T>
            <Var>
              <WhoAnswered by={by} name={name} />
            </Var>
            : <Var>{<BotName>{summary}</BotName>}</Var>
          </T>
        )
      }
      spoken={spoken}
      at={ask.answeredAt}
    >
      <View className="gap-3 pt-1 pb-2" style={{ paddingLeft: lineInset(asker) }}>
        <NdText size="secondary" className="text-nd-muted">
          {name === null ? (
            <T>The agent asked</T>
          ) : (
            <T>
              <Var>
                <BotName>{name}</BotName>
              </Var>{" "}
              asked
            </T>
          )}
        </NdText>
        {parts.questions.map((part, index) => {
          const question = ask.questions[index];
          const text = question
            ? optionTitle(getQuestionAnswerText(ask.answers?.[part.id], question))
            : "";
          const context = [index === 0 ? parts.context : null, part.context]
            .filter((value) => value !== null && value !== "")
            .join("\n\n");
          return (
            <View key={part.id} className="gap-1.5">
              {markdown(part.title, "title")}
              {context === "" ? null : markdown(context, "context")}
              {text === "" ? null : (
                <View className="border-l-2 border-nd-muted pl-2.5">
                  <NdText size="secondary" selectable>
                    {text}
                  </NdText>
                </View>
              )}
              {(ask.attachments?.[part.id] ?? []).map((attachment) => (
                <AnswerFile
                  key={attachment.id}
                  environmentId={ask.environmentId}
                  attachment={attachment}
                  nameClassName="text-nd-text"
                />
              ))}
            </View>
          );
        })}
        {onOpenTask === undefined || name === null ? null : (
          <RowLink label={gt`Open ${{ name }}'s task`} onPress={onOpenTask} />
        )}
      </View>
    </MailDisclosure>
  );
}

/** The words of an open question for a line of text. */
export const askTitle = (ask: Extract<ConversationAsk, { kind: "question" }>) => {
  const [first] = userInputQuestionParts(ask.question.questions).questions;
  return first === undefined ? "" : markdownExcerpt(first.title);
};
