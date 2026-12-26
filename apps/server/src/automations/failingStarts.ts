// How long each start that is tried again and again has failed. In memory: a restart counts afresh.
import type { AutomationId } from "@yunoo/contracts";

/**
 * `refused`: turned down for what it is, by an engine there to take it. `failed`: any other
 * failure. `notRegistered`: no engine has its version.
 */
export type Failure = "refused" | "failed" | "notRegistered";

export interface FailingStart {
  readonly how: Failure;
  readonly since: number;
  /** Between two failed tries in a row only: what it waits for in between is no failure. */
  readonly failedFor: number;
  readonly triedAt: number;
  /** It waits for something else since that try. */
  readonly waited: boolean;
}

/** Tries further apart say nothing of the time between them: paused, or the machine asleep. */
const APART_AT_MOST_MS = 10 * 60_000;

export const failingStarts = () => {
  const failing = new Map<AutomationId, Map<string, FailingStart>>();
  /** The automations already told that they could not start for an hour. */
  const told = new Set<AutomationId>();
  return {
    told,
    get: (id: AutomationId, key: string): FailingStart | undefined => failing.get(id)?.get(key),
    /** Notes a try that failed. Failing another way, it counts afresh. */
    failed: (id: AutomationId, key: string, how: Failure, now: number): FailingStart => {
      const starts = failing.get(id) ?? new Map<string, FailingStart>();
      const known = starts.get(key);
      const last = known?.how === how ? known : undefined;
      const apart = last === undefined || last.waited ? 0 : now - last.triedAt;
      const noted = {
        how,
        since: last?.since ?? now,
        failedFor: (last?.failedFor ?? 0) + (apart <= APART_AT_MOST_MS ? apart : 0),
        triedAt: now,
        waited: false,
      };
      failing.set(id, starts.set(key, noted));
      return noted;
    },
    /** Its starts wait for room or for their pace: until the next try, they do not fail. */
    waits: (id: AutomationId) => {
      const starts = failing.get(id);
      for (const [key, start] of starts ?? []) starts?.set(key, { ...start, waited: true });
    },
    forget: (id: AutomationId, key: string) => {
      failing.get(id)?.delete(key);
    },
    forgetAll: (id: AutomationId) => {
      failing.delete(id);
      told.delete(id);
    },
  };
};
