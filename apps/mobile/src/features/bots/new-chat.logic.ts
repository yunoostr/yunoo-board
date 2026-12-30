import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@yunoo/contracts";

import {
  type DirectoryBot,
  type EnvironmentSelection,
  isSelected,
} from "../../state/bot-directory.logic";

interface ProjectRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

const usable = (project: EnvironmentProject | undefined): project is EnvironmentProject =>
  project !== undefined && project.archivedAt == null;

/**
 * The project the "without a bot" rows show: the one chosen in the sheet, else the last one a
 * thread was started in, else the first project of the environment the Bots tab shows (of the
 * first connected one when it shows them all). A project of a machine that is not connected, or
 * outside the shown environment, is passed over for the default.
 */
export function resolveNewChatProject(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly chosen: ProjectRef | null;
  readonly last: ProjectRef | undefined;
  /** The environments the Bots tab shows; null for all of them. */
  readonly scope: EnvironmentSelection;
  readonly connected: ReadonlySet<EnvironmentId>;
}): EnvironmentProject | null {
  const find = (ref: ProjectRef | null | undefined) =>
    ref === null || ref === undefined
      ? undefined
      : input.projects.find(
          (project) => project.environmentId === ref.environmentId && project.id === ref.projectId,
        );
  const inScope = (project: EnvironmentProject) =>
    input.connected.has(project.environmentId) && isSelected(input.scope, project.environmentId);
  const chosen = find(input.chosen);
  if (usable(chosen)) return chosen;
  const last = find(input.last);
  if (usable(last) && inScope(last)) return last;
  return input.projects.find((project) => usable(project) && inScope(project)) ?? null;
}

/**
 * Whether "Open a thread" can start: a project on a machine that still answers, and an agent for
 * it. The project stays shown when its machine drops, so the row does not jump while the sheet is open.
 */
export function canOpenNewChatThread(input: {
  readonly project: Pick<EnvironmentProject, "environmentId"> | null;
  readonly connected: ReadonlySet<EnvironmentId>;
  readonly hasAgent: boolean;
}): boolean {
  return (
    input.project !== null && input.connected.has(input.project.environmentId) && input.hasAgent
  );
}

export interface NewChatBotTile {
  readonly entry: DirectoryBot;
  /** The machine does not answer: the tile is faded and cannot be chosen. */
  readonly disabled: boolean;
}

/** The bots to choose from, in the order of the Bots tab. */
export function newChatBotTiles(bots: ReadonlyArray<DirectoryBot>): ReadonlyArray<NewChatBotTile> {
  return bots.map((entry) => ({ entry, disabled: entry.offline }));
}
