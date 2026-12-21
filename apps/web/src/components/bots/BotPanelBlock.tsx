import { useNavigate } from "@tanstack/react-router";
import type { Bot, BotId, BotMemoryPath, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react";

import { useBotMemory, useBotsOf } from "~/state/bots";
import { Badge } from "../ui/badge";
import { BotMoodFace } from "./BotFace";
import { parseMemoryIndex } from "./botProfile.logic";

const LINK_CLASS = "cursor-pointer rounded-sm outline-none hover:underline focus-visible:underline";

export function BotPanelBlock(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const { bots } = useBotsOf(props.environmentId);
  const bot = bots.find((candidate) => candidate.id === props.botId);
  if (bot === undefined) return null;
  return <BotPanelContent environmentId={props.environmentId} bot={bot} />;
}

function BotPanelContent({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const botId = bot.id;
  const index = useBotMemory(environmentId, botId, "MEMORY.md" as BotMemoryPath);
  const count = index.data === null ? null : parseMemoryIndex(index.data).length;
  const model = [bot.model?.model, bot.effort].filter((value) => value != null).join(", ");
  return (
    <section
      aria-label={gt`Bot`}
      className="flex shrink-0 gap-3 border-b px-4 py-3"
      data-testid="bot-panel-block"
    >
      <BotMoodFace environmentId={environmentId} bot={bot} size={40} />
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <div className="min-w-0">
          <button
            type="button"
            className={`${LINK_CLASS} block max-w-full truncate font-medium`}
            onClick={() =>
              void navigate({
                to: "/bots/$environmentId/$botId/profile",
                params: { environmentId, botId },
              })
            }
          >
            {bot.name}
          </button>
          {bot.role === "" ? null : (
            <div className="truncate text-xs text-muted-foreground">{bot.role}</div>
          )}
        </div>
        {model === "" ? null : (
          <div className="truncate text-xs text-muted-foreground">{model}</div>
        )}
        {bot.skills.length === 0 ? null : (
          <div className="flex flex-wrap gap-1">
            {bot.skills.map((skill) => (
              <Badge key={skill} variant="outline" size="control">
                {skill}
              </Badge>
            ))}
          </div>
        )}
        {count === null ? null : (
          <button
            type="button"
            className={`${LINK_CLASS} w-fit text-xs text-muted-foreground`}
            onClick={() =>
              void navigate({
                to: "/bots/$environmentId/$botId/profile",
                params: { environmentId, botId },
                search: { tab: "memory" },
              })
            }
          >
            {gt`${plural(
              { count },
              { one: part`${{ count }} memory`, other: part`${{ count }} memories` },
            )}`}
          </button>
        )}
      </div>
    </section>
  );
}
