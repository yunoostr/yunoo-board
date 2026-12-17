import { creatableTrackerScopes, type TrackerDestination } from "../issue/newIssue.logic";
import { NewIssueDialog } from "../issue/NewIssueDialog";
import { issueListTargets } from "../issue/issuesSearch.logic";
import { holdIssuePages, issueFilterScopes } from "@yunoo/client-runtime/issue-list";
import { useEnvironmentBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { useIssueList } from "~/state/issues";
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

/**
 * The tracker scopes a new issue can be filed in: the ones the issues page reads, asked for one
 * issue each so the answer names them with what each tracker can do, only while the form is open.
 */
function useTrackerDestinations(open: boolean): ReadonlyArray<TrackerDestination> {
  const { environments } = useEnvironments();
  const projects = useProjects();
  const capable = environments.filter(
    (environment) => environment.serverConfig?.environment.capabilities.issues === true,
  );
  const targets = open
    ? issueListTargets(
        capable.map((environment) => environment.environmentId),
        [],
        undefined,
        { state: "open", involvement: "all", limit: 1 },
      )
    : [];
  const { answers } = useIssueList(targets);
  return creatableTrackerScopes(
    issueFilterScopes(holdIssuePages(answers, new Map()), projects),
    answers,
  );
}

/** New issue for the issues page: in Yunoo, where the filters decide its project and status, or in a tracker. */
export function YunooNewIssue(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const projects = useYunooIssueProjects();
  const trackers = useTrackerDestinations(props.open);
  const { entries: bots } = useEnvironmentBots();
  const { environments } = useEnvironments();
  const [{ filters }] = useYunooIssuePagePreferences();
  return (
    <NewIssueDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      projects={projects}
      bots={bots}
      trackers={trackers}
      environmentLabel={(id) =>
        environments.find((entry) => entry.environmentId === id)?.label ?? ""
      }
      projectId={filters.projectIds.length === 1 ? (filters.projectIds[0] ?? null) : null}
      defaultStatus={defaultNewIssueStatus(filters)}
    />
  );
}
