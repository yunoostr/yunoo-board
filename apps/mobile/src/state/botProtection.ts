import { createBotProtectionEnvironmentAtoms } from "@yunoo/client-runtime/state/botProtection";

import { connectionAtomRuntime } from "../connection/runtime";

export const botProtectionEnvironment = createBotProtectionEnvironmentAtoms(connectionAtomRuntime);
