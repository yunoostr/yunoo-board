import { useState } from "react";

/** How many rows a page's list holds in all, and in each of its places. */
export interface ListCounts {
  readonly places: Readonly<Record<string, number>>;
  /** The host holds rows that were not loaded. */
  readonly more: boolean;
}

/**
 * The counts of the whole list, kept while the page is narrowed to one place: the narrowed list
 * no longer knows the others. Another set of filters, named by `key`, starts over.
 */
export function useHeldCounts(key: string, whole: ListCounts | null): ListCounts | null {
  const [held, setHeld] = useState<{ readonly key: string; readonly counts: ListCounts } | null>(
    null,
  );
  if (whole === null) return held?.key === key ? held.counts : null;
  if (held?.key !== key || JSON.stringify(held.counts) !== JSON.stringify(whole)) {
    setHeld({ key, counts: whole });
  }
  return whole;
}

/** What a place shows after its name, or nothing while it is not known. */
export const countLabel = (counts: ListCounts | null, place: string): string | undefined =>
  counts === null ? undefined : `${counts.places[place] ?? 0}${counts.more ? "+" : ""}`;
