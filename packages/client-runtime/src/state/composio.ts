import { type EnvironmentId, WS_METHODS } from "@yunoo/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { currentSession, subscribe } from "../rpc/client.ts";
import { bumpComposioKeyRevision } from "./composioKeyRevision.ts";
import {
  createEnvironmentCommand,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

// The server answers from what it holds, without asking Composio.
const READ_TIMEOUT = Duration.seconds(10);

/**
 * When the key in use was saved, null without one; fails at once while not connected. Read right
 * after a canceled save, the server answers once that save is done or given up.
 */
const readKeySavedAt = currentSession().pipe(
  Effect.andThen(subscribe(WS_METHODS.composioStatus, {}).pipe(Stream.runHead)),
  Effect.flatMap(Effect.fromOption),
  Effect.map((status) => status.keySavedAt),
  Effect.timeout(READ_TIMEOUT),
);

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
    keySavedAt: createEnvironmentCommand(runtime, {
      label: "environment-data:composio:key-saved-at",
      execute: (_input: {}) => readKeySavedAt,
    }),
    /** The same, once a save was canceled: it may have gone through, so the apps are read again. */
    keySavedAtAfterCancel: createEnvironmentCommand(runtime, {
      label: "environment-data:composio:key-saved-at-after-cancel",
      execute: (_input: {}, registry, environmentId) =>
        readKeySavedAt.pipe(Effect.ensuring(changed({ environmentId }, registry))),
    }),
    disconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:composio:disconnect",
      tag: WS_METHODS.composioDisconnect,
      onSuccess: changed,
    }),
  };
}
