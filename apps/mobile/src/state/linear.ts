import { createLinearWorkspaceEnvironmentAtoms } from "@yunoo/client-runtime/state/linear-workspace";

import { connectionAtomRuntime } from "../connection/runtime";

export const linearWorkspaceEnvironment =
  createLinearWorkspaceEnvironmentAtoms(connectionAtomRuntime);
