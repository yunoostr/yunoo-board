import type { StaticScreenProps } from "@react-navigation/native";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";

import { botEnvironment } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { type BotReadingParams, BotReadingPage, BotReadingText } from "./BotReading";

/** What the bot is told about its work, as the desktop has it; read-only. */
export function BotInstructionsPage({ route }: StaticScreenProps<BotReadingParams>) {
  const gt = useGT();
  const details = useEnvironmentQuery(
    botEnvironment.details({
      environmentId: EnvironmentId.make(route.params.environmentId),
      input: { id: BotId.make(route.params.botId) },
    }),
  );
  return (
    <BotReadingPage
      params={route.params}
      title={gt({ context: "what a bot is told about its work, on its page" })`Instructions`}
      text={details.data?.instructions ?? null}
      error={details.error}
      empty={gt`This bot has no instructions yet.`}
    >
      {(text) => <BotReadingText params={route.params}>{text}</BotReadingText>}
    </BotReadingPage>
  );
}
