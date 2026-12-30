import { useEffect, useRef } from "react";
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
} from "react-native";

import { isRead, isTooFast, NOTHING_SEEN, readOnBy, seeMore } from "./reading";

/** A sheet that opens or a text just laid out has stopped moving by then. */
const SETTLE_MS = 400;

/** Follows a text alone at the top of a page that scrolls, by the same rule as in a conversation. */
export function usePageReading(onRead: () => void) {
  const scroller = useRef<ScrollViewInstance>(null);
  const place = useRef({ height: 0, room: 0, scroll: 0, at: 0 });
  const seen = useRef(NOTHING_SEEN);
  const drawing = useRef(0);
  const settledAt = useRef(Number.POSITIVE_INFINITY);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const view = () => {
    const { height, room, scroll } = place.current;
    return { height, room, below: Math.max(0, height - scroll - room) };
  };
  const look = () => {
    if (drawing.current > 0 || performance.now() < settledAt.current) return;
    seen.current = seeMore(seen.current, view());
    if (isRead(seen.current)) onRead();
  };
  const settle = () => {
    settledAt.current = performance.now() + SETTLE_MS;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(look, SETTLE_MS + 1);
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- clears the pending look when the page closes
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  return {
    scroll: {
      ref: scroller,
      scrollEventThrottle: 16,
      onLayout: (event: LayoutChangeEvent) => {
        place.current.room = event.nativeEvent.layout.height;
        settle();
      },
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const scroll = Math.max(0, event.nativeEvent.contentOffset.y);
        const at = performance.now();
        const from = place.current;
        place.current = { ...from, scroll, at };
        if (isTooFast(scroll - from.scroll, at - from.at, from.room)) settle();
        else look();
      },
    },
    onTextLayout: (event: LayoutChangeEvent) => {
      place.current.height = event.nativeEvent.layout.height;
      settle();
    },
    onDrawing: () => {
      drawing.current += 1;
      seen.current = NOTHING_SEEN;
      return () => {
        drawing.current -= 1;
        settle();
      };
    },
    readOn: () => {
      const { scroll } = place.current;
      scroller.current?.scrollTo({
        y: Math.max(0, scroll + readOnBy(seen.current, view())),
        animated: true,
      });
    },
  };
}
