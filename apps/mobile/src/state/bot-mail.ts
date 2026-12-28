import { createBotMailEnvironmentAtoms } from "@yunoo/client-runtime/state/botMail";

import { connectionAtomRuntime } from "../connection/runtime";

export const botMailEnvironment = createBotMailEnvironmentAtoms(connectionAtomRuntime);
