import { beforeEach, expect, it } from "vite-plus/test";

import {
  claimAnswer,
  endAnswer,
  forgetAnswerDraft,
  forgetUnsentText,
  keepUnsentText,
  typedTexts,
  useAnswerSends,
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
  useUnsentAnswerText,
} from "./questionAnswers";

const KEY = "env:thread:glaze";

beforeEach(() => {
  useAnswerSends.setState({}, true);
  usePendingUserInputAnswers.setState({}, true);
  usePendingUserInputQuestionIndex.setState({}, true);
  useUnsentAnswerText.setState({}, true);
});

it("lets one answer leave at a time, and none once the question is closed", () => {
  expect(claimAnswer(KEY, "Celadon")).toBe(true);
  expect(claimAnswer(KEY)).toBe(false);
  // Another question has its own way.
  expect(claimAnswer("env:thread:paper")).toBe(true);
  endAnswer(KEY, { status: "failed", message: "Gone" });
  expect(claimAnswer(KEY)).toBe(true);
  endAnswer(KEY, null);
  expect(claimAnswer(KEY)).toBe(true);
  endAnswer(KEY, { status: "closed", here: true });
  expect(claimAnswer(KEY)).toBe(false);
});

it("keeps each text that did not leave once, until it is erased", () => {
  keepUnsentText(KEY, []);
  expect(useUnsentAnswerText.getState()).toEqual({});
  keepUnsentText(KEY, ["Ash glaze"]);
  keepUnsentText(KEY, ["Ash glaze", "Two coats"]);
  expect(useUnsentAnswerText.getState()).toEqual({ [KEY]: "Ash glaze\n\nTwo coats" });
  forgetUnsentText(KEY);
  expect(useUnsentAnswerText.getState()).toEqual({});
});

it("forgets the draft of one question only", () => {
  const draft = { color: { customAnswer: "Ash glaze" } };
  usePendingUserInputAnswers.setState({ [KEY]: draft, other: draft });
  usePendingUserInputQuestionIndex.setState({ [KEY]: 1, other: 1 });
  forgetAnswerDraft(KEY);
  expect(usePendingUserInputAnswers.getState()).toEqual({ other: draft });
  expect(usePendingUserInputQuestionIndex.getState()).toEqual({ other: 1 });
});

it("reads what was typed, and nothing of what was picked", () => {
  expect(typedTexts({ a: { customAnswer: " Ash " }, b: { customAnswer: "  " }, c: {} })).toEqual([
    "Ash",
  ]);
  expect(typedTexts(undefined)).toEqual([]);
});
