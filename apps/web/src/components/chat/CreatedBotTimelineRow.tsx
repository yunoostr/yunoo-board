import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { use } from "react";

import { useBotsOf } from "../../state/bots";
import { BotFace } from "../bots/BotFace";
import { runtimeModeConfig } from "./runtimeModeConfig";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

const CARD =
  "flex min-h-14 w-full max-w-sm items-center gap-3 rounded-xl border bg-card px-3 py-2 text-start text-sm";

/** The bot this one just made, as it is now: its face, name, role and permissions. Opens its page. */
export function CreatedBotTimelineRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "created-bot" }>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { activeThreadEnvironmentId: environmentId, threadRef } = use(TimelineRowCtx);
  // The bots of a linked thread are not here to show.
  const { bots, loaded } = useBotsOf(threadRef === null ? null : environmentId);
  const bot = bots.find(({ id }) => id === row.bot.botId);
  if (bot === undefined) {
    return (
      <div className={CARD} data-created-bot="">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{row.bot.name}</p>
          {loaded ? (
            <p className="truncate text-muted-foreground text-xs">{gt`This bot was deleted`}</p>
          ) : null}
        </div>
      </div>
    );
  }
  const mode = m(runtimeModeConfig[bot.permissions].label);
  return (
    <Link
      to="/bots/$environmentId/$botId/profile"
      params={{ environmentId, botId: bot.id }}
      className={`${CARD} transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70`}
      data-created-bot=""
    >
      <BotFace environmentId={environmentId} bot={bot} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{bot.name}</span>
        <span className="block truncate text-muted-foreground text-xs">
          {bot.role === "" ? mode : `${bot.role} · ${mode}`}
        </span>
      </span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}
