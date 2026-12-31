import {
  OrchestrationV2DispatchCommandError,
  QUESTION_ALREADY_ANSWERED_MESSAGE,
  QUESTION_NO_LONGER_OPEN_MESSAGE,
} from "@yunoo/contracts";
import { msg } from "gt-i18n";
import * as Schema from "effect/Schema";

import { withI18nMessage } from "./translatable.ts";

/** Whether the host itself refused a command: unlike a lost connection, it did not run. */
export const isDispatchCommandError = Schema.is(OrchestrationV2DispatchCommandError);

/**
 * Whether the host refused an answer because the question is closed: answered from another window
 * or device, dismissed, or expired. Nothing failed, so clients say so without an error's look.
 */
export function isClosedQuestionError(error: unknown): boolean {
  return (
    isDispatchCommandError(error) &&
    (error.message === QUESTION_ALREADY_ANSWERED_MESSAGE ||
      error.message === QUESTION_NO_LONGER_OPEN_MESSAGE)
  );
}

/** Whether the host refused an answer because the question closed without any: nobody answered it. */
export const isUnansweredQuestionError = (error: unknown): boolean =>
  isDispatchCommandError(error) && error.message === QUESTION_NO_LONGER_OPEN_MESSAGE;

/** Adds the active language's text to the host's refusal of a closed question. */
export function withClosedQuestionText<E>(error: E): E {
  if (!isDispatchCommandError(error)) return error;
  if (error.message === QUESTION_ALREADY_ANSWERED_MESSAGE)
    withI18nMessage(error, msg("This question has already been answered."));
  else if (error.message === QUESTION_NO_LONGER_OPEN_MESSAGE)
    withI18nMessage(error, msg("This question is no longer waiting for an answer."));
  return error;
}
