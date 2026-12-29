import { createReplyFileLocationAtomFamily } from "@yunoo/client-runtime/state/reply-files";
import { agentWorkingDirectories } from "@yunoo/client-runtime/workspace-basename-lookup";

import { connectionAtomRuntime } from "../connection/runtime";
import { assetEnvironment } from "./assets";
import { readProjects, readThreadShell, readThreadTurnItems } from "./entities";

export const replyFileLocationAtom = createReplyFileLocationAtomFamily(connectionAtomRuntime, {
  limited: assetEnvironment.limited,
  searchedFolders: (environmentId, { threadId, cwd, reply }) => {
    const threadRef = { environmentId, threadId };
    const projectId = readThreadShell(threadRef)?.projectId;
    return {
      otherProjectRoots: readProjects().flatMap((project) =>
        project.environmentId === environmentId &&
        project.id !== projectId &&
        project.workspaceRoot !== cwd
          ? [project.workspaceRoot]
          : [],
      ),
      agentDirectories: () =>
        reply === null ? [] : agentWorkingDirectories(readThreadTurnItems(threadRef), reply),
    };
  },
});
