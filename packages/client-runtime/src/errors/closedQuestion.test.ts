import {
  CommandId,
  OrchestrationV2DispatchCommandError,
  QUESTION_ALREADY_ANSWERED_MESSAGE,
  QUESTION_NO_LONGER_OPEN_MESSAGE,
} from "@yunoo/contracts";
import type { M } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { isClosedQuestionError, withClosedQuestionText } from "./closedQuestion.ts";
import { thrownErrorMessage } from "./translatable.ts";

const refusal = (message: string) =>
  new OrchestrationV2DispatchCommandError({
    commandId: CommandId.make("respond"),
    commandType: "runtime-request.respond",
    message,
  });
const translated = ((text: string) => `fr:${text}`) as unknown as M;

describe("closed question refusals", () => {
  it.each([QUESTION_ALREADY_ANSWERED_MESSAGE, QUESTION_NO_LONGER_OPEN_MESSAGE])(
    "shows %s in the active language",
    (message) => {
      const error = withClosedQuestionText(refusal(message));
      expect(isClosedQuestionError(error)).toBe(true);
      expect(error.message).toBe(message);
      expect(thrownErrorMessage(error, translated)).toBe(`fr:${message}`);
    },
  );

  it("leaves any other refusal alone", () => {
    const error = withClosedQuestionText(refusal("The provider for this project is disabled."));
    expect(isClosedQuestionError(error)).toBe(false);
    expect(thrownErrorMessage(error, translated)).toBe(
      "The provider for this project is disabled.",
    );
    expect(isClosedQuestionError(new Error(QUESTION_ALREADY_ANSWERED_MESSAGE))).toBe(false);
  });
});
