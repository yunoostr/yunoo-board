/**
 * What a press on one row of the list selects. Null is everything: the first press on a row then
 * keeps only that one, and the next ones add or remove. Nothing left, or everything, is null.
 */
export function pressSelection<Item>(
  selected: ReadonlySet<Item> | null,
  item: Item,
  all: readonly Item[],
): ReadonlySet<Item> | null {
  if (selected === null) return all.length === 1 ? null : new Set([item]);
  const next = new Set(all.filter((entry) => selected.has(entry) !== (entry === item)));
  return next.size === 0 || next.size === all.length ? null : next;
}
