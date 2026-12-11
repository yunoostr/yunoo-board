import {
  YunooIssueDisplay,
  YunooIssueFilters,
  type YunooIssue,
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
import { usePrimaryBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import { requestConfirmDialog } from "~/confirmDialog";
import { useAtomCommand } from "~/state/use-atom-command";
import { usePrimaryYunooIssues, yunooIssueEnvironment } from "~/state/yunooIssues";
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
  NO_YUNOO_ISSUE_FILTERS,
  groupIssuesByStatus,
  hasYunooIssueFilters,
  issueMatchesFilters,
  sameYunooIssueFilters,
} from "./yunooIssues.logic";

const PagePreferences = Schema.Struct({
  filters: YunooIssueFilters,
  display: YunooIssueDisplay,
});
const DEFAULT_PREFERENCES: typeof PagePreferences.Type = {
  filters: NO_YUNOO_ISSUE_FILTERS,
  display: "list",
};

export function YunooIssuesPage(props: { readonly issueId?: string }) {
  const gt = useGT();
  const statusLabels = useYunooIssueLabels().status;
  const { environmentId, issues, views, loaded } = usePrimaryYunooIssues();
  const { bots } = usePrimaryBots();
  const allProjects = useProjects();
  const projects = allProjects.filter(
    (project) =>
      project.environmentId === environmentId &&
      project.isScratch !== true &&
      (project.archivedAt ?? null) === null,
  );
  const [{ filters, display }, setPreferences] = useLocalStorage(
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
  const tabs = [
    ...DEFAULT_YUNOO_ISSUE_VIEWS.map((view) => ({
      id: view.key,
      name: defaultViewNames[view.key],
      filters: view.filters,
      display: null,
    })),
    ...views.map((view) => ({ ...view, id: `view:${view.id}` })),
  ];
  const current = tabs.find(
    (tab) => sameYunooIssueFilters(tab.filters, filters) && (tab.display ?? display) === display,
  );
  const savedView = views.find((view) => `view:${view.id}` === current?.id);
  const selected = issues.find(
    (issue) => issue.id === props.issueId || issue.identifier === props.issueId,
  );
  const labels = [...new Set(issues.flatMap((issue) => issue.labels))].toSorted();
  const filtered = issues.filter((issue) => issueMatchesFilters(issue, filters));
  const groups = groupIssuesByStatus(filtered);
  const canCreate = environmentId !== null && projects.length > 0;
  const openCreate = () => {
    if (canCreate) setCreating(true);
  };
  useInboxShortcut("c", openCreate);
  const confirmStatus = useConfirmYunooIssueStatus(bots);
  const move = async (issue: YunooIssue, status: YunooIssueStatus) => {
    if (environmentId !== null && (await confirmStatus(issue, status))) {
      await update({ environmentId, input: { id: issue.id, status } });
    }
  };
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
        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-col",
              props.issueId === undefined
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
                      setPreferences({ filters: tab.filters, display: tab.display ?? display });
                    }
                  }}
                >
                  {tabs.map((tab) => (
                    <Toggle key={tab.id} value={tab.id}>
                      {tab.name}
                    </Toggle>
                  ))}
                </ToggleGroup>
                {props.issueId !== undefined ? null : (
                  <ToggleGroup
                    className="ms-auto"
                    aria-label={gt`Display`}
                    value={[display]}
                    onValueChange={(next) => {
                      const value = YunooIssueDisplay.literals.find((entry) => entry === next[0]);
                      if (value !== undefined) setPreferences({ filters, display: value });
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
                  onChange={(next) => setPreferences({ filters: next, display })}
                  bots={bots}
                  projects={projects}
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
                      if (environmentId === null) return;
                      const confirmed = await requestConfirmDialog(
                        gt`Delete the view ${{ name: savedView.name }}?
The issues stay as they are.`,
                        { variant: "destructive" },
                      );
                      if (confirmed === true) {
                        void deleteView({ environmentId, input: { id: savedView.id } });
                      }
                    }}
                  >
                    <T>Delete view</T>
                  </Button>
                ) : current === undefined && environmentId !== null ? (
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
            ) : display === "board" && props.issueId === undefined ? (
              <YunooIssueBoard
                issues={filtered}
                environmentId={environmentId}
                bots={bots}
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
                          key={issue.id}
                          issue={issue}
                          environmentId={environmentId}
                          bots={bots}
                          selected={issue.id === selected?.id}
                          compact={props.issueId !== undefined}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>
          {props.issueId === undefined ? null : selected !== undefined && environmentId !== null ? (
            <YunooIssueDetail
              key={selected.id}
              issue={selected}
              environmentId={environmentId}
              bots={bots}
              projects={projects}
            />
          ) : (
            <div className="flex min-w-0 flex-1 items-center justify-center">
              {loaded ? (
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
      {environmentId === null ? null : (
        <>
          <NewYunooIssueDialog
            open={creating}
            onOpenChange={setCreating}
            environmentId={environmentId}
            projects={projects}
            bots={bots}
            projectId={onlyProject}
            defaultStatus={defaultStatus}
          />
          <SaveYunooIssueViewDialog
            open={saving}
            onOpenChange={setSaving}
            environmentId={environmentId}
            filters={filters}
            display={display}
          />
        </>
      )}
    </SidebarInset>
  );
}
