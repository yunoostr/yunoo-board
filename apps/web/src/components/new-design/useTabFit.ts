import { useLayoutEffect, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { observeResize } from "../../lib/observeResize";
import { fitTabs } from "./threadTabs.logic";

export const MAX_TAB_WIDTH = 200;
/** A tab without its title: the borders, the padding, the icon and the gap after it. */
const TAB_CHROME = 38;

interface RowMetrics {
  readonly available: number;
  readonly font: string;
  readonly letterSpacing: string;
  /** Goes up when a font has loaded: the same titles then measure differently. */
  readonly fonts: number;
}

let canvas: CanvasRenderingContext2D | null = null;

function measureTab(title: string, row: RowMetrics): number {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (canvas === null) return MAX_TAB_WIDTH;
  canvas.font = row.font;
  if ("letterSpacing" in canvas) canvas.letterSpacing = row.letterSpacing;
  return Math.min(MAX_TAB_WIDTH, Math.ceil(canvas.measureText(title).width) + 1 + TAB_CHROME);
}

/**
 * Which tabs fit in the row, and how wide each one is. A width holds until the user does something
 * or the set of tabs changes, so a title that changes by itself never moves the other tabs.
 */
export function useTabFit(input: {
  readonly tabs: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  /** The open thread's tab, if it has one. */
  readonly openId: string | null;
  /** The tab whose title is being written. */
  readonly editedId: string | null;
  /** Tabs with no other way to reach them: they show while there is room for them. */
  readonly keptIds: ReadonlyArray<string>;
  /** The last tab the user renamed: it takes the width of its new title. */
  readonly renamedId: string | null;
  /** What stands after the tabs in the row. */
  readonly reserved: number;
}) {
  const { tabs, openId, editedId, keptIds, renamedId, reserved } = input;
  const rowRef = useRef<HTMLDivElement>(null);
  const [row, setRow] = useState<RowMetrics | null>(null);
  const interfaceFont = useClientSettings((settings) => settings.fontFamilySans);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reads the row's width and font from the DOM, again when either changes
  useLayoutEffect(() => {
    const element = rowRef.current;
    if (element === null) return;
    const read = (fonts: number) => {
      const style = getComputedStyle(element);
      return {
        available: element.clientWidth,
        font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
        letterSpacing: style.letterSpacing === "normal" ? "0px" : style.letterSpacing,
        fonts,
      };
    };
    setRow((current) => read(current?.fonts ?? 0));
    const onFonts = () => setRow((current) => read((current?.fonts ?? 0) + 1));
    document.fonts.addEventListener("loadingdone", onFonts);
    const stopObserving = observeResize(element, () =>
      setRow((current) => read(current?.fonts ?? 0)),
    );
    return () => {
      document.fonts.removeEventListener("loadingdone", onFonts);
      stopObserving();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- another interface font changes the row's style without resizing it
  }, [interfaceFont]);

  const ids = tabs.map((tab) => tab.id);
  const key = JSON.stringify([ids, openId, tabs.find((tab) => tab.id === renamedId)?.title, row]);
  const [held, setHeld] = useState<{
    readonly key: string;
    readonly widths: ReadonlyMap<string, number>;
  }>({ key: "", widths: new Map() });
  let { widths } = held;
  if (held.key !== key && row !== null) {
    widths = new Map(tabs.map((tab) => [tab.id, measureTab(tab.title, row)]));
    setHeld({ key, widths });
  }

  // The last tab brought out of the "⌄" list. It stays in the row when another tab is chosen.
  const [guestId, setGuestId] = useState<string | null>(null);
  const available = (row?.available ?? 0) - reserved;
  if (
    row !== null &&
    openId !== null &&
    openId !== guestId &&
    ids.includes(openId) &&
    !fitTabs({ ids, widths, available, keep: [] }).includes(openId)
  ) {
    setGuestId(openId);
  }
  const keep = [openId, editedId, ...keptIds, guestId].filter((id) => id !== null);
  return {
    rowRef,
    widths,
    shownIds: row === null ? [] : fitTabs({ ids, widths, available, keep }),
  };
}
