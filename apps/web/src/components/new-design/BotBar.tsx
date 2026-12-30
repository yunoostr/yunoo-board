import { useState, type ComponentProps, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { SquarePenIcon } from "lucide-react";
import { useGT } from "gt-react";
import { create } from "zustand";

import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import ThreadSidebar from "../Sidebar";
import { HistoryNavigationButton } from "../sidebar/SidebarChrome";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import type { SidebarRouteReveal } from "../sidebar/routeReveal";
import { useSidebar, useSidebarMobile } from "../ui/sidebar";
import { BotBarList, NewBotRow } from "./BotBarList";

/** Where the top row holds the bar's "New thread", which only the sidebar knows how to start. */
const useNewThreadPlace = create<{ readonly place: HTMLElement | null }>()(() => ({ place: null }));
const setNewThreadPlace = (place: HTMLElement | null) => useNewThreadPlace.setState({ place });

/** "New thread", in the top row; a small window has no top row above the bar and shows it inside. */
function BotBarHeader(props: {
  readonly tooltip: string;
  readonly disabled: boolean;
  readonly onNewThread: (event: ReactMouseEvent) => void;
}) {
  const gt = useGT();
  const place = useNewThreadPlace((state) => state.place);
  const { isMobile } = useSidebarMobile();
  const button = (
    <SidebarHeaderIconButton
      label={gt`New thread`}
      tooltip={props.tooltip}
      disabled={props.disabled}
      onClick={props.onNewThread}
    >
      <SquarePenIcon />
    </SidebarHeaderIconButton>
  );
  if (isMobile) return <div className="flex shrink-0 justify-end px-2">{button}</div>;
  return place === null ? null : createPortal(button, place);
}

const BAR = { Header: BotBarHeader, List: BotBarList, Footer: NewBotRow } satisfies ComponentProps<
  typeof ThreadSidebar
>["botBar"];

/**
 * The place of the bot bar, in the panel beside the icon column. It stays mounted while the panel
 * is folded or covered: its shortcuts, such as the jumps between threads, work everywhere.
 */
export function BotBar() {
  const [routeReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));
  return <ThreadSidebar routeReveal={routeReveal} botBar={BAR} />;
}

/** The bar's own buttons, in the top row above it and before the one that folds it. */
export function BotBarActions() {
  const { state } = useSidebar();
  const showsBots = useClientSettings((settings) => settings.sidebarMode === "bots");
  return (
    <>
      {isElectron ? (
        <>
          <HistoryNavigationButton direction="back" />
          <HistoryNavigationButton direction="forward" />
        </>
      ) : null}
      {showsBots && state === "expanded" ? (
        <span ref={setNewThreadPlace} className="flex items-center" />
      ) : null}
    </>
  );
}
