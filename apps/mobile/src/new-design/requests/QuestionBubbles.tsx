import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import type { PendingUserInputDraftAnswer } from "@yunoo/client-runtime/state/pending-user-input";
import type { ThreadUserInputQuestion } from "@yunoo/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { markdownProseDirection } from "@yunoo/shared/textDirection";
import { Fragment, type ReactNode } from "react";
import { View } from "react-native";

import { QuestionText } from "../../features/threads/QuestionParts";
import { cn } from "../../lib/cn";
import { CHAT } from "../chat/chatMetrics";
import { NdText } from "../NdText";
import { answerText } from "./questionSteps";

function Bubble(props: { readonly own?: boolean; readonly children: ReactNode }) {
  return (
    <View
      className={cn("max-w-[82%]", props.own ? "self-end bg-nd-fill" : "self-start bg-nd-bubble")}
      style={{
        borderRadius: CHAT.radius,
        paddingHorizontal: CHAT.padding.horizontal,
        paddingTop: CHAT.padding.top,
        paddingBottom: CHAT.padding.bottom,
      }}
    >
      {props.children}
    </View>
  );
}

/**
 * What a bot asks, as messages of the conversation: one question at a time, with the answers
 * already given to those before it. They leave together, after the last one.
 */
export function QuestionBubbles(props: {
  readonly questions: ReadonlyArray<ThreadUserInputQuestion>;
  readonly step: number;
  readonly drafts: Readonly<Record<string, PendingUserInputDraftAnswer>>;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
}) {
  const { questions } = props;
  const parts = userInputQuestionParts(questions);
  const direction = markdownProseDirection(questions.map(({ question }) => question).join(" "));
  const bubble = (markdown: string) => (
    <Bubble>
      <QuestionText
        markdown={markdown}
        environmentId={props.environmentId}
        threadId={props.threadId}
        workspaceRoot={props.workspaceRoot}
        setDirection={direction}
        preserveSoftBreaks
      />
    </Bubble>
  );
  return (
    <View style={{ paddingTop: CHAT.turnGap, gap: CHAT.nearGap }}>
      {parts.context === null ? null : bubble(parts.context)}
      {questions.slice(0, props.step + 1).map((question, index) => {
        const context = parts.questions[index]?.context ?? null;
        const answer = index < props.step ? answerText(question, props.drafts) : null;
        return (
          <Fragment key={question.id}>
            {context === null ? null : bubble(context)}
            {bubble(parts.questions[index]?.title ?? question.question)}
            {answer === null ? null : (
              <View style={{ paddingVertical: CHAT.turnGap - CHAT.nearGap }}>
                <Bubble own>
                  <NdText className="text-nd-fill-text">{answer}</NdText>
                </Bubble>
              </View>
            )}
          </Fragment>
        );
      })}
    </View>
  );
}
