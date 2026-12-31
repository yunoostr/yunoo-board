import { textsNotIn, typedTexts } from "@yunoo/client-runtime/state/questionAnswer";
import { INBOX_ANSWER_LIMIT } from "@yunoo/contracts";
import { beforeEach, expect, it } from "vite-plus/test";
import type { StorageValue } from "zustand/middleware";

import {
  claimAnswer,
  endAnswer,
  forgetAnswerDraft,
  forgetUnsentText,
  keepUnsentText,
  storageByQuestion,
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
  keepUnsentText(KEY, {});
  expect(useUnsentAnswerText.getState()).toEqual({});
  keepUnsentText(KEY, { color: ["Ash glaze"] });
  keepUnsentText(KEY, { color: ["Ash glaze", "Two coats"], paper: ["Yes"] });
  expect(useUnsentAnswerText.getState()).toEqual({
    [KEY]: { color: ["Ash glaze", "Two coats"], paper: ["Yes"] },
  });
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

it("keeps what another window stored meanwhile", () => {
  let stored: StorageValue<Record<string, string>> | null = null;
  const windowOf = () =>
    storageByQuestion<string>({
      getItem: () => stored,
      setItem: (_, value) => {
        stored = value;
      },
      removeItem: () => {},
    });
  const [first, second] = [windowOf(), windowOf()];
  first.getItem("answers");
  second.getItem("answers");
  first.setItem("answers", { state: { glaze: "Ash" }, version: 1 });
  second.setItem("answers", { state: { paper: "Yes" }, version: 1 });
  expect(stored).toEqual({ state: { glaze: "Ash", paper: "Yes" }, version: 1 });
  // One forgets its own, and leaves the other's.
  second.setItem("answers", { state: {}, version: 1 });
  expect(stored).toEqual({ state: { glaze: "Ash" }, version: 1 });
  second.setItem("answers", {
    state: Object.fromEntries(Array.from({ length: 60 }, (_, at) => [`q${at}`, "Yes"])),
    version: 1,
  });
  expect(Object.keys(stored!.state)).toHaveLength(50);
});
