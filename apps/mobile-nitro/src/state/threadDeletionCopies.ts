import { createThreadDeletionCopies } from "@yunoo/client-runtime/state/thread-deletion";
import { AuthSourceControlWriteScope } from "@yunoo/contracts";

import { appAtomRegistry } from "./registry.ts";
import { readEnvironmentScope, serverEnvironment } from "./server.ts";
import { environmentServerConfigsAtom } from "./threadList.ts";

export const threadDeletionCopies = createThreadDeletionCopies({
  registry: appAtomRegistry,
  serverConfigsAtom: environmentServerConfigsAtom,
  threadWorkingCopies: serverEnvironment.threadWorkingCopies,
  deleteWorkingCopies: serverEnvironment.deleteWorkingCopies,
  canDelete: (environmentId) => readEnvironmentScope(environmentId, AuthSourceControlWriteScope),
});
