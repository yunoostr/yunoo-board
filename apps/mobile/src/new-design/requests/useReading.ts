import type { LegendListRef } from "@legendapp/list/react-native";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { LayoutChangeEvent } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import {
  isRead,
  isTooFast,
  NOTHING_SEEN,
  type ReadingView,
  readOnBy,
  type Seen,
  seeMore,
} from "./reading";

/** A request whose text has to be read before it can be allowed. */
export interface ReadingTarget {
  /** All that is shown of it, so that another text under the same request starts unread. */
  readonly id: string;
  /** The row of the conversation it starts at. Left out for a text in the footer. */
  readonly startsAt?: (list: ReturnType<LegendListRef["getState"]>) => number | null;
}

/** The list counts a new height some frames after the text got it. */
const SETTLE_MS = 120;

/** Reading on has moved the conversation by then, or never will. */
const STUCK_MS = 1_200;

/**
 * Follows the conversation to know how much of a request has been on screen. The text ends where
 * the conversation ends, so its end is on screen when nothing is left to scroll.
 */
export function useReading(props: {
  readonly target: ReadingTarget | null;
  readonly listRef: RefObject<LegendListRef | null>;
  /** What the header covers at the top. */
  readonly topInset: number;
  /** All that covers the bottom: the answers, the message field and the keyboard. */
  readonly bottomInset: Pick<SharedValue<number>, "get">;
}) {
  const { target, listRef } = props;
  const id = target?.id ?? null;
  const [readId, setReadId] = useState<string | null>(null);
  const [stuckId, setStuckId] = useState<string | null>(null);
  const height = useRef<{ readonly id: string; readonly points: number } | null>(null);
  const progress = useRef<{ readonly id: string; readonly seen: Seen } | null>(null);
  const last = useRef<{ readonly scroll: number; readonly at: number } | null>(null);
  const placed = useRef<string | null>(null);
  /** The texts of the request that are not all drawn yet. */
  const drawing = useRef(0);
  const settledAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stuckTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestLook = useRef<() => void>(() => {});
  const latestId = useRef(id);

  const view = (): (ReadingView & { readonly scroll: number }) | null => {
    const list = listRef.current?.getState();
    if (!list || target === null) return null;
    const bottom = props.bottomInset.get();
    const start = target.startsAt?.(list);
    if (start === null) return null;
    const points =
      start === undefined
        ? height.current?.id === target.id
          ? height.current.points
          : 0
        : list.scroll + list.scrollLength + list.distanceFromEnd - bottom - start;
    return {
      height: Number.isFinite(points) ? points : 0,
      room: list.scrollLength - props.topInset - bottom,
      below: Math.max(0, list.distanceFromEnd),
      scroll: list.scroll,
    };
  };

  const scrollBy = (points: number, animated: boolean) => {
    const list = listRef.current;
    if (!list || Math.abs(points) < 1) return;
    void list.scrollToOffset({ offset: list.getState().scroll + points, animated });
  };

  const seenSoFar = () =>
    progress.current !== null && progress.current.id === id ? progress.current.seen : NOTHING_SEEN;

  const lookLater = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => latestLook.current(), SETTLE_MS);
  };

  /** Call it whenever the conversation or the text moves. */
  const look = () => {
    const now = view();
    if (now === null || id === null || now.height <= 0) return;
    const at = performance.now();
    const from = last.current;
    last.current = { scroll: now.scroll, at };
    // Someone at the end of the conversation when a long text comes is shown its beginning. The
    // others stay on what they are reading.
    if (now.below <= 1 && placed.current !== id && seeMore(seenSoFar(), now).upTo === 0) {
      placed.current = id;
      scrollBy(readOnBy(NOTHING_SEEN, now), false);
      lookLater();
      return;
    }
    if (
      at < settledAt.current ||
      (from !== null && isTooFast(now.scroll - from.scroll, at - from.at, now.room))
    ) {
      lookLater();
      return;
    }
    // A block still to come moves what is under it: what is on screen counts once all is drawn.
    if (drawing.current > 0) return;
    const seen = seeMore(seenSoFar(), now);
    progress.current = { id, seen };
    if (isRead(seen)) setReadId(id);
  };

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- gives the timer that measures the native list what is asked now
  useLayoutEffect(() => {
    latestLook.current = look;
    latestId.current = id;
  }, [look, id]);
  const startLooking = useEffectEvent(lookLater);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the native list for a new text, which may come without moving it
  useEffect(() => {
    if (id !== null) startLooking();
  }, [id]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- clears the pending look when the thread closes
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      if (stuckTimer.current !== null) clearTimeout(stuckTimer.current);
    },
    [],
  );

  const settle = () => {
    settledAt.current = performance.now() + SETTLE_MS;
    lookLater();
  };

  return {
    /** All of it was on screen, from its beginning to its end. */
    read: id !== null && readId === id,
    look,
    readOn: () => {
      const now = view();
      const { upTo } = seenSoFar();
      if (now !== null) scrollBy(readOnBy(seenSoFar(), now), true);
      // Pressing again and again does not put this off.
      if (stuckTimer.current !== null) return;
      stuckTimer.current = setTimeout(() => {
        stuckTimer.current = null;
        if (id === null || latestId.current !== id) return;
        // The conversation may have moved without saying so.
        latestLook.current();
        const seen = progress.current?.id === id ? progress.current.seen : NOTHING_SEEN;
        if (!isRead(seen) && seen.upTo <= upTo) setStuckId(id);
      }, STUCK_MS);
    },
    /** Reading on showed nothing more: the text has to be read on a page of its own. */
    stuck: id !== null && stuckId === id,
    onLeftPage: () => setStuckId(null),
    /** All of it was on screen on that page. */
    onReadOnPage: () => setReadId(id),
    onTextLayout: (event: LayoutChangeEvent) => {
      if (id === null) return;
      height.current = { id, points: event.nativeEvent.layout.height };
      settle();
      requestAnimationFrame(look);
    },
    /** Keeps the request unread until what it returns is called: some of its text is not drawn. */
    onDrawing: () => {
      drawing.current += 1;
      progress.current = null;
      return () => {
        drawing.current -= 1;
        settle();
      };
    },
  };
}
