import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import type { Bot, EnvironmentId } from "@yunoo/contracts";

import { yunooCharacterUrl } from "~/assets/yunooCharacters";
import { useAssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";
import { useCreateBot, usePrimaryBots } from "~/state/bots";
import { Button } from "../ui/button";
import { botThreads, summarizeBotThreads } from "./botStatus";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

const AVATAR_CLASS = "size-5 shrink-0 rounded-full object-cover";

function BotImageAvatar(props: { environmentId: EnvironmentId; bot: Bot; className?: string }) {
  const state = useAssetUrlState(
    props.environmentId,
    { _tag: "bot-avatar", botId: props.bot.id },
    props.bot.updatedAt,
  );
  return state._tag === "Success" ? (
    <img src={state.url} alt="" className={cn(AVATAR_CLASS, props.className)} />
  ) : (
    <span
      aria-hidden
      className={cn(AVATAR_CLASS, "bg-sidebar-muted-foreground/20", props.className)}
    />
  );
}

export function BotAvatar(props: {
  environmentId: EnvironmentId | null;
  bot: Bot;
  className?: string;
}) {
  const { picture } = props.bot;
  if (picture.kind === "image") {
    return props.environmentId === null ? (
      <span
        aria-hidden
        className={cn(AVATAR_CLASS, "bg-sidebar-muted-foreground/20", props.className)}
      />
    ) : (
      <BotImageAvatar
        environmentId={props.environmentId}
        bot={props.bot}
        {...(props.className === undefined ? {} : { className: props.className })}
      />
    );
  }
  return (
    <img src={yunooCharacterUrl(picture)} alt="" className={cn(AVATAR_CLASS, props.className)} />
  );
}

function BotRow(props: { environmentId: EnvironmentId | null; bot: Bot; onOpen: () => void }) {
  const gt = useGT();
  const { running, needsDecision } = summarizeBotThreads(botThreads(props.bot.id));
  return (
    <li className="list-none">
      <button
        type="button"
        onClick={props.onOpen}
        data-testid={`sidebar-bot-${props.bot.id}`}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <BotAvatar environmentId={props.environmentId} bot={props.bot} />
        <span className="min-w-0 truncate font-medium">{props.bot.name}</span>
        {props.bot.role === "" ? null : (
          <span className="min-w-0 truncate text-xs text-sidebar-muted-foreground">
            {props.bot.role}
          </span>
        )}
        <span className="ms-auto flex shrink-0 items-center gap-2">
          {needsDecision > 0 ? (
            <span
              role="status"
              aria-label={gt`${{ count: needsDecision }} waiting for you`}
              className="min-w-4 rounded-full bg-warning-surface px-1 text-center text-xs font-medium tabular-nums text-warning-foreground"
            >
              {needsDecision}
            </span>
          ) : null}
          <span
            role="img"
            aria-label={running > 0 ? gt`Working` : gt`Idle`}
            className={cn(
              "size-2 rounded-full",
              running > 0 ? "bg-success" : "bg-sidebar-muted-foreground/40",
            )}
          />
        </span>
      </button>
    </li>
  );
}

export function SidebarBotsSection(props: { onOpenBot: (bot: Bot) => void }) {
  const gt = useGT();
  const { environmentId, bots } = usePrimaryBots();
  const createBot = useCreateBot();
  const onCreateBot = () => void createBot?.();
  return (
    <section aria-label={gt`Bots`} data-testid="sidebar-bots" className="mt-2">
      <div className="flex h-7 items-center justify-between ps-2 text-xs font-medium text-sidebar-muted-foreground">
        <h2>{gt`Bots`}</h2>
        <SidebarHeaderIconButton label={gt`New bot`} className="size-6" onClick={onCreateBot}>
          <PlusIcon />
        </SidebarHeaderIconButton>
      </div>
      {bots.length === 0 ? (
        <div className="flex flex-col items-start gap-2 px-2 py-1.5">
          <p className="text-sm text-sidebar-muted-foreground">{gt`No bots yet`}</p>
          <Button size="xs" variant="outline" onClick={onCreateBot}>
            {gt`Create a bot`}
          </Button>
        </div>
      ) : (
        <ul className="flex max-h-[40vh] flex-col gap-px overflow-y-auto">
          {bots.map((bot) => (
            <BotRow
              key={bot.id}
              environmentId={environmentId}
              bot={bot}
              onOpen={() => props.onOpenBot(bot)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
