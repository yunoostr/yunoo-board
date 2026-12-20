import { createPushEnvironmentAtoms } from "@yunoo/client-runtime/state/push";

import { connectionAtomRuntime } from "../connection/runtime";

export const pushEnvironment = createPushEnvironmentAtoms(connectionAtomRuntime);
