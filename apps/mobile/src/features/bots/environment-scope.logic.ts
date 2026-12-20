import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";

export interface ConnectionTally {
  readonly connected: number;
  readonly total: number;
}

export function connectionTally(
  environments: ReadonlyArray<{ readonly connectionState: EnvironmentConnectionPhase }>,
): ConnectionTally {
  return {
    connected: environments.filter((environment) => environment.connectionState === "connected")
      .length,
    total: environments.length,
  };
}

/** The choice and the count only help once several environments are linked. */
export const showsEnvironmentScope = (tally: ConnectionTally) => tally.total > 1;

export type EnvironmentRowStatus = "connected" | "connecting" | "unreachable" | "unsupported";

export function environmentRowStatus(
  phase: EnvironmentConnectionPhase,
  retrying: boolean,
): EnvironmentRowStatus {
  if (phase === "connected") return "connected";
  if (phase === "unsupported") return "unsupported";
  return retrying || phase === "connecting" ? "connecting" : "unreachable";
}
