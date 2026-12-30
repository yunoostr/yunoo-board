/** What a selection in Design does to the message being written. */
import type { DesignElementContextRecord } from "@yunoo/contracts";
import { collectComposerContextReferences } from "@yunoo/shared/composerContextReferences";

import { designElementContextReference } from "~/lib/composerContextRecords";
import {
  formatInlineContextReference,
  removeInlineContextReference,
  stripInlineContextReferences,
} from "~/lib/composerContextReferences";

export interface DesignElementsInDraft {
  readonly prompt: string;
  readonly designElements: ReadonlyArray<DesignElementContextRecord>;
}

/** Markdown that has to open its line to mean anything. */
const OPENS_A_LINE = /^\s*(?:[-*+>#|]|\d+[.)]|```|~~~)/;

function withFirst(prompt: string, reference: string): string {
  if (prompt.trim() === "") return `${reference} `;
  // A command is one only at the very start.
  if (/^\s*\//.test(prompt)) return `${prompt.trimEnd()} ${reference} `;
  return `${reference}${OPENS_A_LINE.test(prompt) ? "\n" : " "}${prompt}`;
}

/** The element takes the place of the one the message has, or goes before its first word. */
export function selectInDraft(
  { prompt }: DesignElementsInDraft,
  record: DesignElementContextRecord,
): DesignElementsInDraft {
  const reference = formatInlineContextReference(designElementContextReference(record));
  const designElements = [record];
  const known = collectComposerContextReferences(prompt).filter(
    ({ kind }) => kind === "design-element",
  );
  const [first] = known;
  if (first === undefined) return { prompt: withFirst(prompt, reference), designElements };
  const after = known.reduce(
    (text, { contextId }) => removeInlineContextReference(text, contextId).prompt,
    prompt.slice(first.end),
  );
  return {
    prompt: `${prompt.slice(0, first.start)}${reference}${after === "" ? " " : after}`,
    designElements,
  };
}

/** The words without their labels, nor the line that was opened for them after a first one. */
export function wordsWithoutElements(prompt: string): string {
  const known = collectComposerContextReferences(prompt).filter(
    ({ kind }) => kind === "design-element",
  );
  const left = known.reduce(
    (text, { contextId }) => removeInlineContextReference(text, contextId).prompt,
    prompt,
  );
  return known[0]?.start === 0 ? left.replace(/^\n/, "") : left;
}

/** A label names one element. Beside several it would pass for all of them, so it leaves. */
export function selectSeveralInDraft({
  prompt,
}: DesignElementsInDraft): DesignElementsInDraft | null {
  const words = wordsWithoutElements(prompt);
  return words === prompt ? null : { prompt: words, designElements: [] };
}

/** The element leaves with its selection, unless the message says something about it. */
export function deselectInDraft(
  { prompt, designElements }: DesignElementsInDraft,
  elementId: string,
): DesignElementsInDraft | null {
  const references = collectComposerContextReferences(prompt);
  const isAlone =
    designElements.length === 1 &&
    designElements[0]?.elementId === elementId &&
    references.every(({ contextId }) => contextId === designElements[0]?.contextId) &&
    stripInlineContextReferences(prompt).trim() === "";
  return isAlone ? { prompt: "", designElements: [] } : null;
}
