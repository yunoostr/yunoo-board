import { useNewChatProject } from "../../features/bots/useNewChatSelection";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { uuidv4 } from "../../lib/uuid";
import { openNewMessageDraft } from "../../state/use-composer-drafts";

/** Opens the "New message" page, on what was left in it if anything was. */
export function useStartNewMessage(): () => void {
  const selectDetail = useSelectWorkspaceDetail();
  const { project, projects } = useNewChatProject(null);
  // With no machine connected, the message is written now and leaves later.
  const start = project ?? projects.find((candidate) => candidate.archivedAt == null) ?? null;
  const open = async () => {
    if (start === null) {
      // The project picker says what is missing, and adds one.
      rootNavigationRef.navigate("NewTaskProject", {});
      return;
    }
    const draftId = await openNewMessageDraft({
      environmentId: start.environmentId,
      projectId: start.id,
    });
    selectDetail({ name: "Thread", params: { draft: { requestId: uuidv4(), draftId } } });
  };
  return () => {
    if (rootNavigationRef.isReady()) void open();
  };
}
