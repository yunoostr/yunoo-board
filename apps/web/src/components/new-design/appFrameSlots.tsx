import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  use,
  useLayoutEffect,
} from "react";
import { createPortal } from "react-dom";

import { HiddenThreadContext } from "../chat/backgroundThread";

/** The name one page gives its list. A new object each time, so a page only clears its own. */
export interface ListTitle {
  readonly title: string;
}

/** The new frame's places that a page fills from inside its own tree. Null until they mount. */
export interface AppFrameSlots {
  /** Above the panel, from its left edge: a thread's tabs, or a page's header. */
  readonly topRow: HTMLElement | null;
  /** The end of the top row: the open page's tools. */
  readonly tools: HTMLElement | null;
  /** The top row over Settings and Usage: the covered page keeps its own, out of sight. */
  readonly coverRow: HTMLElement | null;
  /** Everything under the top row beside the icon column: Settings and Usage cover it. */
  readonly page: HTMLElement | null;
  /** The bar's panel, while a page shows its own list there. */
  readonly list: HTMLElement | null;
  /** Names the open page above its list, which takes the bot bar's place. Null gives it back. */
  readonly setListTitle: Dispatch<SetStateAction<ListTitle | null>>;
}

export const AppFrameContext = createContext<AppFrameSlots | null>(null);

/** The new frame around this view, or null in the current design. */
export function useAppFrame() {
  return use(AppFrameContext);
}

/**
 * Whether Settings or Usage covers this thread in the new frame. What the thread draws over the
 * whole window (a sheet, the browser's page) would stay on top of them. The current design opens
 * them in a modal over the visible thread, above all of that.
 */
export function useCoveredByFramePage() {
  const framed = useAppFrame() !== null;
  const hidden = use(HiddenThreadContext);
  return framed && hidden;
}

/** One panel of the new frame. Phones have no frame around it. */
export const FRAME_PANEL_CLASS =
  "overflow-hidden bg-nd-panel md:rounded-nd-panel md:border md:border-nd-line";

/** Space between two stacked panels, in pixels: --nd-gap and the borders of the one above. */
export const FRAME_PANEL_GAP = 10;

/** A page that draws several panels itself, on the frame's canvas. */
export const FRAMED_PANELS_CLASS = "h-auto min-h-0 overflow-visible bg-transparent md:h-auto";

function FrameSlot({
  name,
  children,
}: {
  readonly name: "topRow" | "tools" | "list" | "coverRow";
  readonly children: ReactNode;
}) {
  const frame = useAppFrame();
  if (frame === null) return children;
  const slot = frame[name];
  return slot === null ? null : createPortal(children, slot);
}

/** Puts a page's header in the new frame's top row. In the current design it stays in place. */
export function FrameTopRow({ children }: { readonly children: ReactNode }) {
  return <FrameSlot name="topRow">{children}</FrameSlot>;
}

/** Puts a page's tools at the end of the new frame's top row. */
export function FrameTools({ children }: { readonly children: ReactNode }) {
  return <FrameSlot name="tools">{children}</FrameSlot>;
}

/** Puts the tabs and tools of Settings or Usage in the top row, after the page's name. */
export function FrameCoverRow({ children }: { readonly children: ReactNode }) {
  return <FrameSlot name="coverRow">{children}</FrameSlot>;
}

/** Puts a page's own list, such as its projects, in the bar's panel, under the page's title. */
export function FrameList({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const setListTitle = useAppFrame()?.setListTitle;
  // Before the first paint, so the bot bar never shows through a page that has its own list.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the frame is above the page that names itself
  useLayoutEffect(() => {
    const named = { title };
    setListTitle?.(named);
    // The next page can name its list before this one leaves.
    return () => setListTitle?.((current) => (current === named ? null : current));
  }, [setListTitle, title]);
  return <FrameSlot name="list">{children}</FrameSlot>;
}
