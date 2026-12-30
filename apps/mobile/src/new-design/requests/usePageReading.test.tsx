import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
} from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { usePageReading } from "./usePageReading";

const onRead = vi.fn();
let page: ReturnType<typeof usePageReading>;
let root: Root;
function Probe() {
  return <Reader page={usePageReading(onRead)} />;
}
function Reader(props: { readonly page: ReturnType<typeof usePageReading> }) {
  page = props.page;
  return null;
}
const wait = (ms: number) => vi.advanceTimersByTime(ms);
const layout = (height: number) =>
  ({ nativeEvent: { layout: { height } } }) as unknown as LayoutChangeEvent;
const scrollTo = (y: number) =>
  page.scroll.onScroll({
    nativeEvent: { contentOffset: { x: 0, y } },
  } as NativeSyntheticEvent<NativeScrollEvent>);

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  onRead.mockClear();
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  page.scroll.onLayout(layout(500));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("counts a short text as read once the page is still", () => {
  page.onTextLayout(layout(300));
  expect(onRead).not.toHaveBeenCalled();
  wait(500);
  expect(onRead).toHaveBeenCalledOnce();
});

it("counts a long text as read at its end, with nothing skipped", () => {
  page.onTextLayout(layout(1_400));
  wait(500);
  // Thrown to the end: the middle went by too fast, and "Read on" goes back to it.
  scrollTo(900);
  wait(500);
  expect(onRead).not.toHaveBeenCalled();
  const back = vi.fn<(to: { readonly y: number }) => void>();
  page.scroll.ref.current = { scrollTo: back } as unknown as ScrollViewInstance;
  page.readOn();
  expect(back.mock.lastCall![0].y).toBe(375);

  scrollTo(375);
  wait(500);
  scrollTo(800);
  wait(500);
  expect(onRead).not.toHaveBeenCalled();
  scrollTo(900);
  wait(500);
  expect(onRead).toHaveBeenCalled();
});

it("does not count lines thrown past on the way to the foot of the page", () => {
  page.onTextLayout(layout(995));
  wait(500);
  // The end of the scroll, 62 points past the text: the button and its margin.
  scrollTo(557);
  wait(500);
  expect(onRead).not.toHaveBeenCalled();
  const back = vi.fn<(to: { readonly y: number }) => void>();
  page.scroll.ref.current = { scrollTo: back } as unknown as ScrollViewInstance;
  page.readOn();
  expect(back.mock.lastCall![0].y).toBe(375);
  scrollTo(375);
  wait(500);
  page.readOn();
  expect(back.mock.lastCall![0].y).toBe(495);
  scrollTo(495);
  wait(500);
  expect(onRead).toHaveBeenCalled();
});

it("counts the same text as read when scrolled at a normal pace, foot included", () => {
  page.onTextLayout(layout(995));
  wait(500);
  for (let y = 10; y < 480; y += 10) {
    wait(16);
    scrollTo(y);
  }
  expect(onRead).not.toHaveBeenCalled();
  for (let y = 480; y <= 557; y += 7) {
    wait(16);
    scrollTo(y);
  }
  wait(500);
  expect(onRead).toHaveBeenCalled();
});

it("counts nothing while some of the text is not drawn", () => {
  const drawn = page.onDrawing();
  page.onTextLayout(layout(300));
  wait(500);
  expect(onRead).not.toHaveBeenCalled();
  page.onTextLayout(layout(450));
  drawn();
  wait(500);
  expect(onRead).toHaveBeenCalledOnce();
});
