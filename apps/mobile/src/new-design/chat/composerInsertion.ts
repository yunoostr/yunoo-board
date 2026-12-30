import type { ComposerEditorSelection } from "../../components/ComposerEditor";

/** `piece` put where the caret is, as a word of its own, and where the caret goes. */
export function insertIntoDraft(
  draft: string,
  selection: ComposerEditorSelection,
  piece: string,
): { readonly text: string; readonly cursor: number } {
  const start = Math.max(0, Math.min(draft.length, selection.start));
  const end = Math.max(start, Math.min(draft.length, selection.end));
  const before = draft.slice(0, start);
  const lead = before === "" || /\s$/u.test(before) ? "" : " ";
  return {
    text: `${before}${lead}${piece}${draft.slice(end)}`,
    cursor: start + lead.length + piece.length,
  };
}

/** A command only works as the first word: it goes there, and what was written follows it. */
export function putCommandFirst(
  draft: string,
  command: string,
): { readonly text: string; readonly cursor: number } {
  return { text: `${command}${draft.trimStart()}`, cursor: command.length };
}
