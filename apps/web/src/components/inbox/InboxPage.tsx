import { useNavigate } from "@tanstack/react-router";
import {
  type EnvironmentInboxItem,
  type InboxItemRef,
  inboxItemRef,
  isInboxItemRef,
} from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { isElectron } from "~/env";
import { removeLocalStorageItem } from "~/hooks/useLocalStorage";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironmentBots } from "~/state/bots";
import { useEnvironments } from "~/state/environments";
import { inboxEnvironment, useEnvironmentInbox } from "~/state/inbox";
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
import {
  adjacentInboxItem,
  environmentKey,
  isInboxItemWaiting,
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
  const [selectedRef, setSelectedRef] = useState<InboxItemRef | null>(null);
  const botFor = ({ environmentId, item }: EnvironmentInboxItem) =>
    item.botId === null
      ? undefined
      : findEnvironmentBot(botEntries, environmentId, item.botId)?.bot;
  const tabItems = tab === "needs-you" ? items : done;
  const selected = selectedInboxItem(tabItems, selectedRef);

  const [lastShown, setLastShown] = useState<EnvironmentInboxItem | null>(null);
  const [sentRef, setSentRef] = useState<InboxItemRef | null>(null);
  const [answeredElsewhere, setAnsweredElsewhere] = useState<EnvironmentInboxItem | null>(null);
  if (
    tab === "needs-you" &&
    lastShown !== null &&
    (lastShown.item.kind === "question" || lastShown.item.kind === "approval") &&
    !(selected !== null && isInboxItemRef(lastShown, inboxItemRef(selected))) &&
    !isInboxItemRef(lastShown, sentRef) &&
    answeredElsewhere === null &&
    // An environment that dropped off hides its items: they are not answered.
    connectedIds.has(lastShown.environmentId) &&
    !isInboxItemWaiting({ items, hidden }, inboxItemRef(lastShown))
  ) {
    setAnsweredElsewhere(lastShown);
  }
  if (selected !== null && selected !== lastShown) setLastShown(selected);
  const shown = answeredElsewhere ?? selected;

  const open = (entry: EnvironmentInboxItem) => {
    setAnsweredElsewhere(null);
    setSelectedRef(inboxItemRef(entry));
    if (entry.item.readAt === null && entry.item.doneAt === null) {
      void markRead({
        environmentId: entry.environmentId,
        input: { ids: [entry.item.id], read: true },
      });
    }
  };

  const step = (by: 1 | -1) => {
    const next = adjacentInboxItem(tabItems, selected === null ? null : inboxItemRef(selected), by);
    if (next !== null) open(next);
  };
  useInboxShortcut("j", () => step(1));
  useInboxShortcut("k", () => step(-1));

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
              {items.length > 0 ? <span className="tabular-nums">{items.length}</span> : null}
            </Toggle>
            <Toggle value="done">
              <T>Done</T>
            </Toggle>
          </ToggleGroup>
        </div>
        <DisconnectedEnvironments labels={disconnectedLabels} />
        {shown === null ? (
          !loaded ? (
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
                showEnvironment={multipleEnvironments}
                selected={
                  answeredElsewhere === null && selected !== null ? inboxItemRef(selected) : null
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
            <InboxDetail
              key={environmentKey(shown.environmentId, shown.item.id)}
              item={shown.item}
              environmentId={shown.environmentId}
              bot={botFor(shown)}
              showEnvironment={multipleEnvironments}
              answered={answeredElsewhere !== null}
              onSent={() => {
                setSentRef(inboxItemRef(shown));
                // The answered item leaves the list: the one that takes its place opens, or the
                // last one when it was the last.
                const sent = inboxItemRef(shown);
                const rest = tabItems.filter((entry) => !isInboxItemRef(entry, sent));
                const index = tabItems.findIndex((entry) => isInboxItemRef(entry, sent));
                const next = rest[Math.min(index < 0 ? 0 : index, rest.length - 1)];
                if (next === undefined) setSelectedRef(null);
                else open(next);
                setAnsweredElsewhere(null);
              }}
              onOpenThread={() =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: { environmentId: shown.environmentId, threadId: shown.item.threadId },
                })
              }
            />
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
