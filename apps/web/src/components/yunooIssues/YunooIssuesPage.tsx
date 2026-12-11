import type { ProjectId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePrimaryBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import { usePrimaryYunooIssues } from "~/state/yunooIssues";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useInboxShortcut } from "../inbox/useInboxShortcut";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Kbd } from "../ui/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { NewYunooIssueDialog } from "./NewYunooIssueDialog";
import { YunooIssueRow } from "./YunooIssueRow";
import { YunooIssueStatusIcon } from "./YunooIssueIcons";
import { useYunooIssueLabels } from "./useYunooIssueLabels";
import {
  YUNOO_ISSUE_VIEWS,
  type YunooIssueView,
  groupIssuesByStatus,
  issueInView,
} from "./yunooIssues.logic";

const ALL_PROJECTS = "all";

export function YunooIssuesPage() {
  const gt = useGT();
  const statusLabels = useYunooIssueLabels().status;
  const { environmentId, issues, loaded } = usePrimaryYunooIssues();
  const { bots } = usePrimaryBots();
  const allProjects = useProjects();
  const projects = allProjects.filter((project) => project.environmentId === environmentId);
  const [view, setView] = useState<YunooIssueView>("all");
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const [creating, setCreating] = useState(false);

  const viewLabels: Record<YunooIssueView, string> = {
    all: gt`All issues`,
    active: gt`Active`,
    backlog: gt`Backlog`,
    bots: gt`Assigned to bots`,
  };
  const scopedIssues = issues.filter(
    (issue) => projectId === null || issue.projectId === projectId,
  );
  const groups = groupIssuesByStatus(scopedIssues.filter((issue) => issueInView(issue, view)));
  const canCreate = environmentId !== null && projects.length > 0;
  const openCreate = () => {
    if (canCreate) setCreating(true);
  };
  useInboxShortcut("c", openCreate);

  return (
    <SidebarInset
      {...workspaceAreaProps("issues", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Issues breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <T>Issues</T>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <Button size="sm" className="ms-auto" disabled={!canCreate} onClick={openCreate}>
            <PlusIcon aria-hidden />
            <T>New issue</T>
            <Kbd>C</Kbd>
          </Button>
        </WorkspacePageHeader>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
          <ToggleGroup
            aria-label={gt`Issue views`}
            value={[view]}
            onValueChange={(next) => {
              const value = YUNOO_ISSUE_VIEWS.find((entry) => entry === next[0]);
              if (value !== undefined) setView(value);
            }}
          >
            {YUNOO_ISSUE_VIEWS.map((entry) => (
              <Toggle key={entry} value={entry}>
                {viewLabels[entry]}
              </Toggle>
            ))}
          </ToggleGroup>
          <Select
            value={projectId ?? ALL_PROJECTS}
            items={{
              [ALL_PROJECTS]: gt`All projects`,
              ...Object.fromEntries(projects.map((project) => [project.id, project.title])),
            }}
            onValueChange={(value) => {
              setProjectId(projects.find((project) => project.id === value)?.id ?? null);
            }}
          >
            <SelectTrigger size="sm" className="ms-auto w-auto min-w-40" aria-label={gt`Project`}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={ALL_PROJECTS}>
                <T>All projects</T>
              </SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.title}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        {!loaded ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner size="lg" tone="muted" />
          </div>
        ) : groups.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>
                {scopedIssues.length === 0 ? <T>No issues yet</T> : <T>No issues in this view</T>}
              </EmptyTitle>
              <EmptyDescription>
                {scopedIssues.length === 0 ? (
                  canCreate ? (
                    <T>Create the first issue, then hand it to a bot.</T>
                  ) : (
                    <T>Add a project first: every issue belongs to one.</T>
                  )
                ) : (
                  <T>Pick another view to see the others.</T>
                )}
              </EmptyDescription>
            </EmptyHeader>
            {scopedIssues.length === 0 ? (
              <Button size="sm" disabled={!canCreate} onClick={openCreate}>
                <PlusIcon aria-hidden />
                <T>New issue</T>
              </Button>
            ) : null}
          </Empty>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {groups.map((group) => (
              <section key={group.status} aria-label={statusLabels[group.status]}>
                <h2 className="flex h-9 items-center gap-2 border-b bg-muted/40 px-4 text-sm font-medium">
                  <YunooIssueStatusIcon status={group.status} />
                  {statusLabels[group.status]}
                  <span className="tabular-nums text-muted-foreground">{group.issues.length}</span>
                </h2>
                <ul>
                  {group.issues.map((issue) => (
                    <YunooIssueRow
                      key={issue.id}
                      issue={issue}
                      environmentId={environmentId}
                      bots={bots}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
      {environmentId === null ? null : (
        <NewYunooIssueDialog
          open={creating}
          onOpenChange={setCreating}
          environmentId={environmentId}
          projects={projects}
          bots={bots}
          projectId={projectId}
          defaultStatus={view === "backlog" ? "backlog" : "todo"}
        />
      )}
    </SidebarInset>
  );
}
