import { useEnvironmentBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { NewYunooIssueDialog } from "./NewYunooIssueDialog";
import { defaultNewIssueStatus, useYunooIssuePagePreferences } from "./yunooIssuePagePreferences";

/**
 * The projects a Yunoo issue can be created in: those of the connected environments, the primary
 * environment's first because New issue offers them first.
 */
export function useYunooIssueProjects() {
  const connected = useConnectedEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  return useProjects()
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
}

/** New issue for the issues page: the filters of the Yunoo source decide its project and status. */
export function YunooNewIssue(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const projects = useYunooIssueProjects();
  const { entries: bots } = useEnvironmentBots();
  const { environments } = useEnvironments();
  const [{ filters }] = useYunooIssuePagePreferences();
  return (
    <NewYunooIssueDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      projects={projects}
      bots={bots}
      environmentLabel={(id) =>
        environments.find((entry) => entry.environmentId === id)?.label ?? ""
      }
      projectId={filters.projectIds.length === 1 ? (filters.projectIds[0] ?? null) : null}
      defaultStatus={defaultNewIssueStatus(filters)}
    />
  );
}
