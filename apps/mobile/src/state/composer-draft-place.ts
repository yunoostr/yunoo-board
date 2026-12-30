import type { ComposerDraft, ComposerDraftPlace } from "./use-composer-drafts";

/** The project and checkout of a draft as they are without a bot, whichever bot it has now. */
export function composerDraftPlaceWithoutBot(draft: ComposerDraft): ComposerDraftPlace | null {
  const { project, workspaceSelection } = draft;
  if (project === undefined) return null;
  if (project.botId !== undefined && project.beforeBot !== undefined) return project.beforeBot;
  return {
    environmentId: project.environmentId,
    projectId: project.projectId,
    ...(workspaceSelection === undefined ? {} : { workspaceSelection }),
  };
}
