import { expect, it } from "vite-plus/test";

import { runsOf } from "../designText";
import { listItems } from "./designLists";

const itemsOf = (props: Parameters<typeof runsOf>[0]) => listItems(props, runsOf(props));
const words = (text: string) => ({ runs: { a: { order: "a0", text } } });

it("makes one item of each line, and keeps the looks of its parts", () => {
  const items = itemsOf({
    list: "number",
    runs: {
      a: { order: "a0", text: "Leave\nWalk to the " },
      b: { order: "a1", text: "point\n", fontWeight: 700 },
      c: { order: "a2", text: "\nBack" },
    },
  })!;
  expect(
    items.map(({ marker, parts }) => [marker, ...parts.map(({ id, text }) => `${id}:${text}`)]),
  ).toEqual([
    ["1.", "a:Leave"],
    ["2.", "a:Walk to the ", "b:point"],
    // An empty line has its number, and a character that takes no width.
    ["3.", "b:\u200b"],
    ["4.", "c:Back"],
  ]);
});

it("is no list unless the text says so in a way this version knows", () => {
  expect(itemsOf(words("One"))).toBeNull();
  expect(itemsOf({ ...words("One"), list: "none" })).toBeNull();
  expect(itemsOf({ ...words("One"), list: "squares" })).toBeNull();
  // One that is still empty shows its first marker.
  expect(itemsOf({ list: "bullet" })).toHaveLength(1);
});

it("starts all lines at one place, farther in for numbers of two digits", () => {
  const indents = (count: number, more = {}) =>
    new Set(
      itemsOf({ ...words("a\n".repeat(count - 1)), list: "number", ...more })!.map(
        ({ style }) => style.marginInlineStart,
      ),
    );
  expect([...indents(9)]).toEqual(["1.95em"]);
  expect([...indents(10)]).toEqual(["2.6em"]);
  expect([...indents(9, { letterSpacing: 0.1 })]).toEqual(["2.25em"]);
});

it("colors a marker as its line only when no part of it has the color of the text", () => {
  const items = itemsOf({
    list: "bullet",
    runs: {
      a: { order: "a0", text: "Red\nNot all", color: "#ff0000" },
      b: { order: "a1", text: " red" },
    },
  })!;
  expect(items.map(({ style }) => style.color)).toEqual(["#ff0000", undefined]);
});
