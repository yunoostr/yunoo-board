import { createComposioEnvironmentAtoms } from "@yunoo/client-runtime/state/composio";

import { connectionAtomRuntime } from "../connection/runtime";

export const composioEnvironment = createComposioEnvironmentAtoms(connectionAtomRuntime);
