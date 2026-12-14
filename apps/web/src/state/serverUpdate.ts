import type { EnvironmentId } from "@yunoo/contracts";
import {
  createServerUpdateCommand,
  describeServerUpdate,
} from "@yunoo/client-runtime/state/serverUpdate";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";

/** Succeeds only when the server has the update route and lets this device use it. */
export const serverUpdateStatusAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom(describeServerUpdate(environmentId))
    .pipe(Atom.setIdleTTL(60_000), Atom.withLabel(`web-server-update-status:${environmentId}`)),
);

export const updateServer = createServerUpdateCommand(connectionAtomRuntime);
