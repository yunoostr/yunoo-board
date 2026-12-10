import { useGT } from "gt-react";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import type { Bot, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";

import { cn } from "~/lib/utils";
import { useCreateBot, usePrimaryBots } from "~/state/bots";
import { useVisibleThreadShells } from "~/state/entities";
import { ThreadRowLeadingStatus } from "../ThreadStatusIndicators";
import { BotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import { type BotThread, botThreads, summarizeBotThreads } from "./botStatus";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

function BotRow(props: {
  environmentId: EnvironmentId | null;
  bot: Bot;
  /** The bot's threads still in progress. */
  threads: ReadonlyArray<BotThread>;
  onOpen: () => void;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useState(false);
  const { running, needsDecision } = summarizeBotThreads(props.threads);
  return (
    <li className="list-none">
      <div className="relative flex items-center">
        <button
          type="button"
          onClick={props.onOpen}
          data-testid={`sidebar-bot-${props.bot.id}`}
          className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
        >
          <BotAvatar
            environmentId={props.environmentId}
            bot={props.bot}
            className="size-5 bg-sidebar-muted-foreground/20"
          />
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
            {props.threads.length === 0 ? null : <span aria-hidden className="size-4" />}
          </span>
        </button>
        {props.threads.length === 0 ? null : (
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-label={
              collapsed
                ? gt`Show ${{ name: props.bot.name }}'s tasks`
                : gt`Hide ${{ name: props.bot.name }}'s tasks`
            }
            onClick={() => setCollapsed((value) => !value)}
            className="absolute end-2 flex size-4 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3 transition-transform", collapsed && "-rotate-90")}
            />
          </button>
        )}
      </div>
      {collapsed || props.threads.length === 0 ? null : (
        <ul className="flex flex-col gap-px ps-5">
          {props.threads.map((thread) => (
            <li key={thread.id} className="list-none">
              <button
                type="button"
                data-testid={`sidebar-bot-thread-${thread.id}`}
                onClick={() => props.onOpenThread(scopeThreadRef(thread.environmentId, thread.id))}
                className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
              >
                <ThreadRowLeadingStatus thread={thread} />
                <span className="min-w-0 truncate">{thread.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function SidebarBotsSection(props: {
  onOpenBot: (bot: Bot) => void;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { environmentId, bots } = usePrimaryBots();
  const threads = useVisibleThreadShells();
  const createBot = useCreateBot();
  const onCreateBot = () => void createBot?.();
  return (
    <section aria-label={gt`Bots`} data-testid="sidebar-bots" className="mt-2">
      <div className="flex h-7 items-center justify-between ps-2 text-xs font-medium text-sidebar-muted-foreground">
        <h2>{gt`Bots`}</h2>
        <SidebarHeaderIconButton
          label={gt`New bot`}
          className="size-6"
          disabled={createBot === null}
          onClick={onCreateBot}
        >
          <PlusIcon />
        </SidebarHeaderIconButton>
      </div>
      {bots.length === 0 ? (
        <div className="flex flex-col items-start gap-2 px-2 py-1.5">
          <p className="text-sm text-sidebar-muted-foreground">{gt`No bots yet`}</p>
          <Button size="xs" variant="outline" disabled={createBot === null} onClick={onCreateBot}>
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
              threads={botThreads(threads, environmentId, bot.id).filter(
                (thread) => thread.settledAt === null,
              )}
              onOpen={() => props.onOpenBot(bot)}
              onOpenThread={props.onOpenThread}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
