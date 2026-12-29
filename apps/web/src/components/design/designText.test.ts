import { patchDesignProps } from "@yunoo/shared/designElement";
import * as Result from "effect/Result";
import { expect, it } from "vite-plus/test";

import { editedRuns, runsOf, textOf } from "./designText";

const props = {
  runs: {
    a: { order: "a0", text: "Low tide at " },
    b: { order: "a1", text: "14:12", fontWeight: 700 },
    c: { order: "a2", text: ", by foot" },
  },
};
const typed = (next: string) =>
  Result.getOrThrow(patchDesignProps("text", props, { runs: editedRuns(props, next) }));

it.each([
  ["in a run", "Low tide at 15:12, by foot", ["Low tide at ", "15:12", ", by foot"]],
  ["at the end", "Low tide at 14:12, by foot!", ["Low tide at ", "14:12", ", by foot!"]],
  ["over two runs", "Low tide by foot", ["Low tide ", "by foot"]],
  ["at the start", "A low tide at 14:12, by foot", ["A low tide at ", "14:12", ", by foot"]],
  ["over everything", "High", ["High"]],
])("keeps the looks of what was not typed: %s", (_, next, texts) => {
  expect(textOf(typed(next))).toBe(next);
  expect(runsOf(typed(next)).map(({ text }) => text)).toEqual(texts);
});
