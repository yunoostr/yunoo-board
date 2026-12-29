import type { EnvironmentId } from "@yunoo/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";

/** Moves when this client changes an environment's Composio key: its apps are then read again. */
export const composioKeyRevision = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(0).pipe(
    Atom.keepAlive,
    Atom.withLabel(`environment-data:composio:key-revision:${environmentId}`),
  ),
);

export const bumpComposioKeyRevision = (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
) => registry.update(composioKeyRevision(environmentId), (revision) => revision + 1);
