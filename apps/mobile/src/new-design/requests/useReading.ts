import type { LegendListRef } from "@legendapp/list/react-native";
import { type RefObject, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import { nextReading, type Reading, type ReadingView, readOnBy } from "./reading";

/** A request whose text has to be read before it can be allowed. */
export interface ReadingTarget {
  /** Changes with the text: another text starts unread. */
  readonly id: string;
  /** The row of the conversation it starts at. Left out for a text in the footer. */
  readonly startsAt?: (list: ReturnType<LegendListRef["getState"]>) => number | null;
}

/**
 * Follows the conversation to know how much of a request has been on screen. The text ends where
 * the conversation ends, so its end is on screen when nothing is left to scroll.
 */
export function useReading(props: {
  readonly target: ReadingTarget | null;
  readonly listRef: RefObject<LegendListRef | null>;
  /** What the header covers at the top. */
  readonly topInset: number;
  /** What the answers and the message field cover at the bottom. */
  readonly bottomInset: SharedValue<number>;
}) {
  const { target, listRef } = props;
  const id = target?.id ?? null;
  const [state, setState] = useState<{ readonly id: string | null; readonly reading: Reading }>({
    id: null,
    reading: "unread",
  });
  const reading = state.id === id ? state.reading : "unread";
  const height = useRef<{ readonly id: string; readonly points: number } | null>(null);
  const placed = useRef<string | null>(null);

  const view = (): ReadingView | null => {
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
    };
  };

  const scrollBy = (points: number, animated: boolean) => {
    const list = listRef.current;
    if (!list || Math.abs(points) < 1) return;
    void list.scrollToOffset({ offset: list.getState().scroll + points, animated });
  };

  /** Call it whenever the conversation or the text moves. */
  const look = () => {
    const now = view();
    if (now === null || id === null || now.height <= 0) return;
    const next = nextReading(reading, now);
    if (next !== reading) setState({ id, reading: next });
    // Someone at the end of the conversation when a long text comes is shown its beginning. The
    // others stay on what they are reading.
    if (next === "unread" && now.below <= 1 && placed.current !== id) {
      placed.current = id;
      scrollBy(readOnBy("unread", now), false);
    }
  };

  return {
    /** All of it was on screen, from its beginning to its end. */
    read: reading === "read",
    look,
    readOn: () => {
      const now = view();
      if (now !== null) scrollBy(readOnBy(reading, now), true);
    },
    onTextLayout: (event: LayoutChangeEvent) => {
      if (id === null) return;
      height.current = { id, points: event.nativeEvent.layout.height };
      // The list counts the new height of its footer after this event.
      requestAnimationFrame(look);
    },
  };
}
