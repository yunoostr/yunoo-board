import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";
import type { EnvironmentId } from "@yunoo/contracts";

import { MOBILE_LONG_BACKGROUND_AFTER_MS } from "../connection/app-state-wakeups";

/**
 * `since` is null for a machine that has not answered once since it was first seen, at `seenAt`.
 */
export type ConnectionTrack =
  | { readonly connected: true }
  | { readonly connected: false; readonly since: number | null; readonly seenAt: number };

export function trackConnections(
  previous: ReadonlyMap<EnvironmentId, ConnectionTrack>,
  phases: ReadonlyMap<EnvironmentId, EnvironmentConnectionPhase>,
  now: number,
): ReadonlyMap<EnvironmentId, ConnectionTrack> {
  const next = new Map<EnvironmentId, ConnectionTrack>();
  for (const [environmentId, phase] of phases) {
    // A switched-off environment is not trying to connect: its silence starts when it is switched on.
    if (phase === "available") continue;
    const before = previous.get(environmentId);
    if (phase === "connected") next.set(environmentId, { connected: true });
    else if (before === undefined)
      next.set(environmentId, { connected: false, since: null, seenAt: now });
    else
      next.set(
        environmentId,
        before.connected ? { connected: false, since: now, seenAt: now } : before,
      );
  }
  return next;
}

/**
 * How long a machine may stay silent before the app calls it disconnected: the length of a long
 * background, by which time the automatic reconnection has run and failed.
 */
export const RECONNECT_GRACE_MS = MOBILE_LONG_BACKGROUND_AFTER_MS;

/** Whether a machine still does not answer after the silent reconnection. */
export function environmentDisconnected(
  phase: EnvironmentConnectionPhase,
  track: ConnectionTrack | undefined,
  nowMs: number,
): boolean {
  if (phase === "connected" || phase === "unsupported") return false;
  if (track === undefined || track.connected) return false;
  return nowMs - (track.since ?? track.seenAt) >= RECONNECT_GRACE_MS;
}
