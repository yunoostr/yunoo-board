import { createThreadDeletionCopies } from "@yunoo/client-runtime/state/thread-deletion";
import { AuthSourceControlWriteScope } from "@yunoo/contracts";

import { appAtomRegistry } from "./atom-registry";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { readEnvironmentScope } from "./session";

export const threadDeletionCopies = createThreadDeletionCopies({
  registry: appAtomRegistry,
  serverConfigsAtom: environmentServerConfigsAtom,
  threadWorkingCopies: serverEnvironment.threadWorkingCopies,
  deleteWorkingCopies: serverEnvironment.deleteWorkingCopies,
  canDelete: (environmentId) => readEnvironmentScope(environmentId, AuthSourceControlWriteScope),
});
