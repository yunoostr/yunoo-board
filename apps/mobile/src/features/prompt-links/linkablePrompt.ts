import { replaceComposerContextReferences } from "@yunoo/shared/composerContextReferences";
import { PROMPT_LINK_MAX_PROMPT_LENGTH, sanitizeLinkedPrompt } from "@yunoo/shared/promptLinks";

/** A message as `copyPromptLink` takes it; null when a link cannot carry it. */
export function linkablePrompt(message: string): string | null {
  const text = replaceComposerContextReferences(message, (reference) => reference.label);
  return text.length > PROMPT_LINK_MAX_PROMPT_LENGTH || sanitizeLinkedPrompt(text).text.length === 0
    ? null
    : text;
}
