import { useNavigate } from "@tanstack/react-router";
import { type EnvironmentInboxItem, inboxItemRef } from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { isElectron } from "~/env";
import { removeLocalStorageItem } from "~/hooks/useLocalStorage";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironmentBots } from "~/state/bots";
import { useEnvironments } from "~/state/environments";
import {
  inboxEnvironment,
  useAutomationInbox,
  useEnvironmentInbox,
  useInboxBadgeCount,
} from "~/state/inbox";
import { useAtomCommand } from "~/state/use-atom-command";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { InboxDetail } from "./InboxDetail";
import { InboxList } from "./InboxList";
import { AutomationInboxDetail } from "./AutomationInbox";
import {
  adjacentInboxItem,
  environmentKey,
  type InboxPageEntry,
  inboxPage,
  isInboxItemWaiting,
  isPageEntry,
  type PageRef,
  pageEntryRef,
  selectedInboxItem,
} from "./inbox.logic";
import { useInboxShortcut } from "./useInboxShortcut";

type InboxTab = "needs-you" | "done";

function InboxTabEmpty({ tab }: { readonly tab: InboxTab }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          {tab === "needs-you" ? <T>You're all caught up</T> : <T>No decisions yet</T>}
        </EmptyTitle>
        <EmptyDescription>
          {tab === "needs-you" ? (
            <T>Nothing is waiting for your decision.</T>
          ) : (
            <T>Decisions you take appear here with what you decided.</T>
          )}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** One line per environment that is turned on but not connected: its items are not listed. */
function DisconnectedEnvironments(props: { readonly labels: ReadonlyArray<string> }) {
  const gt = useGT();
  return props.labels.length === 0 ? null : (
    <div role="status" className="flex flex-col gap-1 border-b bg-muted/40 px-4 py-2 text-sm">
      {props.labels.map((label) => (
        <p
          key={label}
        >{gt`${{ label }} is disconnected. Its items are hidden until it reconnects.`}</p>
      ))}
    </div>
  );
}

/** The filters and grouping of the old list: nothing reads this key any more. */
const RETIRED_PREFERENCES_KEY = "yunoo:inbox-preferences";

export function InboxPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const { items, done, loaded, multipleEnvironments, othersCount, hidden } = useEnvironmentInbox();
  const automations = useAutomationInbox();
  const { entries: botEntries } = useEnvironmentBots();
  const { environments } = useEnvironments();
  const connectedIds = new Set<EnvironmentId>();
  const disconnectedLabels: Array<string> = [];
  for (const environment of environments) {
    if (environment.connection.phase === "connected") connectedIds.add(environment.environmentId);
    else if (environment.entry.enabled && environment.connection.phase !== "connecting") {
      disconnectedLabels.push(environment.label);
    }
  }
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- one-time cleanup of a retired key on mount
  useEffect(() => {
    removeLocalStorageItem(RETIRED_PREFERENCES_KEY);
  }, []);
  const markRead = useAtomCommand(inboxEnvironment.markRead);
  const [tab, setTab] = useState<InboxTab>("needs-you");
  const [selectedRef, setSelectedRef] = useState<PageRef | null>(null);
  const botFor = ({ environmentId, item }: EnvironmentInboxItem) =>
    item.botId === null
      ? undefined
      : findEnvironmentBot(botEntries, environmentId, item.botId)?.bot;
  const tabItems =
    tab === "needs-you"
      ? inboxPage(items, automations.waiting, "createdAt")
      : inboxPage(done, automations.done, "doneAt");
  const selected = selectedInboxItem(tabItems, selectedRef);
  const showEnvironment =
    multipleEnvironments || new Set(tabItems.map((entry) => entry.environmentId)).size > 1;

  const [lastShown, setLastShown] = useState<InboxPageEntry | null>(null);
  const [sentRef, setSentRef] = useState<PageRef | null>(null);
  const [answeredElsewhere, setAnsweredElsewhere] = useState<InboxPageEntry | null>(null);
  // What the owner reads stays on screen when it leaves the list, answered elsewhere, expired or
  // cancelled, without its buttons: nothing else takes its place but a choice of theirs.
  if (
    tab === "needs-you" &&
    lastShown !== null &&
    !(selected !== null && isPageEntry(lastShown, pageEntryRef(selected))) &&
    !isPageEntry(lastShown, sentRef) &&
    answeredElsewhere === null &&
    // An environment that dropped off hides its items: they are not answered.
    connectedIds.has(lastShown.environmentId) &&
    (lastShown.source === "thread"
      ? !isInboxItemWaiting({ items, hidden }, inboxItemRef(lastShown))
      : !automations.waiting.some((entry) => isPageEntry(entry, pageEntryRef(lastShown))))
  ) {
    setAnsweredElsewhere(lastShown);
  }
  // Entries are made afresh each render: the item, not the entry, says what is shown.
  if (
    selected !== null &&
    (lastShown === null ||
      selected.item !== lastShown.item ||
      selected.environmentId !== lastShown.environmentId)
  ) {
    setLastShown(selected);
  }
  // An automation's request that left the list is shown as it is now, with what happened to it.
  const shown =
    answeredElsewhere?.source === "automation"
      ? {
          ...answeredElsewhere,
          ...automations.done.find((entry) => isPageEntry(entry, pageEntryRef(answeredElsewhere))),
        }
      : (answeredElsewhere ?? selected);

  const open = (entry: InboxPageEntry) => {
    setAnsweredElsewhere(null);
    setSelectedRef(pageEntryRef(entry));
    if (entry.source === "thread" && entry.item.readAt === null && entry.item.doneAt === null) {
      void markRead({
        environmentId: entry.environmentId,
        input: { ids: [entry.item.id], read: true },
      });
    }
  };

  const step = (by: 1 | -1) => {
    const next = adjacentInboxItem(tabItems, selected === null ? null : pageEntryRef(selected), by);
    if (next !== null) open(next);
  };
  useInboxShortcut("j", () => step(1));
  useInboxShortcut("k", () => step(-1));

  const pending = useInboxBadgeCount();
  const sentAndNext = (entry: InboxPageEntry) => {
    setSentRef(pageEntryRef(entry));
    // The answered item leaves the list: the one that takes its place opens, or the last one when
    // it was the last.
    const sent = pageEntryRef(entry);
    const rest = tabItems.filter((other) => !isPageEntry(other, sent));
    const index = tabItems.findIndex((other) => isPageEntry(other, sent));
    const next = rest[Math.min(index < 0 ? 0 : index, rest.length - 1)];
    if (next === undefined) setSelectedRef(null);
    else open(next);
    setAnsweredElsewhere(null);
  };

  const changeTab = (next: InboxTab) => {
    setTab(next);
    setSelectedRef(null);
    setLastShown(null);
    setAnsweredElsewhere(null);
  };
  return (
    <SidebarInset
      {...workspaceAreaProps("inbox", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Inbox breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <T>Inbox</T>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div className="border-b px-4 py-2">
          <ToggleGroup
            aria-label={gt`Inbox tabs`}
            value={[tab]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "needs-you" || value === "done") changeTab(value);
            }}
          >
            <Toggle value="needs-you">
              <T>For you</T>
              {pending > 0 ? <span className="tabular-nums">{pending}</span> : null}
            </Toggle>
            <Toggle value="done">
              <T>Done</T>
            </Toggle>
          </ToggleGroup>
        </div>
        <DisconnectedEnvironments labels={disconnectedLabels} />
        {shown === null ? (
          !loaded || !automations.loaded ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner size="lg" tone="muted" />
            </div>
          ) : (
            <InboxTabEmpty tab={tab} />
          )
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="flex w-80 shrink-0 flex-col overflow-y-auto border-r md:w-96">
              <InboxList
                entries={tabItems}
                done={tab === "done"}
                showEnvironment={showEnvironment}
                selected={
                  answeredElsewhere === null && selected !== null ? pageEntryRef(selected) : null
                }
                botFor={botFor}
                botName={(environmentId, botId) =>
                  botId === null
                    ? null
                    : (findEnvironmentBot(botEntries, environmentId, botId)?.bot.name ?? null)
                }
                othersCount={othersCount}
                onOpen={open}
              />
            </div>
            {shown.source === "automation" ? (
              <AutomationInboxDetail
                key={environmentKey(shown.environmentId, shown.item.id)}
                entry={shown}
                closed={answeredElsewhere !== null}
                showEnvironment={showEnvironment}
                onSent={() => sentAndNext(shown)}
              />
            ) : (
              <InboxDetail
                key={environmentKey(shown.environmentId, shown.item.id)}
                item={shown.item}
                environmentId={shown.environmentId}
                bot={botFor(shown)}
                showEnvironment={showEnvironment}
                answered={answeredElsewhere !== null}
                onSent={() => sentAndNext(shown)}
                onOpenThread={() =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: { environmentId: shown.environmentId, threadId: shown.item.threadId },
                  })
                }
              />
            )}
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
