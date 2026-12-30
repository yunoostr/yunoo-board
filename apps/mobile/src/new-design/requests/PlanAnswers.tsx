import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, View } from "react-native";

import { cn } from "../../lib/cn";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useLargeText } from "../useLargeText";
import { AnswerButton, AnswerNote, FoldedAnswers } from "./AnswerButton";
import { useAnswerGuard } from "./useAnswerGuard";

/** What a proposed plan waits for: a yes, once it was read to its end, or a message about it. */
export function PlanAnswers(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId | null;
  readonly read: boolean;
  /** The person writes in the message field. */
  readonly writing: boolean;
  readonly onReadOn: () => void;
  readonly onCorrect: () => void;
  /** Sends a message in the thread. Resolves null when it did not leave. */
  readonly onAccept: (yes: string) => Promise<string | null>;
}) {
  const { read } = props;
  const gt = useGT();
  const bots = useEnvironmentBots(props.environmentId);
  const bot = bots.find(({ id }) => id === props.botId)?.name ?? null;
  const stacked = useLargeText();
  const guarded = useAnswerGuard(`${read}:${props.writing}`);
  const [state, setState] = useState<"waiting" | "sending" | "failed">("waiting");
  const accept = async () => {
    if (state === "sending") return;
    setState("sending");
    // Once it left it stays shut until the conversation shows it.
    if ((await props.onAccept(gt`The plan suits me. Go ahead.`)) === null) setState("failed");
  };
  if (props.writing) {
    return (
      <FoldedAnswers onUnfold={() => Keyboard.dismiss()}>
        {gt`Your message asks for another plan`}
      </FoldedAnswers>
    );
  }
  return (
    <View className="gap-2">
      {state === "failed" ? (
        <AnswerNote tone="failed">{gt`The answer was not sent. Try again.`}</AnswerNote>
      ) : null}
      <View className={cn("gap-2", !stacked && "flex-row items-stretch")}>
        <AnswerButton
          half={!stacked}
          title={gt({ context: "verb, asks for changes to a plan" })`Correct`}
          effect={
            bot === null ? gt`The agent redoes the plan` : gt`${{ name: bot }} redoes the plan`
          }
          disabled={state === "sending"}
          onPress={() => guarded(props.onCorrect)}
        />
        {read ? (
          <AnswerButton
            half={!stacked}
            strong
            title={gt({ context: "verb, says yes to a plan" })`Accept`}
            effect={bot === null ? gt`The agent starts` : gt`${{ name: bot }} starts`}
            disabled={state === "sending"}
            onPress={() => guarded(() => void accept())}
          />
        ) : (
          <AnswerButton
            half={!stacked}
            strong
            icon="arrow.down"
            title={gt`Read on`}
            effect={gt`Before accepting`}
            onPress={props.onReadOn}
          />
        )}
      </View>
    </View>
  );
}
