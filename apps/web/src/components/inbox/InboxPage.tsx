import { useNavigate } from "@tanstack/react-router";
import type { InboxItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePrimaryBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import { inboxEnvironment, usePrimaryInbox } from "~/state/inbox";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { InboxDetail } from "./InboxDetail";
import { InboxFilterBar } from "./InboxFilterBar";
import { InboxList } from "./InboxList";
import {
  INBOX_GROUP_BY,
  INBOX_KIND_ORDER,
  adjacentInboxItem,
  filterInboxItems,
  flatInboxGroups,
  groupInboxItems,
  hasInboxFilters,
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

export function InboxPage() {
  const gt = useGT();
  const kindLabel = useInboxKindLabel();
  const navigate = useNavigate();
  const { environmentId, items, updates, done, loaded } = usePrimaryInbox();
  const { bots } = usePrimaryBots();
  const projects = useProjects();
  const markRead = useAtomCommand(inboxEnvironment.markRead);
  const [tab, setTab] = useState<InboxTab>("needs-you");
  const [selectedId, setSelectedId] = useState<InboxItem["id"] | null>(null);
  const [preferences, setPreferences] = useLocalStorage(
    "yunoo:inbox-preferences",
    DEFAULT_PREFERENCES,
    InboxPreferences,
  );
  const [search, setSearch] = useState("");
  const unreadUpdates = updates.filter((update) => update.readAt === null);
  const botFor = (item: InboxItem) => bots.find((bot) => bot.id === item.botId);
  const projectTitleFor = (item: InboxItem) =>
    projects.find(
      (project) => project.environmentId === environmentId && project.id === item.projectId,
    )?.title ?? null;
  const environmentProjects = projects.filter((project) => project.environmentId === environmentId);
  const filters = {
    bots: preferences.bots.filter((id) => bots.some((bot) => bot.id === id)),
    projects: preferences.projects.filter((id) =>
      environmentProjects.some((project) => project.id === id),
    ),
    types: preferences.types,
    search,
  };
  const tabItems = tab === "needs-you" ? items : tab === "updates" ? updates : done;
  const visibleItems = filterInboxItems(tabItems, filters, (item) =>
    [item.title, item.summary, projectTitleFor(item), botFor(item)?.name].join("\n"),
  );
  const groups =
    tab === "needs-you"
      ? groupInboxItems(visibleItems, preferences.groupBy, (item) =>
          preferences.groupBy === "type"
            ? kindLabel(item.kind)
            : preferences.groupBy === "bot"
              ? (botFor(item)?.name ?? gt`No bot`)
              : (projectTitleFor(item) ?? gt`No project`),
        )
      : flatInboxGroups(visibleItems);
  const visibleUnreadUpdates =
    tab === "updates" ? visibleItems.filter((item) => item.readAt === null) : [];
  const hiddenCount = tabItems.length - visibleItems.length;
  const selected = selectedInboxItem(groups, selectedId);

  const [lastShown, setLastShown] = useState<InboxItem | null>(null);
  const [sentId, setSentId] = useState<InboxItem["id"] | null>(null);
  const [answeredElsewhere, setAnsweredElsewhere] = useState<InboxItem | null>(null);
  if (
    tab === "needs-you" &&
    lastShown !== null &&
    (lastShown.kind === "question" || lastShown.kind === "approval") &&
    lastShown.id !== selected?.id &&
    lastShown.id !== sentId &&
    answeredElsewhere === null &&
    !items.some((item) => item.id === lastShown.id)
  ) {
    setAnsweredElsewhere(lastShown);
  }
  if (selected !== null && selected !== lastShown) setLastShown(selected);
  const shown = answeredElsewhere ?? selected;

  const open = (item: InboxItem) => {
    setAnsweredElsewhere(null);
    setSelectedId(item.id);
    if (item.readAt === null && item.doneAt === null && environmentId !== null) {
      void markRead({ environmentId, input: { ids: [item.id], read: true } });
    }
  };

  const markAllRead = () => {
    if (environmentId === null) return;
    void markRead({
      environmentId,
      input: { ids: visibleUnreadUpdates.map((update) => update.id), read: true },
    });
  };

  const step = (by: 1 | -1) => {
    const next = adjacentInboxItem(groups, selected?.id ?? null, by);
    if (next !== null) open(next);
  };
  useInboxShortcut("j", () => step(1));
  useInboxShortcut("k", () => step(-1));

  const changeTab = (next: InboxTab) => {
    setTab(next);
    setSelectedId(null);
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
                options: bots.map((bot) => ({ value: bot.id, label: bot.name })),
              }}
              onBots={(next) => setPreferences({ ...preferences, bots: next })}
              projects={{
                selected: filters.projects,
                options: environmentProjects.map((project) => ({
                  value: project.id,
                  label: project.title,
                })),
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
                environmentId={environmentId}
                selectedId={answeredElsewhere === null ? (selected?.id ?? null) : null}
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
              key={shown.id}
              item={shown}
              environmentId={environmentId}
              bot={botFor(shown)}
              projectTitle={projectTitleFor(shown)}
              answered={answeredElsewhere !== null}
              onSent={() => {
                setSentId(shown.id);
                setAnsweredElsewhere(null);
              }}
              onOpenThread={() =>
                environmentId === null
                  ? undefined
                  : void navigate({
                      to: "/$environmentId/$threadId",
                      params: { environmentId, threadId: shown.threadId },
                    })
              }
            />
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
