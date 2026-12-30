import type { LegendListRef } from "@legendapp/list/react-native";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { LayoutChangeEvent } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { useReading } from "./useReading";

const ROOM = 500;
/** A conversation that ends with a text of `height`, and `scroll` points of it above the screen. */
const list = { height: 0, scroll: 0 };
const listRef = {
  current: {
    getState: () => ({
      scroll: list.scroll,
      scrollLength: ROOM,
      distanceFromEnd: list.height - list.scroll - ROOM,
    }),
    scrollToOffset: ({ offset }: { readonly offset: number }) => {
      list.scroll = offset;
      return Promise.resolve();
    },
  } as LegendListRef,
};
const bottomInset = { get: () => 0 } as SharedValue<number>;

let reading: ReturnType<typeof useReading>;
let root: Root;
function Probe() {
  const now = useReading({ target: { id: "request" }, listRef, topInset: 0, bottomInset });
  return <Reader reading={now} />;
}
function Reader(props: { readonly reading: ReturnType<typeof useReading> }) {
  reading = props.reading;
  return null;
}
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
const layOut = (height: number) => {
  list.height = height;
  reading.onTextLayout({ nativeEvent: { layout: { height } } } as LayoutChangeEvent);
};
const scrollTo = async (scroll: number) => {
  list.scroll = scroll;
  await act(async () => reading.look());
  await wait(300);
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  list.scroll = 0;
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("counts nothing of a text that is still being drawn", async () => {
  // The first block, 600 high, and 200 of facts under it, that the second block will push down.
  const drawn = reading.onDrawing();
  layOut(800);
  await wait(130);
  await scrollTo(300);
  expect(reading.read).toBe(false);

  layOut(3_000);
  drawn();
  await wait(300);
  await scrollTo(700);
  // The second block starts at 600: reading goes on from there or above.
  await act(async () => reading.readOn());
  expect(list.scroll).toBeLessThanOrEqual(600);
  expect(reading.read).toBe(false);
});

it("reads a text page after page, not by a jump to its end", async () => {
  layOut(1_400);
  await wait(300);
  await scrollTo(900);
  expect(reading.read).toBe(false);
  await act(async () => reading.readOn());
  expect(list.scroll).toBe(375);
  await scrollTo(375);
  await scrollTo(800);
  expect(reading.read).toBe(false);
  await scrollTo(900);
  expect(reading.read).toBe(true);
});
