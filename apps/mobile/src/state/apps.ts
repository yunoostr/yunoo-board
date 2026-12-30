import { createAppEnvironmentAtoms } from "@yunoo/client-runtime/state/apps";

import { connectionAtomRuntime } from "../connection/runtime";

export const appEnvironment = createAppEnvironmentAtoms(connectionAtomRuntime);
