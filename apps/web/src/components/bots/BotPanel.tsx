import { botPanelContent } from "@yunoo/client-runtime/state/botStatus";
import { useNavigate } from "@tanstack/react-router";
import type { BotId, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { Bot as BotGlyph } from "lucide-react";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useBotsOf } from "~/state/bots";
import { useVisibleThreadShells } from "~/state/entities";
import { useEnvironmentInbox } from "~/state/inbox";
import { useEnvironmentYunooIssues } from "~/state/yunooIssues";
import { ThreadDetailsIssueRows } from "../chat/ThreadDetailsIssueRows";
import { InboxList } from "../inbox/InboxList";
import { Empty, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { YunooIssueRow } from "../yunooIssues/YunooIssueRow";
import { StillBotAvatar } from "./BotAvatar";
import { BotPanelBlock } from "./BotPanelBlock";
import { TasksTab } from "./BotProfilePage";

/** The bot's small face on its panel tab; a plain bot glyph while the bot list loads. */
export function BotTabIcon(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const bot = useBotsOf(props.environmentId).bots.find((entry) => entry.id === props.botId);
  return bot === undefined ? (
    <BotGlyph className="size-3 shrink-0" />
  ) : (
    <StillBotAvatar environmentId={props.environmentId} bot={bot} size={12} />
  );
}

type BotPanelTab = "threads" | "for-you" | "issues";

function Count(props: { readonly count: number }) {
  return props.count > 0 ? <span className="tabular-nums">{props.count}</span> : null;
}

/**
 * The right panel's tab for the bot of the thread: its threads, what waits for you from it, and
 * its issues. Everything is filtered here from what the app already loaded.
 */
export function BotPanel(props: { readonly threadRef: ScopedThreadRef; readonly botId: BotId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId } = props.threadRef;
  const { bots } = useBotsOf(environmentId);
  const bot = bots.find((candidate) => candidate.id === props.botId);
  const shells = useVisibleThreadShells();
  const { items } = useEnvironmentInbox();
  const { issues } = useEnvironmentYunooIssues();
  const [tab, setTab] = useState<BotPanelTab>("threads");
  if (bot === undefined) return null;
  const content = botPanelContent({
    shells,
    inbox: items,
    issues,
    environmentId,
    botId: bot.id,
    home:
      shells.find(
        (thread) => thread.environmentId === environmentId && thread.id === bot.mainThreadId,
      ) ?? null,
  });
  const issueCount = content.issues.length + content.linkedIssues.length;
  const empty = (title: string) => (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
      </EmptyHeader>
    </Empty>
  );
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="bot-panel">
      <BotPanelBlock environmentId={environmentId} botId={bot.id} />
      <div className="px-4 py-2">
        <ToggleGroup
          aria-label={gt`${{ name: bot.name }} sections`}
          value={[tab]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "threads" || value === "for-you" || value === "issues") setTab(value);
          }}
        >
          <Toggle value="threads">
            <T>Threads</T>
            <Count count={content.threads.length} />
          </Toggle>
          <Toggle value="for-you">
            <T>For you</T>
            <Count count={content.inbox.length} />
          </Toggle>
          <Toggle value="issues">
            <T>Issues</T>
            <Count count={issueCount} />
          </Toggle>
        </ToggleGroup>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "threads" ? (
          <div className="px-4 pb-4">
            <TasksTab threads={content.threads} />
          </div>
        ) : tab === "for-you" ? (
          content.inbox.length === 0 ? (
            empty(gt`Nothing from ${{ name: bot.name }} waits for you.`)
          ) : (
            <InboxList
              entries={content.inbox.map((entry) => ({ ...entry, source: "thread" as const }))}
              selected={null}
              done={false}
              showEnvironment={false}
              botFor={() => bot}
              botName={() => bot.name}
              othersCount={0}
              onOpen={(entry) => {
                if (entry.source !== "thread") return;
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: { environmentId, threadId: entry.item.threadId },
                });
              }}
            />
          )
        ) : issueCount === 0 ? (
          empty(gt`No issues for ${{ name: bot.name }}.`)
        ) : (
          <div className="flex flex-col gap-px p-2">
            <ul className="flex flex-col gap-px">
              {content.issues.map((issue) => (
                <YunooIssueRow
                  key={issue.id}
                  issue={issue}
                  bots={bots}
                  showEnvironment={false}
                  selected={false}
                  compact
                  showSource
                />
              ))}
            </ul>
            <ThreadDetailsIssueRows
              links={content.linkedIssues}
              threadRef={props.threadRef}
              compact={false}
              mountScope="linked-items"
            />
          </div>
        )}
      </div>
    </div>
  );
}
