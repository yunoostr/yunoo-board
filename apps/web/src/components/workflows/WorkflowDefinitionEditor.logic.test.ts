import { describe, expect, it } from "vite-plus/test";

import { diskChange, isSaveChord } from "./WorkflowDefinitionEditor.logic";

describe("diskChange", () => {
  it.each([
    [
      "a clean editor follows the file",
      { source: "B", baseline: "A", dirty: false, isGone: false, saving: null },
      "follow",
    ],
    [
      "edits over a change are stale",
      { source: "B", baseline: "A", dirty: true, isGone: false, saving: null },
      "stale",
    ],
    [
      "the save's own text is nothing",
      { source: "C", baseline: "A", dirty: true, isGone: false, saving: "C" },
      "ignore",
    ],
    [
      "a deleted file is not followed",
      { source: "", baseline: "A", dirty: false, isGone: true, saving: null },
      "stale",
    ],
    [
      "a file put back as it was settles it",
      { source: "A", baseline: "A", dirty: false, isGone: false, saving: null },
      "settle",
    ],
  ] as const)("%s", (_, input, expected) => {
    expect(diskChange(input)).toBe(expected);
  });
});

describe("isSaveChord", () => {
  const plain = { key: "s", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  it.each([
    ["Cmd+S on macOS", { ...plain, metaKey: true }, true, true],
    ["Ctrl+S elsewhere", { ...plain, ctrlKey: true }, false, true],
    ["Ctrl+S on macOS", { ...plain, ctrlKey: true }, true, false],
    ["Cmd+Shift+S", { ...plain, metaKey: true, shiftKey: true, key: "S" }, true, false],
    ["Ctrl+Alt+S", { ...plain, ctrlKey: true, altKey: true }, false, false],
    ["Cmd+Ctrl+S", { ...plain, metaKey: true, ctrlKey: true }, true, false],
  ])("%s", (_name, event, mac, expected) => {
    expect(isSaveChord(event, mac)).toBe(expected);
  });
});
