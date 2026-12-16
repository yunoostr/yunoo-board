import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironmentBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { inboxEnvironment, useEnvironmentInbox } from "~/state/inbox";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { InboxDetail } from "./InboxDetail";
import { InboxFilterBar } from "./InboxFilterBar";
import { InboxList } from "./InboxList";
import {
  INBOX_GROUP_BY,
  INBOX_KIND_ORDER,
  type EnvironmentInboxItem,
  type InboxItemRef,
  adjacentInboxItem,
  environmentKey,
  filterInboxItems,
  flatInboxGroups,
  groupInboxItems,
  hasInboxFilters,
  inboxItemRef,
  isInboxItemRef,
  selectedInboxItem,
} from "./inbox.logic";
import { useInboxKindLabel } from "./inboxKind";
import { useInboxShortcut } from "./useInboxShortcut";

type InboxTab = "needs-you" | "updates" | "done";

const InboxPreferences = Schema.Struct({
  bots: Schema.Array(Schema.String),
  projects: Schema.Array(Schema.String),
  types: Schema.Array(Schema.Literals(INBOX_KIND_ORDER)),
  groupBy: Schema.Literals(INBOX_GROUP_BY),
});
const DEFAULT_PREFERENCES: typeof InboxPreferences.Type = {
  bots: [],
  projects: [],
  types: [],
  groupBy: "type",
};

function InboxTabEmpty({ tab }: { readonly tab: InboxTab }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          {tab === "needs-you" ? (
            <T>You're all caught up</T>
          ) : tab === "updates" ? (
            <T>No updates yet</T>
          ) : (
            <T>No decisions yet</T>
          )}
        </EmptyTitle>
        <EmptyDescription>
          {tab === "needs-you" ? (
            <T>Nothing is waiting for your decision.</T>
          ) : tab === "updates" ? (
            <T>Finished tasks and ready previews show up here.</T>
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

export function InboxPage() {
  const gt = useGT();
  const kindLabel = useInboxKindLabel();
  const navigate = useNavigate();
  const { items, updates, done, loaded, multipleEnvironments } = useEnvironmentInbox();
  const { entries: botEntries } = useEnvironmentBots();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const connectedIds = new Set<EnvironmentId>();
  const disconnectedLabels: Array<string> = [];
  for (const environment of environments) {
    if (environment.connection.phase === "connected") connectedIds.add(environment.environmentId);
    else if (environment.entry.enabled && environment.connection.phase !== "connecting") {
      disconnectedLabels.push(environment.label);
    }
  }
  const environmentLabel = (environmentId: EnvironmentId) =>
    environments.find((environment) => environment.environmentId === environmentId)?.label ?? "";
  // Two environments may each hold an "arthur": name the environment when the page shows several.
  const named = (name: string, environmentId: EnvironmentId) =>
    multipleEnvironments ? `${name} · ${environmentLabel(environmentId)}` : name;
  const markRead = useAtomCommand(inboxEnvironment.markRead);
  const [tab, setTab] = useState<InboxTab>("needs-you");
  const [selectedRef, setSelectedRef] = useState<InboxItemRef | null>(null);
  const [preferences, setPreferences] = useLocalStorage(
    "yunoo:inbox-preferences",
    DEFAULT_PREFERENCES,
    InboxPreferences,
  );
  const [search, setSearch] = useState("");
  const unreadUpdates = updates.filter((update) => update.item.readAt === null);
  const botFor = ({ environmentId, item }: EnvironmentInboxItem) =>
    item.botId === null
      ? undefined
      : findEnvironmentBot(botEntries, environmentId, item.botId)?.bot;
  const projectFor = ({ environmentId, item }: EnvironmentInboxItem) =>
    projects.find(
      (project) => project.environmentId === environmentId && project.id === item.projectId,
    );
  const projectTitleFor = (entry: EnvironmentInboxItem) => projectFor(entry)?.title ?? null;
  const botOptions = botEntries
    .filter((entry) => connectedIds.has(entry.environmentId))
    .map(({ environmentId, bot }) => ({
      value: environmentKey(environmentId, bot.id),
      label: named(bot.name, environmentId),
    }));
  const projectOptions = projects
    .filter((project) => connectedIds.has(project.environmentId))
    .map((project) => ({
      value: environmentKey(project.environmentId, project.id),
      label: named(project.title, project.environmentId),
    }));
  const filters = {
    bots: preferences.bots.filter((key) => botOptions.some((option) => option.value === key)),
    projects: preferences.projects.filter((key) =>
      projectOptions.some((option) => option.value === key),
    ),
    types: preferences.types,
    search,
  };
  const tabItems = tab === "needs-you" ? items : tab === "updates" ? updates : done;
  const visibleItems = filterInboxItems(tabItems, filters, (entry) =>
    [entry.item.title, entry.item.summary, projectTitleFor(entry), botFor(entry)?.name].join("\n"),
  );
  const groups =
    tab === "needs-you"
      ? groupInboxItems(visibleItems, preferences.groupBy, (entry) =>
          preferences.groupBy === "type"
            ? kindLabel(entry.item.kind)
            : preferences.groupBy === "bot"
              ? named(botFor(entry)?.name ?? gt`No bot`, entry.environmentId)
              : named(projectTitleFor(entry) ?? gt`No project`, entry.environmentId),
        )
      : flatInboxGroups(visibleItems);
  const visibleUnreadUpdates =
    tab === "updates" ? visibleItems.filter((entry) => entry.item.readAt === null) : [];
  const hiddenCount = tabItems.length - visibleItems.length;
  const selected = selectedInboxItem(groups, selectedRef);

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
    !items.some((entry) => isInboxItemRef(entry, inboxItemRef(lastShown)))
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

  // Each environment marks its own items.
  const markAllRead = () => {
    for (const environmentId of new Set(visibleUnreadUpdates.map((entry) => entry.environmentId))) {
      void markRead({
        environmentId,
        input: {
          ids: visibleUnreadUpdates
            .filter((entry) => entry.environmentId === environmentId)
            .map((entry) => entry.item.id),
          read: true,
        },
      });
    }
  };

  const step = (by: 1 | -1) => {
    const next = adjacentInboxItem(groups, selected === null ? null : inboxItemRef(selected), by);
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
  const clearFilters = () => {
    setPreferences({ ...preferences, bots: [], projects: [], types: [] });
    setSearch("");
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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
          <ToggleGroup
            aria-label={gt`Inbox tabs`}
            value={[tab]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "needs-you" || value === "updates" || value === "done") {
                changeTab(value);
              }
            }}
          >
            <Toggle value="needs-you">
              <T>Needs you</T>
              {items.length > 0 ? <span className="tabular-nums">{items.length}</span> : null}
            </Toggle>
            <Toggle value="updates">
              <T>Updates</T>
              {unreadUpdates.length > 0 ? (
                <span className="tabular-nums">{unreadUpdates.length}</span>
              ) : null}
            </Toggle>
            <Toggle value="done">
              <T>Done</T>
            </Toggle>
          </ToggleGroup>
          <div className="min-w-0 flex-1">
            <InboxFilterBar
              search={search}
              onSearch={setSearch}
              bots={{
                selected: filters.bots,
                options: botOptions,
              }}
              onBots={(next) => setPreferences({ ...preferences, bots: next })}
              projects={{
                selected: filters.projects,
                options: projectOptions,
              }}
              onProjects={(next) => setPreferences({ ...preferences, projects: next })}
              types={{
                selected: filters.types,
                options: INBOX_KIND_ORDER.map((kind) => ({ value: kind, label: kindLabel(kind) })),
              }}
              onTypes={(next) => setPreferences({ ...preferences, types: next })}
              groupBy={tab === "needs-you" ? preferences.groupBy : null}
              onGroupBy={(groupBy) => setPreferences({ ...preferences, groupBy })}
              filtered={hasInboxFilters(filters)}
              onClear={clearFilters}
            />
          </div>
          {tab === "updates" ? (
            <Button
              variant="outline"
              size="sm"
              disabled={visibleUnreadUpdates.length === 0}
              onClick={markAllRead}
            >
              <T>Mark all read</T>
            </Button>
          ) : null}
        </div>
        <DisconnectedEnvironments labels={disconnectedLabels} />
        {shown === null ? (
          !loaded ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner size="lg" tone="muted" />
            </div>
          ) : tabItems.length > 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>
                  <T>Nothing matches these filters</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>Change the search or the filters to see more.</T>
                </EmptyDescription>
              </EmptyHeader>
              <Button variant="outline" size="sm" onClick={clearFilters}>
                <T>Clear filters</T>
              </Button>
            </Empty>
          ) : (
            <InboxTabEmpty tab={tab} />
          )
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="flex w-80 shrink-0 flex-col overflow-y-auto border-r md:w-96">
              <InboxList
                groups={groups}
                headings={tab === "needs-you"}
                showEnvironment={multipleEnvironments}
                selected={
                  answeredElsewhere === null && selected !== null ? inboxItemRef(selected) : null
                }
                botFor={botFor}
                projectTitleFor={projectTitleFor}
                onOpen={open}
              />
              {hiddenCount > 0 ? (
                <div className="mt-auto flex items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
                  <span>{gt`${{ count: hiddenCount }} hidden by filters`}</span>
                  <Button variant="ghost" size="xs" onClick={clearFilters}>
                    <T>Clear filters</T>
                  </Button>
                </div>
              ) : null}
            </div>
            <InboxDetail
              key={environmentKey(shown.environmentId, shown.item.id)}
              item={shown.item}
              environmentId={shown.environmentId}
              bot={botFor(shown)}
              projectTitle={projectTitleFor(shown)}
              showEnvironment={multipleEnvironments}
              answered={answeredElsewhere !== null}
              onSent={() => {
                setSentRef(inboxItemRef(shown));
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
