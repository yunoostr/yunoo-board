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

/** The projects of one machine, told apart. */
interface MachineProjects {
  readonly used: ReadonlyArray<ProjectId>;
  readonly others: ReadonlyArray<ProjectId>;
}

/** Those of each machine the open space is on; null while every space shows. */
export type SpaceProjects = ReadonlyMap<EnvironmentId, MachineProjects>;

/** The machines that do not hold the space have nothing to show in it. */
export const machinesInSpace = <Machine extends { readonly environmentId: EnvironmentId }>(
  machines: ReadonlyArray<Machine>,
  space: SpaceProjects | null,
): ReadonlyArray<Machine> =>
  space === null ? machines : machines.filter(({ environmentId }) => space.has(environmentId));

const isHere = (space: SpaceProjects, environmentId: EnvironmentId, projectId: ProjectId) =>
  space.get(environmentId)?.others.includes(projectId) === false;

export const projectsInSpace = <
  Project extends { readonly environmentId: EnvironmentId; readonly id: ProjectId },
>(
  projects: ReadonlyArray<Project>,
  space: SpaceProjects | null,
): ReadonlyArray<Project> =>
  space === null
    ? projects
    : projects.filter(({ environmentId, id }) => isHere(space, environmentId, id));

/**
 * Asks for the issues of the space alone, so that a page of the list is never one of others. The
 * same goes to each machine: a project that one of them uses there is not left out.
 */
export function issueInputInSpace(
  input: IssueListInput,
  space: SpaceProjects | null,
): IssueListInput {
  const machines = [...(space?.values() ?? [])];
  const used = new Set(machines.flatMap((machine) => machine.used));
  const others = [...new Set(machines.flatMap((machine) => machine.others))].filter(
    (id) => !used.has(id),
  );
  return others.length === 0
    ? input
    : { ...input, excludeProjectIds: others.slice(0, ISSUE_LIST_MAX_EXCLUDED_PROJECTS) };
}

/** Asks a machine for the pull requests of the space alone, when a request can name its projects. */
export function pullRequestInputInSpace(
  input: PullRequestListInput,
  environmentId: EnvironmentId,
  space: SpaceProjects | null,
): PullRequestListInput {
  const machine = space?.get(environmentId);
  return machine === undefined ||
    machine.others.length === 0 ||
    input.projectId !== undefined ||
    machine.used.length > PULL_REQUEST_LIST_PROJECT_LIMIT
    ? input
    : { ...input, projectIds: machine.used };
}

/** The project chosen in the filters is left aside while a space that does not use it is open. */
export const pullRequestControlsInSpace = (
  controls: PullRequestListControls,
  space: SpaceProjects | null,
): PullRequestListControls =>
  space === null ||
  controls.projectId === undefined ||
  [...space].some(
    ([environmentId, { used }]) =>
      environmentId === controls.projectEnvironmentId &&
      used.some((id) => id === controls.projectId),
  )
    ? controls
    : { ...controls, projectId: undefined, projectEnvironmentId: undefined };

/** What the answers hold of the space: an older server answers for every project. */
export const entriesInSpace = <
  Entry extends { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
>(
  entries: ReadonlyArray<Entry>,
  space: SpaceProjects | null,
): ReadonlyArray<Entry> =>
  space === null
    ? entries
    : entries.filter(({ environmentId, projectId }) => isHere(space, environmentId, projectId));

export function issuePagesInSpace(
  held: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  space: SpaceProjects | null,
): ReadonlyMap<EnvironmentId, HeldIssuePage> {
  if (space === null) return held;
  return new Map(
    [...held].map(([environmentId, page]) => {
      const ofSpace = <Entry extends { readonly projectId: ProjectId }>(
        entries: ReadonlyArray<Entry>,
      ) => entries.filter(({ projectId }) => isHere(space, environmentId, projectId));
      const { scopes } = page.answer;
      return [
        environmentId,
        {
          ...page,
          entries: ofSpace(page.entries),
          errors: ofSpace(page.errors),
          answer: scopes === undefined ? page.answer : { ...page.answer, scopes: ofSpace(scopes) },
        },
      ];
    }),
  );
}
