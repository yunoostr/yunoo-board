// How the starts kept during a pause go once the automation is on again: a few at a time, and
// never for good when each one makes another.

/** Starts in an hour past which an automation that writes, or has a bot, pauses: it may loop. */
export const STARTS_PER_HOUR = 20;
/** How many of them have to have come within that hour too: a wait can make a few go together. */
export const CAME_PER_HOUR = 15;
const HOUR_MS = 3_600_000;

/** Kept starts let go together: how many, and how many too many came behind since the click. */
export interface Batch {
  readonly size: number;
  readonly few: number;
}

/**
 * What came behind a batch while it went, let go in its turn without asking again; null when a
 * person has to say so. Half as many at most, it is catching up. What comes past that half is let
 * through too, twenty in all: a loop makes as many as it starts, so it uses them up.
 */
export const nextBatch = (batch: Batch, waiting: number): Batch | null => {
  const tooMany = waiting - Math.floor(batch.size / 2);
  if (tooMany <= 0) return { size: waiting, few: batch.few };
  const few = batch.few + tooMany;
  return few <= STARTS_PER_HOUR ? { size: waiting, few } : null;
};

/** When the last of `waiting` starts can go, given when those of the last hour did. */
export const lastStartAt = (
  startedAt: ReadonlyArray<number>,
  waiting: number,
  now: number,
): number => {
  const latest = startedAt.toSorted((left, right) => left - right).slice(-STARTS_PER_HOUR);
  let last = now;
  for (let left = waiting; left > 0; left -= 1) {
    const freed = latest.length < STARTS_PER_HOUR ? undefined : latest.shift();
    last = freed === undefined ? now : Math.max(now, freed + HOUR_MS);
    latest.push(last);
  }
  return last;
};
