import { useEffect, useState } from "react";

/** A finger already on its way when rows move lands on another one. */
const LANDING_MS = 400;

/** Whether an answer that came late has just moved the rows already listed for `query`. */
export function useRowsJustMoved(query: string | null, ids: ReadonlyArray<string>): boolean {
  const rows = ids.map((id) => `${id}\n`).join("");
  const [seen, setSeen] = useState({ query, rows, moves: 0 });
  const [settled, setSettled] = useState(0);
  if (seen.query !== query || seen.rows !== rows) {
    const hasMoved = !rows.startsWith(seen.rows);
    setSeen({
      query,
      rows,
      moves: seen.query === query ? seen.moves + (hasMoved ? 1 : 0) : settled,
    });
  }
  const { moves } = seen;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- timer that ends the move, from its last one
  useEffect(() => {
    if (moves === settled) return;
    const timer = setTimeout(() => setSettled(moves), LANDING_MS);
    return () => clearTimeout(timer);
  }, [moves, settled]);
  return moves !== settled;
}
