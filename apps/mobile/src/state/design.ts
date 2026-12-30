import { createDesignEnvironmentAtoms } from "@yunoo/client-runtime/state/design";

import { connectionAtomRuntime } from "../connection/runtime";

export const designEnvironment = createDesignEnvironmentAtoms(connectionAtomRuntime, {
  keepOnDevice: true,
});
