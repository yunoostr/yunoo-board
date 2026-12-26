// How long each start that is tried again and again has failed. In memory: a restart counts afresh.
import type { AutomationId } from "@yunoo/contracts";

/**
 * `refused`: turned down for what it is, by an engine there to take it. `failed`: any other
 * failure. `notRegistered`: no engine has its version.
 */
export type Failure = "refused" | "failed" | "notRegistered";

/** One go through the kept starts, once it is over. */
export interface Pass {
  endedAt?: number;
}

/** From one failed try up to, and not at, another moment. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

export interface FailingStart {
  readonly how: Failure;
  readonly since: number;
  /** Between two failed tries in a row only: what it waits for in between is no failure. */
  readonly failedFor: number;
  readonly triedAt: number;
  /** It waits for something else since that try. */
  readonly waited: boolean;
  readonly pass: Pass;
  /**
   * When it failed again though the engine took another run since the try before: the first and the
   * last time its own automation's was, and the last two times another one's was. A single time
   * proves nothing: an outage that ends just after a try gives one to a start that is fine.
   */
  readonly own: { readonly first: number; readonly last: number } | undefined;
  readonly others: ReadonlyArray<number>;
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
    /**
     * Notes a try that failed. Failing another way, it counts afresh. `between`: when a run taken
     * says that the engine worked between this try and the one before; once it waited, or long
     * after, only what followed that try in its pass does.
     */
    failed: (
      id: AutomationId,
      key: string,
      how: Failure,
      now: number,
      pass: Pass = {},
    ): FailingStart & { readonly between: Span | undefined } => {
      const starts = failing.get(id) ?? new Map<string, FailingStart>();
      const known = starts.get(key);
      const last = known?.how === how ? known : undefined;
      const apart = last === undefined ? 0 : now - last.triedAt;
      const inARow = last?.waited === false && apart <= APART_AT_MOST_MS;
      const noted: FailingStart = {
        how,
        since: last?.since ?? now,
        failedFor: (last?.failedFor ?? 0) + (inARow ? apart : 0),
        triedAt: now,
        waited: false,
        pass,
        own: last?.own,
        others: last?.others ?? [],
      };
      failing.set(id, starts.set(key, noted));
      if (last === undefined) return { ...noted, between: undefined };
      const to = inARow ? now : (last.pass.endedAt ?? last.triedAt - 1) + 1;
      return { ...noted, between: { from: last.triedAt, to } };
    },
    /** Notes whose run the engine took in `between`, and gives what is known since. */
    proved: (
      id: AutomationId,
      key: string,
      between: Span,
      by: { readonly own: boolean; readonly others: boolean },
    ): Pick<FailingStart, "own" | "others"> => {
      const starts = failing.get(id);
      const known = starts?.get(key);
      if (starts === undefined || known === undefined) return { own: undefined, others: [] };
      const { from } = between;
      const proved = {
        own: by.own ? { first: known.own?.first ?? from, last: from } : known.own,
        others: by.others ? [...known.others, from].slice(-2) : known.others,
      };
      starts.set(key, { ...known, ...proved });
      return proved;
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
