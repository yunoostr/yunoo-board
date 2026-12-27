import { deadlineAfter } from "@yunoo/client-runtime/clock";
import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";
import type { EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";

import { useDeadlinePassed } from "./useDeadline";

const DISCONNECT_DELAY_MS = 20_000;
const RECONNECT_GRACE_MS = 2_000;

export function useEnvironmentDisconnectDelay(unavailableEnvironmentId: EnvironmentId | null) {
  return useEnvironmentStateHeldFor(unavailableEnvironmentId, DISCONNECT_DELAY_MS);
}

/**
 * Whether to say that a machine is out of reach: at once, or after a short grace while it
 * reconnects. Each reconnection gets its own, a later one to the same machine too.
 */
export function useEnvironmentOutOfReach(
  environmentId: EnvironmentId | null,
  phase: EnvironmentConnectionPhase,
) {
  const isReconnecting = phase === "connecting" || phase === "reconnecting";
  const graceElapsed = useEnvironmentStateHeldFor(
    isReconnecting ? environmentId : null,
    RECONNECT_GRACE_MS,
  );
  return phase !== "connected" && (!isReconnecting || graceElapsed);
}

/**
 * Whether `environmentId` has stayed the same non-null value for `delayMs`. Every change starts a
 * new delay, so leaving and returning to an id restarts it.
 */
function useEnvironmentStateHeldFor(environmentId: EnvironmentId | null, delayMs: number) {
  const [held, setHeld] = useState(() => ({
    environmentId,
    deadline: deadlineAfter(delayMs),
  }));
  if (held.environmentId !== environmentId) {
    setHeld({ environmentId, deadline: deadlineAfter(delayMs) });
  }
  const elapsed = useDeadlinePassed(held.environmentId === null ? null : held.deadline);
  return environmentId !== null && held.environmentId === environmentId && elapsed;
}
