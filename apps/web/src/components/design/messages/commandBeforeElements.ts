/** A label comes before the text by itself, but a command is one only at the start of a message. */
import { collectComposerContextReferences } from "@yunoo/shared/composerContextReferences";

import { withoutDesignElements } from "~/lib/composerContextReferences";

/** A first word with a second slash is a path. */
const COMMAND = /^\/[^\s/]+(?=\s|$)/;
/** Commands that nobody reads: they have no use for an element, or stop being one beside it. */
const TAKES_NO_ELEMENT =
  /^\/(?:(?:compact|clear|usage-limits|logout|side|btw)$|feedback(?=\s|$)|goal(?:\s+(?:clear|pause|resume|edit))?$)/i;

/** Whether only labels of elements, or nothing, stand before `offset`. */
export function isAtCommandStart(prompt: string, offset: number): boolean {
  const before = prompt.slice(0, offset);
  const written = withoutDesignElements(before);
  return before === "" || (written !== before && written.trim() === "");
}

/** The message as it is sent: its command first, then what it is about. */
export function commandBeforeElements(prompt: string): string {
  const written = withoutDesignElements(prompt);
  if (written === prompt) return prompt;
  const command = written.trim();
  if (!COMMAND.test(command)) return prompt;
  if (TAKES_NO_ELEMENT.test(command)) return command;
  let start = 0;
  const labels: string[] = [];
  for (const { kind, source, start: at, end } of collectComposerContextReferences(prompt)) {
    if (kind !== "design-element" || prompt.slice(start, at).trim() !== "") break;
    labels.push(source);
    start = end;
  }
  if (labels.length === 0) return prompt;
  const rest = prompt.slice(start).trim();
  // On a line of its own after several: the last one can close a block of code.
  return `${rest}${rest.includes("\n") ? "\n" : " "}${labels.join(" ")}`;
}
