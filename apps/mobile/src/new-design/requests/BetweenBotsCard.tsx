import { botTaskState } from "@yunoo/client-runtime/state/botRequests";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { part, plural, T, useGT, Var } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { useNowMinuteMs } from "../../lib/clock";
import { useThreadShell } from "../../state/entities";
import { NdText } from "../NdText";
import { BotName, CardLine, ConversationCard } from "./ConversationCard";

/**
 * A question from one bot to another, in the task of the one that has to answer. Nothing is asked of
 * the person, and it says so for as long as that is true. It is the one place that draws it: a way to
 * answer for the bot belongs on its last line.
 */
export function BetweenBotsCard(props: {
  readonly environmentId: EnvironmentId;
  /** The task of the bot that has to answer. */
  readonly threadRef: ScopedThreadRef;
  readonly from: ShownBot | null;
  readonly fromName: string;
  readonly to: ShownBot;
  /** Whether the answer is still to come; `unsure` when nothing tells. */
  readonly answer: "waiting" | "unsure" | "answered";
  readonly askedAt: string;
  readonly time: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const { answer, environmentId, from, fromName, to } = props;
  const gt = useGT();
  const now = useNowMinuteMs();
  const shell = useThreadShell(props.threadRef);
  const task =
    shell === null ? null : botTaskState({ createdAt: props.askedAt }, shell, true, now).kind;
  // The reply arrives a moment after the turn that wrote it.
  const replies =
    task === "working" ||
    task === "queued" ||
    (task === "ending" && shell?.latestRun?.status === "completed");
  return (
    <ConversationCard
      quiet
      bot={from}
      environmentId={environmentId}
      who={
        <T>
          <Var>
            <BotName>{fromName}</BotName>
          </Var>{" "}
          asks{" "}
          <Var>
            <BotName>{to.name}</BotName>
          </Var>
        </T>
      }
      spoken={gt`${{ name: fromName }} asks ${{ other: to.name }}`}
      time={props.time}
      title={<NdText weight="medium">{props.title}</NdText>}
      detail={props.children}
    >
      {/* The line stays once the answer came: a shorter card would move what is read. */}
      {answer === "answered" || (answer === "waiting" && replies) ? (
        <CardLine inset={21}>
          <View className="flex-row items-center" style={{ gap: 21 }}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <BotFace environmentId={environmentId} bot={to} mood="idle" size={18} />
            </View>
            <NdText size="secondary" className="min-w-0 flex-1 text-nd-muted">
              {answer === "answered"
                ? gt`${plural(
                    { count: 1 },
                    {
                      one: part`${{ names: to.name }} replied`,
                      other: part`${{ names: to.name }} replied`,
                    },
                  )}`
                : gt`${{ name: to.name }} will answer. There is nothing for you to do.`}
            </NdText>
          </View>
        </CardLine>
      ) : null}
    </ConversationCard>
  );
}
