import type { BotId, EnvironmentId, ProjectId } from "@yunoo/contracts";

export interface ComposerDraftWorkspaceSelection {
  readonly mode: "local" | "worktree";
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly startFromOrigin?: boolean;
  readonly pullRequestReference?: string;
  /**
   * Local mode chosen before refs named the current branch. It is never cleared when refs load:
   * a local task runs on the checkout, so the draft keeps following it (a later checkout change
   * included) until the user picks a branch, rather than pinning the first name refs reported.
   */
  readonly followsCurrentCheckout?: boolean;
  /**
   * Tracked repositories a new worktree takes, by path. Absent until the user chooses, so the
   * server's default applies.
   */
  readonly repositories?: ReadonlyArray<string>;
}

/** The project and checkout chosen for a draft without a bot. */
export interface ComposerDraftPlace {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly workspaceSelection?: ComposerDraftWorkspaceSelection;
}

export interface ComposerDraftProject {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly createdAt: string;
  /** The bot the task goes to, as on the web's draft thread. */
  readonly botId?: BotId;
  /** Where the task goes back to when its bot is taken away. */
  readonly beforeBot?: ComposerDraftPlace;
}

/** The project and checkout of a draft as they are without a bot, whichever bot it has now. */
export function composerDraftPlaceWithoutBot(draft: {
  readonly project?: ComposerDraftProject;
  readonly workspaceSelection?: ComposerDraftWorkspaceSelection;
}): ComposerDraftPlace | null {
  const { project, workspaceSelection } = draft;
  if (project === undefined) return null;
  if (project.botId !== undefined && project.beforeBot !== undefined) return project.beforeBot;
  return {
    environmentId: project.environmentId,
    projectId: project.projectId,
    ...(workspaceSelection === undefined ? {} : { workspaceSelection }),
  };
}
