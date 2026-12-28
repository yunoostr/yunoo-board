// Characters that show nothing, or that make text read in another order than it runs: controls but
// the tab and the line feed, line separators, interlinear marks, and all that Unicode says to draw
// as nothing, such as joiners, fillers, variation selectors and direction marks.
const HIDDEN =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u2028\u2029\uFFF9-\uFFFB\p{Default_Ignorable_Code_Point}]/gu;

/** Code as it runs, with what would hide or reorder it written out as its code point. */
export const visibleSource = (source: string) =>
  source
    .replaceAll("\r\n", "\n")
    .replace(
      HIDDEN,
      (character) =>
        `⟨U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}⟩`,
    );
