import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";

import { connectionAtomRuntime } from "../connection/runtime";

export const botEnvironment = createBotEnvironmentAtoms(connectionAtomRuntime);
