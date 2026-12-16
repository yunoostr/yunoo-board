import { matchAccessory } from "@yunoo/shared/botAccessory";
import { useGT } from "gt-react";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import type { Bot, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";

import { cn } from "~/lib/utils";
import {
  useBotCreation,
  useCanCreateBot,
  useEnvironmentBots,
  usePrimaryBotMail,
} from "~/state/bots";
import { useBotDraftStore } from "~/state/botDraft";
import { useVisibleThreadShells } from "~/state/entities";
import { ThreadRowLeadingStatus } from "../ThreadStatusIndicators";
import { BotAvatar } from "../bots/BotAvatar";
import { BotEnvironmentBadge } from "../bots/BotEnvironment";
import { hasSeveralEnvironments } from "../bots/botAddress.logic";
import { FreeSpot } from "../bots/BotsEmptyState";
import { Bouille } from "../bots/Bouille";
import {
  type BotThread,
  botThreads,
  botsWaitedOn,
  isWaiting,
  needsDecision as threadNeedsDecision,
  summarizeBotThreads,
} from "./botStatus";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";
import { useBotMood } from "./useBotMood";

function BotRow(props: {
  environmentId: EnvironmentId | null;
  bot: Bot;
  /** True when the bots span several environments: the row then names its own. */
  showEnvironment: boolean;
  /** The bot's threads still in progress. */
  threads: ReadonlyArray<BotThread>;
  /** All the bot's threads, settled ones too: a run that just ended still moves its face. */
  allThreads: ReadonlyArray<BotThread>;
  /** The names of the bots a thread waits on. */
  waitedOn: (thread: BotThread) => ReadonlyArray<string>;
  onOpen: () => void;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useState(false);
  const { running, needsDecision } = summarizeBotThreads(props.threads);
  const waiting = props.threads.some((thread) => isWaiting(thread, props.waitedOn(thread)));
  const mood = useBotMood(props.allThreads);
  return (
    <li className="list-none" data-mood={mood}>
      <div className="relative flex items-center">
        <button
          type="button"
          onClick={props.onOpen}
          data-testid={`sidebar-bot-${props.bot.id}`}
          className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
        >
          {props.bot.picture.kind === "yunoo" ? (
            <Bouille
              color={props.bot.picture.color}
              accessory={props.bot.picture.accessory}
              state={mood}
              size={20}
              className="shrink-0"
            />
          ) : (
            <BotAvatar
              environmentId={props.environmentId}
              bot={props.bot}
              className="size-5 bg-sidebar-muted-foreground/20"
            />
          )}
          <span
            className={cn(
              "min-w-0 truncate font-medium",
              props.showEnvironment && "max-w-[55%] shrink-0",
            )}
          >
            {props.bot.name}
          </span>
          {props.showEnvironment && props.environmentId !== null ? (
            // The environment's name stands in for the role: the row has no room for both.
            <span className="flex min-w-0 text-xs">
              <BotEnvironmentBadge environmentId={props.environmentId} />
            </span>
          ) : props.bot.role === "" ? null : (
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
              aria-label={
                needsDecision > 0
                  ? gt`Waiting for you`
                  : running > 0
                    ? gt`Working`
                    : waiting
                      ? gt`Waiting`
                      : gt`Idle`
              }
              className={cn(
                "size-2 rounded-full",
                needsDecision > 0
                  ? "bg-warning"
                  : running > 0
                    ? "bg-success"
                    : waiting
                      ? "bg-info"
                      : "bg-sidebar-muted-foreground/40",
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
          {props.threads.map((thread) => {
            const waitedOn = props.waitedOn(thread);
            return (
              <li key={thread.id} className="list-none">
                <button
                  type="button"
                  data-testid={`sidebar-bot-thread-${thread.id}`}
                  onClick={() =>
                    props.onOpenThread(scopeThreadRef(thread.environmentId, thread.id))
                  }
                  className="flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-0.5 text-left text-sm text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
                >
                  <ThreadRowLeadingStatus thread={thread} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{thread.title}</span>
                    {threadNeedsDecision(thread) ? (
                      <span
                        data-testid={`sidebar-bot-thread-decision-${thread.id}`}
                        className="flex items-center gap-1.5 truncate text-xs text-sidebar-muted-foreground"
                      >
                        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
                        {gt`Waiting for you`}
                      </span>
                    ) : isWaiting(thread, waitedOn) ? (
                      <span
                        data-testid={`sidebar-bot-thread-waiting-${thread.id}`}
                        className="flex items-center gap-1.5 truncate text-xs text-sidebar-muted-foreground"
                      >
                        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-info" />
                        {gt`Waiting on ${{ names: waitedOn.join(", ") }}`}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

export function SidebarBotsSection(props: {
  onOpenAll: () => void;
  onOpenBot: (environmentId: EnvironmentId, bot: Bot) => void;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
  onCreateBot: () => void;
}) {
  const gt = useGT();
  const draft = useBotDraftStore((state) => state.draft);
  const canCreate = useCanCreateBot();
  const creation = useBotCreation(draft?.environmentId ?? null);
  const { entries, loaded } = useEnvironmentBots();
  const threads = useVisibleThreadShells();
  const mail = usePrimaryBotMail();
  const showEnvironment = hasSeveralEnvironments(entries);
  // The mail is the primary environment's for now: the other environments' bots wait on nobody.
  const mailBots = entries
    .filter((entry) => entry.environmentId === mail.environmentId)
    .map((entry) => entry.bot);
  return (
    <section aria-label={gt`Bots`} data-testid="sidebar-bots" className="mt-2">
      <div className="flex h-7 items-center justify-between ps-2 text-xs font-medium text-sidebar-muted-foreground">
        <h2>
          <button
            type="button"
            data-testid="sidebar-bots-all"
            onClick={props.onOpenAll}
            className="cursor-pointer rounded-sm hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            {gt`Bots`}
          </button>
        </h2>
        <SidebarHeaderIconButton label={gt`New bot`} className="size-6" onClick={props.onCreateBot}>
          <PlusIcon />
        </SidebarHeaderIconButton>
      </div>
      {loaded && entries.length === 0 && draft === null ? (
        <div className="flex items-center gap-2 px-2 py-1.5">
          <FreeSpot size={24} className="shrink-0 text-sidebar-muted-foreground" />
          <div className="flex min-w-0 flex-col items-start">
            <span className="text-sm">{gt`Nobody here`}</span>
            <button
              type="button"
              disabled={!canCreate}
              onClick={props.onCreateBot}
              className="cursor-pointer text-xs text-sidebar-muted-foreground underline underline-offset-2 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {gt`Create a bot`}
            </button>
          </div>
        </div>
      ) : (
        <ul className="flex max-h-[40vh] flex-col gap-px overflow-y-auto">
          {draft === null ? null : (
            <li
              data-testid="sidebar-bot-draft"
              className="flex h-8 list-none items-center gap-2 px-2 text-sm"
            >
              <Bouille
                color={draft.color}
                accessory={draft.accessory ?? matchAccessory(draft.role) ?? "glasses"}
                state="idle"
                size={20}
              />
              <span className="min-w-0 truncate font-medium">
                {draft.name.trim() === "" ? gt`New bot` : draft.name.trim()}
              </span>
              <span className="text-xs text-sidebar-muted-foreground">{gt`draft`}</span>
              {creation.showEnvironment && creation.environmentLabel !== null ? (
                <span className="min-w-0 truncate text-xs text-sidebar-muted-foreground">
                  {creation.environmentLabel}
                </span>
              ) : null}
            </li>
          )}
          {entries.map(({ environmentId, bot }) => (
            <BotRow
              key={`${environmentId}:${bot.id}`}
              environmentId={environmentId}
              bot={bot}
              showEnvironment={showEnvironment}
              allThreads={botThreads(threads, environmentId, bot.id)}
              threads={botThreads(threads, environmentId, bot.id).filter(
                (thread) => thread.settledAt === null,
              )}
              waitedOn={(thread) => botsWaitedOn(mail.messages, mailBots, thread.id)}
              onOpen={() => props.onOpenBot(environmentId, bot)}
              onOpenThread={props.onOpenThread}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
