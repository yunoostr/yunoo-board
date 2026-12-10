import { useGT } from "gt-react";

import { usePrimaryBots } from "~/state/bots";
import { BotAvatar } from "../bots/BotAvatar";
import { ContextChipPopover } from "../contextChipParts";

/** The `bot:<id>` in a prompt; text again once the bot is gone. */
export function BotMentionChip(props: { botId: string; source: string }) {
  const gt = useGT();
  const { environmentId, bots } = usePrimaryBots();
  const bot = bots.find((candidate) => candidate.id === props.botId);
  if (!bot) return props.source;
  return (
    <ContextChipPopover
      kind="neutral"
      icon={<BotAvatar environmentId={environmentId} bot={bot} className="size-[1em] bg-muted" />}
      label={bot.name}
      accessibleLabel={gt`Bot ${{ name: bot.name }}`}
      copyMarkdown={props.source}
    >
      <div className="space-y-1 p-2 text-sm">
        <p className="font-medium">{bot.name}</p>
        {bot.role === "" ? null : <p className="text-muted-foreground">{bot.role}</p>}
      </div>
    </ContextChipPopover>
  );
}
