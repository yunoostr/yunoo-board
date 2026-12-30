import { expect, it } from "vite-plus/test";

import { dayStarts } from "./dayLabels";

const at = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();

it("opens each day once, on its first message, and skips rows that are not messages", () => {
  const starts = dayStarts([
    { id: "work", at: null },
    { id: "a", at: at(4, 9) },
    { id: "b", at: at(4, 23) },
    { id: "work-2", at: null },
    { id: "c", at: at(5, 0) },
    { id: "broken", at: "?" },
    { id: "d", at: at(5, 8) },
    { id: "e", at: at(9, 8) },
  ]);
  expect([...starts.keys()]).toEqual(["a", "c", "e"]);
});
