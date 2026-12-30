import type { LegendListRef } from "@legendapp/list/react-native";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { LayoutChangeEvent } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface Move {
  readonly height: number;
}
interface Handlers {
  readonly onStart: (event: Move) => void;
  readonly onEnd: (event: Move) => void;
}
const keyboard = vi.hoisted(() => ({
  height: 0,
  handlers: null as Handlers | null,
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { state: () => ({ height: keyboard.height }) },
  useKeyboardHandler: (handlers: Handlers) => {
    keyboard.handlers = handlers;
  },
}));
vi.mock("react-native-reanimated", async () => {
  const { useState } = await import("react");
  return {
    useSharedValue: (initial: number) =>
      useState(() => {
        let value = initial;
        return { get: () => value, set: (next: number) => void (value = next) };
      })[0],
  };
});

import { useCoveredEnd } from "./useCoveredEnd";
import { useReading } from "./useReading";

const LINE = 22;
const LINES = 60;
const HEADER = 101;
/** The answers and the message field, over the home bar the keyboard covers too. */
const ANSWERS = 200;
const HOME_BAR = 34;

const phone = { height: 0, scroll: 0 };
/** What the native list keeps free under its content: it knows of the keyboard at once. */
const covered = () => ANSWERS + Math.max(0, keyboard.height - HOME_BAR);
const end = () => LINES * LINE + covered() - phone.height;
const listRef = {
  current: {
    getState: () => ({
      scroll: phone.scroll,
      scrollLength: phone.height,
      distanceFromEnd: end() - phone.scroll,
    }),
    scrollToOffset: ({ offset }: { readonly offset: number }) => {
      phone.scroll = Math.max(-HEADER, Math.min(offset, end()));
      return Promise.resolve();
    },
  } as LegendListRef,
};
const bottomInset = { get: () => ANSWERS } as SharedValue<number>;

let reading: ReturnType<typeof useReading>;
let root: Root;
let shown: Set<number>;
function Probe() {
  const end = useCoveredEnd(bottomInset, HOME_BAR);
  const now = useReading({
    target: { id: "request" },
    listRef,
    topInset: HEADER,
    bottomInset: end,
  });
  return <Reader reading={now} />;
}
function Reader(props: { readonly reading: ReturnType<typeof useReading> }) {
  reading = props.reading;
  return null;
}
/** Notes the lines that stand whole between the header and what covers the bottom. */
const see = () => {
  for (let line = 0; line < LINES; line += 1) {
    const top = line * LINE - phone.scroll;
    if (top >= HEADER && top + LINE <= phone.height - covered()) shown.add(line);
  }
};
const settle = async () => {
  await act(async () => reading.look());
  await act(async () => vi.advanceTimersByTime(300));
  see();
};
const readOn = async () => {
  await act(async () => reading.readOn());
  await settle();
};
const moveKeyboard = async (height: number) => {
  const handlers = keyboard.handlers!;
  await act(async () => handlers.onStart({ height }));
  keyboard.height = height;
  await act(async () => reading.look());
  await act(async () => handlers.onEnd({ height }));
  phone.scroll = Math.min(phone.scroll, end());
  await settle();
};
const open = async (height: number, keyboardHeight: number) => {
  phone.height = height;
  keyboard.height = keyboardHeight;
  phone.scroll = end();
  await act(async () => root.render(<Probe />));
  await act(async () =>
    reading.onTextLayout({
      nativeEvent: { layout: { height: LINES * LINE } },
    } as LayoutChangeEvent),
  );
  await act(async () => vi.advanceTimersByTime(300));
  await settle();
};
const readToTheEnd = async () => {
  for (let press = 0; press < 60 && !reading.read; press += 1) await readOn();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  shown = new Set();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe.each([
  { phone: "390 × 844", height: 844, keyboardHeight: 336 },
  { phone: "375 × 667", height: 667, keyboardHeight: 260 },
])("60 lines on $phone", ({ height, keyboardHeight }) => {
  it.each([0, keyboardHeight])(
    "are read only once each was on screen, with a keyboard of %i",
    async (over) => {
      await open(height, over);
      expect(reading.read).toBe(false);
      await readToTheEnd();
      expect(reading.read).toBe(true);
      expect(shown.size).toBe(LINES);
    },
  );

  it("are neither skipped nor stuck when the keyboard opens, then closes, on the way", async () => {
    await open(height, 0);
    await readOn();
    await moveKeyboard(keyboardHeight);
    await readOn();
    await readOn();
    expect(reading.read).toBe(false);
    await moveKeyboard(0);
    await readToTheEnd();
    expect(reading.read).toBe(true);
    expect(shown.size).toBe(LINES);
  });

  it("are neither skipped nor stuck when the keyboard closes, then opens, on the way", async () => {
    await open(height, keyboardHeight);
    await readOn();
    await moveKeyboard(0);
    await readOn();
    expect(reading.read).toBe(false);
    await moveKeyboard(keyboardHeight);
    await readToTheEnd();
    expect(reading.read).toBe(true);
    expect(shown.size).toBe(LINES);
  });
});
