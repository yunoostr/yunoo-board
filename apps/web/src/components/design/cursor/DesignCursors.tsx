import { useEffect, useRef } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";

import { BotCursor } from "./BotCursor";
import { measureElement, spotOf } from "./cursorSpots";
import { type DesignBot, useDesignBots } from "./DesignBots";
import { HandDrawing, INK } from "./HandDrawing";

/**
 * The hands of the bots at work on the page. It sits in the canvas's layer of screen pixels, whose
 * origin is the page's own, and reads its `--design-zoom`.
 */
export function DesignCursors() {
  const { bots, shownPageId } = useDesignBots();
  const isStill = useMediaQuery("(prefers-reduced-motion: reduce)");
  return bots
    .filter(({ pageId }) => pageId === shownPageId)
    .map((bot) => <DesignCursor key={`${bot.threadId} ${isStill}`} bot={bot} isStill={isStill} />);
}

function DesignCursor({ bot, isStill }: { readonly bot: DesignBot; readonly isStill: boolean }) {
  const { elements, removed, camera } = useDesignBots();
  const origin = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const cursor = useRef<BotCursor | null>(null);
  const shown = useRef<Pick<DesignBot, "count" | "elementId"> | null>(null);
  const { count, elementId, hand } = bot;

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds what animates the hand outside React while it is on screen
  useEffect(() => {
    if (root.current === null) return;
    const made = new BotCursor(root.current, isStill);
    cursor.current = made;
    return () => made.dispose();
  }, [isStill]);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the hand on the element, whose place is measured on the drawn page
  useEffect(() => {
    if (camera === null) return;
    const place = () => {
      const view = camera.get();
      if (view === null || origin.current === null || camera.isMoving()) return true;
      const canvas = origin.current.closest('[role="application"], [data-design-mini]');
      const measured =
        canvas === null
          ? null
          : measureElement(canvas, origin.current.getBoundingClientRect(), view.zoom, elementId);
      const spot = spotOf(elements.has(elementId) ? elements : removed, elementId, hand, measured);
      if (shown.current?.count !== count) {
        cursor.current?.show(hand, spot, shown.current?.elementId === elementId);
        shown.current = { count, elementId };
      } else if (spot !== null) {
        cursor.current?.follow(spot);
      }
      return measured !== null;
    };
    // What has just come in is drawn a frame later.
    const retry = place() ? null : requestAnimationFrame(place);
    const unsubscribe = camera.subscribe(place);
    return () => {
      unsubscribe();
      if (retry !== null) cancelAnimationFrame(retry);
    };
  }, [camera, elements, removed, elementId, hand, count]);

  return (
    <>
      <div ref={origin} className="absolute top-0 left-0" />
      <div
        ref={root}
        aria-hidden
        hidden
        data-design-cursor={bot.threadId}
        className="pointer-events-none absolute top-0 left-0 will-change-transform"
      >
        <HandDrawing hand="point" color={bot.color} animated />
        <span
          data-hand-label
          className="absolute top-0 left-0 block h-5 max-w-40 truncate rounded-full px-2 font-semibold text-xs leading-5 shadow-xs"
          style={{ background: bot.color, color: INK }}
        >
          {bot.name}
        </span>
      </div>
    </>
  );
}
