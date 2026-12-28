// Characters that show nothing, or that make text read in another order than it runs.
const HIDDEN =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/gu;

/** Code as it runs, with what would hide or reorder it written out as its code point. */
export const visibleSource = (source: string) =>
  source
    .replaceAll("\r\n", "\n")
    .replace(
      HIDDEN,
      (character) => `⟨U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`,
    );
