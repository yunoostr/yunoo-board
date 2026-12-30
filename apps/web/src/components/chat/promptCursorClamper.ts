import { clampCollapsedComposerCursor, expandCollapsedComposerCursor } from "../../composer-logic";
import { withoutDesignElements } from "../../lib/composerContextReferences";
import { wordsWithoutElements } from "../design/messages/designSelection";

/** The labels that a selection in Design just put before the text, or nothing. */
function labelsPutBefore(before: string | undefined, prompt: string): string {
  if (before === undefined || prompt.length <= before.length || !prompt.endsWith(before)) return "";
  const added = prompt.slice(0, prompt.length - before.length);
  return withoutDesignElements(added).trim() === "" && added.trim() !== "" ? added : "";
}

/** Where the caret goes when a selection in Design just took the labels away, or null. */
function caretWithoutLabels(before: string | undefined, prompt: string, cursor: number) {
  if (before === undefined || before === prompt || wordsWithoutElements(before) !== prompt) {
    return null;
  }
  const ahead = before.slice(0, expandCollapsedComposerCursor(before, cursor));
  // A letter in the place of the caret, or the space before it would go with a label.
  const words = wordsWithoutElements(`${ahead}x`).slice(0, -1);
  return clampCollapsedComposerCursor(words, Number.POSITIVE_INFINITY);
}

// Component-local cursor clamp cache: avoids re-tokenizing unchanged prompts on caret moves
// and reuses already-bounded selections emitted by the Tiptap editor on edits.
export function createPromptCursorClamper() {
  let cachedPrompt: string | undefined;
  let cachedCollapsedLength = 0;
  let boundedEditorPrompt: string | undefined;
  let boundedEditorCursor = -1;
  let shownPrompt: string | undefined;
  return {
    markEditorCursor(prompt: string, cursor: number) {
      boundedEditorPrompt = prompt;
      boundedEditorCursor = cursor;
    },
    clamp(prompt: string, cursor: number): number {
      const before = shownPrompt;
      shownPrompt = prompt;
      if (prompt === boundedEditorPrompt && cursor === boundedEditorCursor) {
        return cursor;
      }
      const added = labelsPutBefore(before, prompt);
      if (added !== "") {
        // The caret stays with its words, or what is typed next lands among them.
        cursor += clampCollapsedComposerCursor(added, Number.POSITIVE_INFINITY);
      }
      cursor = caretWithoutLabels(before, prompt, cursor) ?? cursor;
      if (prompt !== cachedPrompt) {
        cachedCollapsedLength = clampCollapsedComposerCursor(prompt, Number.POSITIVE_INFINITY);
        cachedPrompt = prompt;
      }
      if (!Number.isFinite(cursor)) return cachedCollapsedLength;
      return Math.max(0, Math.min(cachedCollapsedLength, Math.floor(cursor)));
    },
  };
}
