import { patchDesignProps } from "@yunoo/shared/designElement";
import * as Result from "effect/Result";
import { expect, it } from "vite-plus/test";

import { editedRuns, layerName, runsOf, textOf, textSetting, textSettingPatch } from "./designText";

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

it("says a setting only when every part of the text has it, and sets it for all of them", () => {
  expect(textSetting({}, "fontWeight")).toBe(400);
  expect(textSetting({ lineHeight: 1.5 }, "lineHeight")).toBe(1.5);
  expect(textSetting(props, "fontWeight")).toBeNull();
  expect(textSetting(props, "fontSize")).toBe(16);
  // The part that is bold is a part among others, whatever the element says.
  expect(textSetting({ ...props, fontWeight: 700 }, "fontWeight")).toBe(700);

  const patch = textSettingPatch(props, "fontWeight", 500);
  expect(patch).toEqual({ fontWeight: 500, runs: { b: { fontWeight: null } } });
  const set = Result.getOrThrow(patchDesignProps("text", props, patch));
  expect(textSetting(set, "fontWeight")).toBe(500);
  expect(textOf(set)).toBe(textOf(props));
  // Another setting leaves the bold part alone.
  expect(textSettingPatch(props, "transform", "uppercase")).toEqual({ transform: "uppercase" });
  // Back to what a text is that does not say it.
  expect(textSettingPatch(set, "fontWeight", 400)).toEqual({ fontWeight: null });
});

it("calls a text without a name by its first line", () => {
  const runs = { a: { order: "a0", text: "\n  Low tide\nat noon" } };
  expect(layerName({ type: "text", props: { runs } })).toBe("Low tide");
  expect(layerName({ type: "text", props: { runs, name: "Title" } })).toBe("Title");
  expect(layerName({ type: "text", props: {} })).toBeNull();
  expect(layerName({ type: "frame", props: { name: "" } })).toBeNull();
});
