import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { createReplyFileLocationAtomFamily } from "@yunoo/client-runtime/state/reply-files";
import { agentWorkingDirectories } from "@yunoo/client-runtime/workspace-basename-lookup";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { assetEnvironment } from "./assets.ts";
import { appAtomRegistry } from "./registry.ts";
import {
  environmentProjects,
  environmentThreadDetails,
  environmentThreadShells,
} from "./threads.ts";

/** Looks for a file a reply hands over where its link would, once it is not at the written path. */
export const replyFileLocationAtom = createReplyFileLocationAtomFamily(connectionAtomRuntime, {
  limited: assetEnvironment.limited,
  searchedFolders: (environmentId, { threadId, cwd, reply }) => {
    const threadRef = scopeThreadRef(environmentId, threadId);
    const projectId = appAtomRegistry.get(
      environmentThreadShells.threadShellAtom(threadRef),
    )?.projectId;
    return {
      otherProjectRoots: appAtomRegistry
        .get(environmentProjects.projectsAtom)
        .flatMap((project) =>
          project.environmentId === environmentId &&
          project.id !== projectId &&
          project.workspaceRoot !== cwd
            ? [project.workspaceRoot]
            : [],
        ),
      agentDirectories: () =>
        reply === null
          ? []
          : agentWorkingDirectories(
              appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(threadRef))?.projection
                .visibleTurnItems ?? [],
              reply,
            ),
    };
  },
});
