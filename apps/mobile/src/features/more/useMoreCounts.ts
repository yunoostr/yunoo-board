import { useAtomValue } from "@effect/atom-react";
import { groupIssues, holdIssuePages } from "@yunoo/client-runtime/issue-list";
import type { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMemo } from "react";

import {
  entriesInSpace,
  issueInputInSpace,
  issuePagesInSpace,
  machinesInSpace,
  pullRequestInputInSpace,
} from "../../new-design/spaces/space-content.logic";
import { useSpaceProjects } from "../../new-design/spaces/space-projects";
import { useProjects } from "../../state/entities";
import { useIssueList } from "../../state/issues";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { DEFAULT_ISSUE_LIST_INPUT } from "../issues/issueListFilters";
import {
  DEFAULT_PR_LIST_CONTROLS,
  filterPullRequestList,
  pullRequestListCoveredRepositories,
  pullRequestListInput,
} from "../pull-requests/pullRequestList";
import { usePullRequestList } from "../pull-requests/usePullRequestList";

/** A count the row shows only once it is known, so a list still loading never reads as zero. */
export interface MoreCount {
  readonly count: number;
  /** More rows exist than the pages loaded so far. */
  readonly more: boolean;
}

export function useIssueCount(): MoreCount | null {
  const space = useSpaceProjects();
  const environments = machinesInSpace(useWorkspaceEnvironments(), space);
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const projects = useProjects();
  const targets = environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        configs.get(environment.environmentId)?.environment.capabilities.issues === true,
    )
    .map((environment) => ({
      environmentId: environment.environmentId,
      input: issueInputInSpace({ ...DEFAULT_ISSUE_LIST_INPUT }, space),
    }))
    .sort((left, right) => left.environmentId.localeCompare(right.environmentId));
  const list = useIssueList(targets);
  if (targets.length === 0 || list.error !== null || list.answers.length < targets.length)
    return null;
  const held = issuePagesInSpace(
    holdIssuePages(list.answers, new Map(), JSON.stringify(targets)),
    space,
  );
  return {
    count: groupIssues(held, "", projects).reduce((total, group) => total + group.rows.length, 0),
    more: [...held.values()].some((page) => Object.keys(page.nextCursors).length > 0),
  };
}

export function usePullRequestCount(): MoreCount | null {
  const space = useSpaceProjects();
  const environments = machinesInSpace(useWorkspaceEnvironments(), space);
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const projects = useProjects();
  const targets = useMemo(
    () =>
      environments
        .filter((environment) => configs.get(environment.environmentId) !== undefined)
        .sort((left, right) => left.environmentId.localeCompare(right.environmentId))
        .map((environment) => ({
          environmentId: environment.environmentId,
          input: pullRequestInputInSpace(
            pullRequestListInput(DEFAULT_PR_LIST_CONTROLS, ""),
            environment.environmentId,
            space,
          ),
        })),
    [environments, configs, space],
  );
  const result = usePullRequestList(targets, { stats: false });
  const connectedIds = useMemo(
    () =>
      new Set<string>(
        environments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId),
      ),
    [environments],
  );
  const coveredRepositories = useMemo(
    () => pullRequestListCoveredRepositories(result.answeredHeads, projects, connectedIds),
    [result.answeredHeads, projects, connectedIds],
  );
  const entries = useMemo(
    () =>
      filterPullRequestList(
        entriesInSpace(result.entries, space),
        DEFAULT_PR_LIST_CONTROLS,
        result.data.viewers,
        "",
        result.data.localSearchHosts,
        connectedIds,
        coveredRepositories,
      ),
    [result.entries, space, result.data, connectedIds, coveredRepositories],
  );
  const answered = new Set<string>(result.answeredHeads.map((head) => head.environmentId));
  const loaded =
    connectedIds.size > 0 &&
    result.error === null &&
    [...connectedIds].every((environmentId) => answered.has(environmentId));
  return loaded ? { count: entries.length, more: result.hasMore } : null;
}

const activeTasksFamily = Atom.family((key: string) => {
  const environmentIds: readonly EnvironmentId[] = JSON.parse(key);
  return Atom.make((get) => {
    let active = 0;
    for (const environmentId of environmentIds) {
      const result = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
      if (!AsyncResult.isSuccess(result)) return null;
      active += result.value.tasks.filter((task) => task.enabled).length;
    }
    return active;
  });
});

/** Tasks switched on across the connected environments; null until each has answered. */
export function useActiveScheduledTaskCount(): number | null {
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const ids = environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        configs.get(environment.environmentId) !== undefined,
    )
    .map((environment) => environment.environmentId)
    .sort();
  const active = useAtomValue(activeTasksFamily(JSON.stringify(ids)));
  return ids.length === 0 ? null : active;
}

/** Connected out of linked environments; null offline, or with a single environment that is connected. */
export function useEnvironmentCount(): {
  readonly connected: number;
  readonly linked: number;
} | null {
  const environments = useWorkspaceEnvironments();
  const connected = environments.filter(
    (environment) => environment.connectionState === "connected",
  ).length;
  const linked = environments.length;
  return connected === 0 || linked === 1 ? null : { connected, linked };
}
