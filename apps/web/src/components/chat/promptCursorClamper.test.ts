import { describe, expect, it } from "vite-plus/test";

import { createPromptCursorClamper } from "./promptCursorClamper";

const label = "[Home](yunoo-context://v1/design-element/design-element_home)";
/** The caret in `after`, for one at `cursor` in `before`. */
const caretAfter = (before: string, cursor: number, after: string) => {
  const clamper = createPromptCursorClamper();
  clamper.markEditorCursor(before, cursor);
  clamper.clamp(before, cursor);
  const moved = clamper.clamp(after, cursor);
  // Asked again for the same text, it does not move twice.
  expect(clamper.clamp(after, moved)).toBe(moved);
  return moved;
};

describe("the caret when the text changes outside the editor", () => {
  it("stays with its words when a label comes before them, which counts for one", () => {
    expect(caretAfter("bot:sora", 8, `${label} bot:sora`)).toBe(10);
    expect(caretAfter("", 0, `${label} `)).toBe(2);
  });

  it("stays with its words when a label leaves", () => {
    // "is| too dark" and "- one|"
    expect(caretAfter(`${label} is too dark`, 4, "is too dark")).toBe(2);
    expect(caretAfter(`${label}\n- one\n- two`, 7, "- one\n- two")).toBe(5);
    expect(caretAfter(`Make ${label} blue`, 7, "Make blue")).toBe(5);
    expect(caretAfter(`Make ${label} blue`, 2, "Make blue")).toBe(2);
    expect(caretAfter(`/compact ${label} `, 3, "/compact")).toBe(3);
    expect(caretAfter(`${label} `, 2, "")).toBe(0);
  });

  it("stays where it is when a label takes the place of another, or comes after", () => {
    const other = label.replaceAll("ome", "at");
    expect(caretAfter(`${label} is dark`, 5, `${other} is dark`)).toBe(5);
    expect(caretAfter("/compact", 8, `/compact ${label} `)).toBe(8);
  });

  it("is the editor's own when the label comes from there, as with an undo", () => {
    const clamper = createPromptCursorClamper();
    clamper.clamp("is dark", 0);
    clamper.markEditorCursor(`${label} is dark`, 2);
    expect(clamper.clamp(`${label} is dark`, 2)).toBe(2);
  });

  it("does not follow other text, and stays inside a shorter one", () => {
    expect(caretAfter("dark", 4, "is too dark")).toBe(4);
    expect(caretAfter("is too dark", 11, "dark")).toBe(4);
  });
});
