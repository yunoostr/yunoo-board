import { type EnvironmentId, WS_METHODS } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { bumpComposioKeyRevision } from "./composioKeyRevision.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The Composio key of a server with the `composioKey` capability. */
export function createComposioEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const changed = (
    { environmentId }: { readonly environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
  ) => Effect.sync(() => bumpComposioKeyRevision(registry, environmentId));
  return {
    status: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:composio:status",
      tag: WS_METHODS.composioStatus,
      // Each visit asks Composio again: an account expires on its own.
      idleTtlMs: 0,
    }),
    setKey: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:composio:set-key",
      tag: WS_METHODS.composioSetKey,
      onSuccess: (target, registry, result) =>
        result._tag === "saved" ? changed(target, registry) : Effect.void,
    }),
    disconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:composio:disconnect",
      tag: WS_METHODS.composioDisconnect,
      onSuccess: changed,
    }),
  };
}
