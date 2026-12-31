import type { PendingUserInputDraftAnswer } from "@yunoo/client-runtime/state/pending-user-input";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

// What was begun and sent as answers to bots' questions, keyed by `userInputDraftKey`: the thread
// that asks and its request, wherever the question shows.

/** How many questions keep what was begun: the oldest go first. */
const KEPT = 50;

const onThisDevice = <Value>(name: string) => ({
  name,
  version: 1,
  partialize: (state: Record<string, Value>) =>
    Object.fromEntries(Object.entries(state).slice(-KEPT)),
  storage: createJSONStorage<Record<string, Value>>(() =>
    resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
  ),
});

type Answers = Record<string, PendingUserInputDraftAnswer>;

/** Edited answers by question id; suggested answers are not stored. */
export const usePendingUserInputAnswers = create<Record<string, Answers>>()(
  persist((): Record<string, Answers> => ({}), onThisDevice<Answers>("yunoo:question-answers:v1")),
);
export const usePendingUserInputQuestionIndex = create<Record<string, number>>()(
  persist((): Record<string, number> => ({}), onThisDevice<number>("yunoo:question-index:v1")),
);

/** Text that was typed as an answer and did not go: a choice, or someone else, answered first. */
export const useUnsentAnswerText = create<Record<string, string>>()(
  persist((): Record<string, string> => ({}), onThisDevice<string>("yunoo:question-unsent:v1")),
);

const without = <Value>(record: Record<string, Value>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));

export const typedTexts = (answers: Answers | undefined): ReadonlyArray<string> =>
  Object.values(answers ?? {}).flatMap(({ customAnswer }) => {
    const text = customAnswer?.trim() ?? "";
    return text === "" ? [] : [text];
  });

export function keepUnsentText(key: string, texts: ReadonlyArray<string>) {
  if (texts.length === 0) return;
  useUnsentAnswerText.setState((state) => {
    const known = state[key]?.split("\n\n") ?? [];
    return {
      ...without(state, key),
      [key]: [...known, ...texts.filter((text) => !known.includes(text))].join("\n\n"),
    };
  }, true);
}

export function forgetAnswerDraft(key: string) {
  usePendingUserInputAnswers.setState((state) => without(state, key), true);
  usePendingUserInputQuestionIndex.setState((state) => without(state, key), true);
}

export const forgetUnsentText = (key: string) =>
  useUnsentAnswerText.setState((state) => without(state, key), true);

/** One answer's way to the server. Without one, nothing was sent from this window. */
export type AnswerSend =
  /** `option` is the choice that was picked, null for a text or several answers. */
  | { readonly status: "sending"; readonly option: string | null }
  | { readonly status: "failed"; readonly message: string }
  /** The question is closed: by this answer, or by one that came first. */
  | { readonly status: "closed"; readonly here: boolean };

/** Shared by every card of a question, so two of them never send two answers. */
export const useAnswerSends = create<Record<string, AnswerSend>>(() => ({}));

/** Takes the right to answer; false while an answer leaves, or once the question is closed. */
export function claimAnswer(key: string, option: string | null = null): boolean {
  const current = useAnswerSends.getState()[key];
  if (current?.status === "sending" || current?.status === "closed") return false;
  useAnswerSends.setState({ [key]: { status: "sending", option } });
  return true;
}

export const endAnswer = (key: string, end: AnswerSend | null) =>
  end === null
    ? useAnswerSends.setState((state) => without(state, key), true)
    : useAnswerSends.setState({ [key]: end });
