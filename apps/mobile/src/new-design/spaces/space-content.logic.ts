import type { HeldIssuePage } from "@yunoo/client-runtime/issue-list";
import type { PullRequestListControls } from "@yunoo/client-runtime/pull-request-list";
import {
  defaultSpaceRef,
  isInOpenSpace,
  spaceRefOfInboxItem,
  spaceRefsOfAutomationItem,
  type SpaceRef,
  type SpaceView,
} from "@yunoo/client-runtime/state/open-space";
import {
  type EnvironmentId,
  ISSUE_LIST_MAX_EXCLUDED_PROJECTS,
  type IssueListInput,
  type ProjectId,
  PULL_REQUEST_LIST_PROJECT_LIMIT,
  type PullRequestListInput,
} from "@yunoo/contracts";

import type { InboxPageEntry } from "../../features/inbox/inbox-page";
import type { EnvironmentAutomations } from "../../state/automations";

/** Every space an entry of the inbox shows in; none until its machine said whose it is. */
export function spacesOfInboxEntry(
  view: SpaceView,
  entry: InboxPageEntry,
  machines: ReadonlyArray<EnvironmentAutomations>,
): ReadonlyArray<SpaceRef> {
  const { environmentId } = entry;
  if (entry.source === "automation") {
    const machine = machines.find((each) => each.environmentId === environmentId);
    if (machine?.kind === "loading") return [];
    const automations = machine?.kind === "listed" ? machine.list.automations : [];
    return spaceRefsOfAutomationItem(
      view,
      environmentId,
      entry.item,
      automations.map((automation) => ({ environmentId, automation })),
    );
  }
  const space =
    entry.source === "thread"
      ? spaceRefOfInboxItem(view, environmentId, entry.item)
      : // A workflow written in code says of no space that it is its own.
        defaultSpaceRef(view, environmentId);
  return space === null ? [] : [space];
}

/**
 * How many requests wait outside the open space, from the spaces of each. One that is in several
 * counts once, and one that no space could be told of yet does not count.
 */
export const waitingElsewhere = (
  view: SpaceView,
  requests: ReadonlyArray<ReadonlyArray<SpaceRef>>,
): number =>
  view.open === null
    ? 0
    : requests.filter((spaces) => spaces.length > 0 && !isInOpenSpace(view, spaces)).length;

/** The projects of the open space's machine, told apart; null while every space shows. */
export interface SpaceProjects {
  readonly environmentId: EnvironmentId;
  readonly used: ReadonlyArray<ProjectId>;
  readonly others: ReadonlyArray<ProjectId>;
}

/** A space is on one machine: the others have nothing to show in it. */
export const machinesInSpace = <Machine extends { readonly environmentId: EnvironmentId }>(
  machines: ReadonlyArray<Machine>,
  space: SpaceProjects | null,
): ReadonlyArray<Machine> =>
  space === null
    ? machines
    : machines.filter(({ environmentId }) => environmentId === space.environmentId);

export const projectsInSpace = <
  Project extends { readonly environmentId: EnvironmentId; readonly id: ProjectId },
>(
  projects: ReadonlyArray<Project>,
  space: SpaceProjects | null,
): ReadonlyArray<Project> =>
  space === null
    ? projects
    : projects.filter(
        ({ environmentId, id }) =>
          environmentId === space.environmentId && !space.others.includes(id),
      );

/** Asks for the issues of the space alone, so that a page of the list is never one of others. */
export const issueInputInSpace = (
  input: IssueListInput,
  space: SpaceProjects | null,
): IssueListInput =>
  space === null || space.others.length === 0
    ? input
    : { ...input, excludeProjectIds: space.others.slice(0, ISSUE_LIST_MAX_EXCLUDED_PROJECTS) };

/** Asks for the pull requests of the space alone, when a request can name all its projects. */
export const pullRequestInputInSpace = (
  input: PullRequestListInput,
  space: SpaceProjects | null,
): PullRequestListInput =>
  space === null ||
  space.others.length === 0 ||
  input.projectId !== undefined ||
  space.used.length > PULL_REQUEST_LIST_PROJECT_LIMIT
    ? input
    : { ...input, projectIds: space.used };

/** The project chosen in the filters is left aside while a space that does not use it is open. */
export const pullRequestControlsInSpace = (
  controls: PullRequestListControls,
  space: SpaceProjects | null,
): PullRequestListControls =>
  space === null ||
  controls.projectId === undefined ||
  (controls.projectEnvironmentId === space.environmentId &&
    space.used.some((id) => id === controls.projectId))
    ? controls
    : { ...controls, projectId: undefined, projectEnvironmentId: undefined };

/** What an answer holds of the space: an older server answers for every project. */
export const entriesInSpace = <Entry extends { readonly projectId: ProjectId }>(
  entries: ReadonlyArray<Entry>,
  space: SpaceProjects | null,
): ReadonlyArray<Entry> =>
  space === null || space.others.length === 0
    ? entries
    : entries.filter(({ projectId }) => !space.others.includes(projectId));

export function issuePagesInSpace(
  held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  space: SpaceProjects | null,
): ReadonlyMap<EnvironmentId, HeldIssuePage> {
  if (space === null || space.others.length === 0) return held;
  return new Map(
    [...held].map(([environmentId, page]) => {
      const { scopes } = page.answer;
      return [
        environmentId,
        {
          ...page,
          entries: entriesInSpace(page.entries, space),
          errors: entriesInSpace(page.errors, space),
          answer:
            scopes === undefined
              ? page.answer
              : { ...page.answer, scopes: entriesInSpace(scopes, space) },
        },
      ];
    }),
  );
}
