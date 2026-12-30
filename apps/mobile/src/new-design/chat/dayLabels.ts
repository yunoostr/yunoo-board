/** The day of `at` on this device, as a key that two moments of one day share. */
export function localDayOf(at: string | number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** The messages that open a day, by the id of their row, and when they were written. */
export function dayStarts(
  rows: ReadonlyArray<{ readonly id: string; readonly at: string | null }>,
): ReadonlyMap<string, string> {
  const starts = new Map<string, string>();
  let day: string | null = null;
  for (const { id, at } of rows) {
    if (at === null || !Number.isFinite(Date.parse(at))) continue;
    const next = localDayOf(at);
    if (next !== day) starts.set(id, at);
    day = next;
  }
  return starts;
}
