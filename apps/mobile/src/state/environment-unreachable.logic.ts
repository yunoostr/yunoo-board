import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";
import type { EnvironmentId } from "@yunoo/contracts";

/** `since` is null for a machine that has not answered once since the app opened. */
export type ConnectionTrack =
  | { readonly connected: true }
  | { readonly connected: false; readonly since: number | null };

export function trackConnections(
  previous: ReadonlyMap<EnvironmentId, ConnectionTrack>,
  phases: ReadonlyMap<EnvironmentId, EnvironmentConnectionPhase>,
  now: number,
): ReadonlyMap<EnvironmentId, ConnectionTrack> {
  const next = new Map<EnvironmentId, ConnectionTrack>();
  for (const [environmentId, phase] of phases) {
    const before = previous.get(environmentId);
    if (phase === "connected") next.set(environmentId, { connected: true });
    else if (before === undefined) next.set(environmentId, { connected: false, since: null });
    else next.set(environmentId, before.connected ? { connected: false, since: now } : before);
  }
  return next;
}
