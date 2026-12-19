import { WS_METHODS } from "@yunoo/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/**
 * @public The phone tells each environment it is paired with where to send its notifications;
 * the mobile app's push registration calls these.
 */
export function createPushEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    register: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:push:register",
      tag: WS_METHODS.pushRegister,
    }),
    unregister: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:push:unregister",
      tag: WS_METHODS.pushUnregister,
    }),
    setKinds: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:push:set-kinds",
      tag: WS_METHODS.pushSetKinds,
    }),
  };
}
