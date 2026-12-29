import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";
import { createShownBotsAtomFamily } from "@yunoo/client-runtime/state/shown-bots";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";

export const botEnvironment = createBotEnvironmentAtoms(connectionAtomRuntime, {
  keepOnDevice: true,
});

const neverSignedOut = Atom.make(false);

/** One environment's bots: the ones this device kept until the server sends its own. */
export const shownBotsAtom = createShownBotsAtomFamily(
  connectionAtomRuntime,
  botEnvironment,
  // Every machine is paired: its connection reports a refusal.
  () => neverSignedOut,
);
