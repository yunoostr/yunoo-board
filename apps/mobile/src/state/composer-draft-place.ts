import type { BotId, EnvironmentId, ProjectId } from "@yunoo/contracts";

interface Place<Selection> {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly workspaceSelection?: Selection;
}

/** The project and checkout of a draft as they are without a bot, whichever bot it has now. */
export function composerDraftPlaceWithoutBot<Selection>(draft: {
  readonly project?: Place<Selection> & {
    readonly botId?: BotId;
    readonly beforeBot?: Place<Selection>;
  };
  readonly workspaceSelection?: Selection;
}): Place<Selection> | null {
  const { project, workspaceSelection } = draft;
  if (project === undefined) return null;
  if (project.botId !== undefined && project.beforeBot !== undefined) return project.beforeBot;
  return {
    environmentId: project.environmentId,
    projectId: project.projectId,
    ...(workspaceSelection === undefined ? {} : { workspaceSelection }),
  };
}
