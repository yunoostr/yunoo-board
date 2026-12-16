import {
  EnvironmentId,
  YunooIssueDisplay,
  YunooIssueFilters,
  type YunooIssueStatus,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { LayoutGridIcon, ListIcon, PlusIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useDisconnectedEnvironments, useEnvironmentBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { requestConfirmDialog } from "~/confirmDialog";
import { useAtomCommand } from "~/state/use-atom-command";
import { useEnvironmentYunooIssues, yunooIssueEnvironment } from "~/state/yunooIssues";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useInboxShortcut } from "../inbox/useInboxShortcut";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Kbd } from "../ui/kbd";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { NewYunooIssueDialog } from "./NewYunooIssueDialog";
import { SaveYunooIssueViewDialog } from "./SaveYunooIssueViewDialog";
import { YunooIssueBoard } from "./YunooIssueBoard";
import { YunooIssueDetail } from "./YunooIssueDetail";
import { YunooIssueFilterBar } from "./YunooIssueFilterBar";
import { YunooIssueRow } from "./YunooIssueRow";
import { YunooIssueStatusIcon } from "./YunooIssueIcons";
import { useConfirmYunooIssueStatus } from "./useConfirmYunooIssueStatus";
import { useYunooIssueLabels } from "./useYunooIssueLabels";
import {
  DEFAULT_YUNOO_ISSUE_VIEWS,
  type EnvironmentYunooIssue,
  NO_YUNOO_ISSUE_FILTERS,
  botsOfEnvironment,
  environmentKey,
  findEnvironmentIssue,
  groupIssuesByStatus,
  hasSeveralIssueEnvironments,
  hasYunooIssueFilters,
  issueMatchesFilters,
  sameYunooIssueFilters,
} from "./yunooIssues.logic";

const PagePreferences = Schema.Struct({
  filters: YunooIssueFilters,
  display: YunooIssueDisplay,
  /** The environment of the saved view in use: the page then shows only its issues. */
  environmentId: Schema.optional(EnvironmentId),
});
const DEFAULT_PREFERENCES: typeof PagePreferences.Type = {
  filters: NO_YUNOO_ISSUE_FILTERS,
  display: "list",
};

/** What to keep of the view in use when the filters or the display change. */
const scopeOf = (environmentId: EnvironmentId | null) =>
  environmentId === null ? {} : { environmentId };

export function YunooIssuesPage(props: {
  /** The issue open beside the list. */
  readonly selected?: { readonly environmentId: string; readonly issueId: string };
}) {
  const gt = useGT();
  const statusLabels = useYunooIssueLabels().status;
  const { issues, views, loaded } = useEnvironmentYunooIssues();
  const { entries: botEntries } = useEnvironmentBots();
  const disconnected = useDisconnectedEnvironments();
  const connected = useConnectedEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environmentLabel = (id: EnvironmentId) =>
    environments.find((entry) => entry.environmentId === id)?.label ?? "";
  // The primary environment's projects come first: they are the ones New issue offers first.
  const projects = useProjects()
    .filter(
      (project) =>
        connected.includes(project.environmentId) &&
        project.isScratch !== true &&
        (project.archivedAt ?? null) === null,
    )
    .toSorted(
      (a, b) =>
        Number(b.environmentId === primaryEnvironmentId) -
        Number(a.environmentId === primaryEnvironmentId),
    );
  const showEnvironment = hasSeveralIssueEnvironments(issues);
  const [{ filters, display, environmentId: viewEnvironmentId }, setPreferences] = useLocalStorage(
    "yunoo.issues.page",
    DEFAULT_PREFERENCES,
    PagePreferences,
  );
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const update = useAtomCommand(yunooIssueEnvironment.update);
  const deleteView = useAtomCommand(yunooIssueEnvironment.deleteView);

  const defaultViewNames = {
    all: gt`All issues`,
    active: gt`Active`,
    backlog: gt`Backlog`,
    bots: gt`Assigned to bots`,
  };
  // A saved view belongs to one environment and applies to that environment's issues only.
  const scope =
    viewEnvironmentId !== undefined && connected.includes(viewEnvironmentId)
      ? viewEnvironmentId
      : null;
  const tabs = [
    ...DEFAULT_YUNOO_ISSUE_VIEWS.map((view) => ({
      id: view.key,
      name: defaultViewNames[view.key],
      filters: view.filters,
      display: null,
      environmentId: null,
    })),
    ...views.map(({ environmentId, view }) => ({
      ...view,
      id: `view:${environmentKey(environmentId, view.id)}`,
      name: connected.length > 1 ? `${view.name} · ${environmentLabel(environmentId)}` : view.name,
      environmentId,
    })),
  ];
  const current = tabs.find(
    (tab) =>
      sameYunooIssueFilters(tab.filters, filters) &&
      (tab.display ?? display) === display &&
      tab.environmentId === scope,
  );
  const savedView = views.find(
    ({ environmentId, view }) => `view:${environmentKey(environmentId, view.id)}` === current?.id,
  );
  const selected =
    props.selected === undefined
      ? undefined
      : findEnvironmentIssue(issues, props.selected.environmentId, props.selected.issueId);
  const scoped = scope === null ? issues : issues.filter((issue) => issue.environmentId === scope);
  const labels = [...new Set(scoped.flatMap((issue) => issue.labels))].toSorted();
  const filtered = scoped.filter((issue) => issueMatchesFilters(issue, filters));
  const groups = groupIssuesByStatus(filtered);
  const scopedProjects =
    scope === null ? projects : projects.filter((project) => project.environmentId === scope);
  const canCreate = projects.length > 0;
  const openCreate = () => {
    if (canCreate) setCreating(true);
  };
  useInboxShortcut("c", openCreate);
  const confirmStatus = useConfirmYunooIssueStatus();
  const move = async (issue: EnvironmentYunooIssue, status: YunooIssueStatus) => {
    if (await confirmStatus(issue, status, botsOfEnvironment(botEntries, issue.environmentId))) {
      await update({ environmentId: issue.environmentId, input: { id: issue.id, status } });
    }
  };
  // The filter bar names bots by id: one per id, whichever environment has it.
  const filterBots = [...new Map(botEntries.map((entry) => [entry.bot.id, entry.bot])).values()];
  const filterProjects = scopedProjects.map((project) => ({
    id: project.id,
    title: hasSeveralIssueEnvironments(scopedProjects)
      ? `${project.title} · ${environmentLabel(project.environmentId)}`
      : project.title,
  }));
  const saveEnvironments = (
    scope === null
      ? connected.toSorted(
          (a, b) => Number(b === primaryEnvironmentId) - Number(a === primaryEnvironmentId),
        )
      : [scope]
  ).map((id) => ({ environmentId: id, label: environmentLabel(id) }));
  const selectedDisconnected = disconnected.find(
    (entry) => entry.environmentId === props.selected?.environmentId,
  );
  const onlyProject = filters.projectIds.length === 1 ? (filters.projectIds[0] ?? null) : null;
  const defaultStatus = sameYunooIssueFilters(filters, DEFAULT_YUNOO_ISSUE_VIEWS[2].filters)
    ? "backlog"
    : "todo";

  return (
    <SidebarInset
      {...workspaceAreaProps("yunoo-issues", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Issues breadcrumb`}>
            <WorkspaceBreadcrumbItem current={selected === undefined}>
              {selected === undefined ? (
                <T>Issues</T>
              ) : (
                <Link to="/yunoo-issues">
                  <T>Issues</T>
                </Link>
              )}
            </WorkspaceBreadcrumbItem>
            {selected === undefined ? null : (
              <>
                <li aria-hidden="true" className="text-icon-muted">
                  /
                </li>
                <WorkspaceBreadcrumbItem current>{selected.identifier}</WorkspaceBreadcrumbItem>
              </>
            )}
          </WorkspaceBreadcrumb>
          <Button size="sm" className="ms-auto" disabled={!canCreate} onClick={openCreate}>
            <PlusIcon aria-hidden />
            <T>New issue</T>
            <Kbd>C</Kbd>
          </Button>
        </WorkspacePageHeader>
        {disconnected.length === 0 ? null : (
          <div role="status" className="flex flex-col gap-1 border-b bg-muted/40 px-4 py-2 text-sm">
            {disconnected.map(({ environmentId, label }) => (
              <p
                key={environmentId}
                data-testid={`yunoo-issues-disconnected-${environmentId}`}
              >{gt`${{ label }} is disconnected. Its issues are hidden until it reconnects.`}</p>
            ))}
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-col",
              props.selected === undefined
                ? "flex-1"
                : "hidden md:flex md:w-[26rem] md:shrink-0 md:border-e",
            )}
          >
            <div className="flex flex-col gap-2 border-b px-4 py-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <ToggleGroup
                  aria-label={gt`Issue views`}
                  value={current === undefined ? [] : [current.id]}
                  onValueChange={(next) => {
                    const tab = tabs.find((entry) => entry.id === next[0]);
                    if (tab !== undefined) {
                      setPreferences({
                        filters: tab.filters,
                        display: tab.display ?? display,
                        ...scopeOf(tab.environmentId),
                      });
                    }
                  }}
                >
                  {tabs.map((tab) => (
                    <Toggle key={tab.id} value={tab.id}>
                      {tab.name}
                    </Toggle>
                  ))}
                </ToggleGroup>
                {props.selected !== undefined ? null : (
                  <ToggleGroup
                    className="ms-auto"
                    aria-label={gt`Display`}
                    value={[display]}
                    onValueChange={(next) => {
                      const value = YunooIssueDisplay.literals.find((entry) => entry === next[0]);
                      if (value !== undefined) {
                        setPreferences({ filters, display: value, ...scopeOf(scope) });
                      }
                    }}
                  >
                    <Toggle value="list" aria-label={gt`List`}>
                      <ListIcon aria-hidden />
                      <T>List</T>
                    </Toggle>
                    <Toggle value="board" aria-label={gt`Board`}>
                      <LayoutGridIcon aria-hidden />
                      <T>Board</T>
                    </Toggle>
                  </ToggleGroup>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <YunooIssueFilterBar
                  filters={filters}
                  onChange={(next) => setPreferences({ filters: next, display, ...scopeOf(scope) })}
                  bots={filterBots}
                  projects={filterProjects}
                  labels={labels}
                />
                {hasYunooIssueFilters(filters) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPreferences({ filters: NO_YUNOO_ISSUE_FILTERS, display })}
                  >
                    <T>Clear filters</T>
                  </Button>
                ) : null}
                {savedView !== undefined ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="ms-auto"
                    onClick={async () => {
                      const confirmed = await requestConfirmDialog(
                        gt`Delete the view ${{ name: savedView.view.name }}?
The issues stay as they are.`,
                        { variant: "destructive" },
                      );
                      if (confirmed === true) {
                        void deleteView({
                          environmentId: savedView.environmentId,
                          input: { id: savedView.view.id },
                        });
                        setPreferences({ filters, display });
                      }
                    }}
                  >
                    <T>Delete view</T>
                  </Button>
                ) : current === undefined && connected.length > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="ms-auto"
                    onClick={() => setSaving(true)}
                  >
                    <T>Save as view</T>
                  </Button>
                ) : null}
              </div>
            </div>
            {!loaded ? (
              <div className="flex flex-1 items-center justify-center">
                <Spinner size="lg" tone="muted" />
              </div>
            ) : filtered.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>
                    {issues.length === 0 ? <T>No issues yet</T> : <T>No issues match</T>}
                  </EmptyTitle>
                  <EmptyDescription>
                    {issues.length === 0 ? (
                      canCreate ? (
                        <T>Create the first issue, then hand it to a bot.</T>
                      ) : (
                        <T>Add a project first: every issue belongs to one.</T>
                      )
                    ) : (
                      <T>Remove a filter or pick another view to see the others.</T>
                    )}
                  </EmptyDescription>
                </EmptyHeader>
                {issues.length === 0 ? (
                  <Button size="sm" disabled={!canCreate} onClick={openCreate}>
                    <PlusIcon aria-hidden />
                    <T>New issue</T>
                  </Button>
                ) : null}
              </Empty>
            ) : display === "board" && props.selected === undefined ? (
              <YunooIssueBoard
                issues={filtered}
                environments={{
                  botsOf: (environmentId) => botsOfEnvironment(botEntries, environmentId),
                  showEnvironment,
                }}
                onMove={move}
              />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto">
                {groups.map((group) => (
                  <section key={group.status} aria-label={statusLabels[group.status]}>
                    <h2 className="flex h-9 items-center gap-2 border-b bg-muted/40 px-4 text-sm font-medium">
                      <YunooIssueStatusIcon status={group.status} />
                      {statusLabels[group.status]}
                      <span className="tabular-nums text-muted-foreground">
                        {group.issues.length}
                      </span>
                    </h2>
                    <ul>
                      {group.issues.map((issue) => (
                        <YunooIssueRow
                          key={environmentKey(issue.environmentId, issue.id)}
                          issue={issue}
                          bots={botsOfEnvironment(botEntries, issue.environmentId)}
                          showEnvironment={showEnvironment}
                          selected={selected === issue}
                          compact={props.selected !== undefined}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>
          {props.selected === undefined ? null : selected !== undefined ? (
            <YunooIssueDetail
              key={environmentKey(selected.environmentId, selected.id)}
              issue={selected}
              environmentId={selected.environmentId}
              bots={botsOfEnvironment(botEntries, selected.environmentId)}
              projects={projects.filter(
                (project) => project.environmentId === selected.environmentId,
              )}
            />
          ) : (
            <div className="flex min-w-0 flex-1 items-center justify-center">
              {selectedDisconnected !== undefined ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>{gt`${{ label: selectedDisconnected.label }} is disconnected.`}</EmptyTitle>
                    <EmptyDescription>
                      <T>Its issues come back when it reconnects.</T>
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : loaded ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>
                      <T>Issue not found</T>
                    </EmptyTitle>
                    <EmptyDescription>
                      <T>It may have been removed. Pick another one from the list.</T>
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Spinner size="lg" tone="muted" />
              )}
            </div>
          )}
        </div>
      </div>
      <NewYunooIssueDialog
        open={creating}
        onOpenChange={setCreating}
        projects={projects}
        bots={botEntries}
        environmentLabel={environmentLabel}
        projectId={onlyProject}
        defaultStatus={defaultStatus}
      />
      <SaveYunooIssueViewDialog
        open={saving}
        onOpenChange={setSaving}
        environments={saveEnvironments}
        onSaved={(environmentId) => setPreferences({ filters, display, environmentId })}
        filters={filters}
        display={display}
      />
    </SidebarInset>
  );
}
