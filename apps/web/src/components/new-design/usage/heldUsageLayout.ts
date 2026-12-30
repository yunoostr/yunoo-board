import { UsageProviderKind } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useEffect } from "react";

import { useLocalStorage } from "../../../hooks/useLocalStorage";

const Layout = Schema.Struct({
  accounts: Schema.Array(UsageProviderKind),
  limits: Schema.Number,
});
type Layout = typeof Layout.Type;

const FIRST_TIME: Layout = { accounts: [], limits: 2 };

/**
 * How many rows the page had last time, for the moment before the machines answer: the page then
 * opens at its final size. A null part is not known yet.
 */
export function useHeldUsageLayout({
  accounts,
  limits,
}: {
  readonly accounts: readonly UsageProviderKind[] | null;
  readonly limits: number | null;
}): Layout {
  const [held, setHeld] = useLocalStorage("yunoo:usage-layout", FIRST_TIME, Layout);
  const layout = { accounts: accounts ?? held.accounts, limits: limits ?? held.limits };
  const changed = layout.limits !== held.limits || layout.accounts.join() !== held.accounts.join();
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- remembers in this browser what the machines answered, for the next start
  useEffect(() => {
    if (changed) setHeld(layout);
  }, [changed, layout, setHeld]);
  return layout;
}
