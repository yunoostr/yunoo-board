import { useState } from "react";

import { isElectron } from "../../env";
import ThreadSidebar from "../Sidebar";
import { HistoryNavigationButton } from "../sidebar/SidebarChrome";
import type { SidebarRouteReveal } from "../sidebar/routeReveal";

/**
 * The place of the bot bar, in the panel beside the icon column. It stays mounted while the panel
 * is folded or covered: its shortcuts, such as the jumps between threads, work everywhere.
 */
export function BotBar() {
  const [routeReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));
  return <ThreadSidebar routeReveal={routeReveal} />;
}

/** The bar's own buttons, in the top row above it and before the one that folds it. */
export function BotBarActions() {
  if (!isElectron) return null;
  return (
    <>
      <HistoryNavigationButton direction="back" />
      <HistoryNavigationButton direction="forward" />
    </>
  );
}
