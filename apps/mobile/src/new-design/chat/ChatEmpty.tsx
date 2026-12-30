import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";

import { useBotLookup } from "../../state/bot-directory";
import { NdEmptyState } from "../NdEmptyState";

/** A conversation where nothing was said yet: whom to write to, in one sentence. */
export function ChatEmpty(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId | null;
}) {
  const gt = useGT();
  const { environmentId, botId } = props;
  return botId === null ? (
    <NdEmptyState>{gt`Write your first message.`}</NdEmptyState>
  ) : (
    <BotChatEmpty environmentId={environmentId} botId={botId} />
  );
}

function BotChatEmpty(props: { readonly environmentId: EnvironmentId; readonly botId: BotId }) {
  const gt = useGT();
  const lookup = useBotLookup(props.environmentId, props.botId);
  // Its name is on its way: a sentence without it would change under the eyes.
  if (lookup.status === "loading") return null;
  return (
    <NdEmptyState>
      {lookup.status === "found"
        ? gt`Write to ${{ name: lookup.entry.bot.name }} to get started.`
        : gt`Write your first message.`}
    </NdEmptyState>
  );
}
