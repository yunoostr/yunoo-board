import type { LegendListRef } from "@legendapp/list/react-native";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { LayoutChangeEvent } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { useReading } from "./useReading";

const ROOM = 500;
/** A conversation that ends with a text of `height`, and `scroll` points of it above the screen. */
const list = { height: 0, scroll: 0, frozen: false };
const listRef = {
  current: {
    getState: () => ({
      scroll: list.scroll,
      scrollLength: ROOM,
      distanceFromEnd: list.height - list.scroll - ROOM,
    }),
    scrollToOffset: ({ offset }: { readonly offset: number }) => {
      if (!list.frozen) list.scroll = offset;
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
  list.frozen = false;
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

it("moves on at each press, and asks for a page of its own when nothing more comes", async () => {
  layOut(1_400);
  await wait(300);
  await scrollTo(0);
  await act(async () => reading.readOn());
  expect(list.scroll).toBeGreaterThan(0);
  await wait(1_300);
  expect(reading.stuck).toBe(false);

  list.frozen = true;
  // An impatient person does not wait for it.
  for (let press = 0; press < 4; press += 1) {
    await act(async () => reading.readOn());
    await wait(400);
  }
  expect(reading.stuck).toBe(true);
  expect(reading.read).toBe(false);

  await act(async () => reading.onLeftPage());
  expect(reading.stuck).toBe(false);
  expect(reading.read).toBe(false);
  await act(async () => reading.onReadOnPage());
  expect(reading.read).toBe(true);
});

it("sees that the conversation moved even when it did not say so", async () => {
  layOut(800);
  await wait(300);
  await act(async () => reading.readOn());
  await wait(1_300);
  expect(list.scroll).toBe(300);
  expect(reading.read).toBe(true);
  expect(reading.stuck).toBe(false);
});
