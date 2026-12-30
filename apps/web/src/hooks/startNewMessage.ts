import { selectProjectGroupingSettings } from "@yunoo/client-runtime/state/project-grouping";

import { openCommandPalette } from "../commandPaletteBus";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects } from "../state/entities";
import { defaultProjectFallbackReadyAtom } from "../state/projects";
import { readIsProjectInSpace } from "../state/spaces";
import { useUiStateStore } from "../uiStateStore";
import {
  type NewThreadHandler,
  readLastUsedProjectKey,
  resolveDefaultProjectRef,
} from "./useHandleNewThread";
import { scratchProjectActionsNow } from "./useScratchProject";
import { getClientSettings } from "./useSettings";

/**
 * The new design's "New thread": opens the page to write in without asking for a project first. It
 * starts on the last project used, and the page has the button that changes it.
 */
export async function startNewMessage(handleNewThread: NewThreadHandler): Promise<void> {
  const projects = readProjects().filter((project) => project.archivedAt == null);
  const isInSpace = readIsProjectInSpace();
  const ofSpace = projects.filter(({ environmentId, id }) =>
    isInSpace({ environmentId, projectId: id }),
  );
  const lastUsedKey = readLastUsedProjectKey();
  const isReady = appAtomRegistry.get(defaultProjectFallbackReadyAtom(lastUsedKey));
  const projectRef = resolveDefaultProjectRef(
    // A space that uses no project yet starts from any of them.
    ofSpace.length > 0 ? ofSpace : projects,
    useUiStateStore.getState().projectOrder,
    lastUsedKey,
    isReady,
    selectProjectGroupingSettings(getClientSettings()),
  );
  if (projectRef !== null) {
    await handleNewThread(projectRef);
    return;
  }
  const scratch = scratchProjectActionsNow(handleNewThread);
  // While the last project's machine still loads, "No project" would be the wrong guess.
  const environmentId = isReady ? scratch.scratchEnvironmentId(null) : null;
  if (environmentId === null) openCommandPalette({ open: "new-thread-in" });
  else await scratch.startScratchThread(environmentId);
}
