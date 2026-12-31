import type { PendingUserInputDraftAnswer } from "@yunoo/client-runtime/state/pending-user-input";
import {
  type AnswerSend,
  type AnswerTexts,
  KEPT_QUESTIONS,
  mayAnswer,
  type WaitedQuestion,
  withoutQuestion,
  withUnsentText,
} from "@yunoo/client-runtime/state/questionAnswer";
import { create } from "zustand";
import { createJSONStorage, persist, type PersistStorage } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

// What was begun and sent as answers to bots' questions, keyed by `userInputDraftKey`: the thread
// that asks and its request, wherever the question shows.

type ByQuestion<Value> = Record<string, Value>;

/**
 * This device's storage of one entry per question. Every window writes it, so a write changes only
 * the entries this window changed, in what the storage has by then.
 */
export function storageByQuestion<Value>(
  storage: PersistStorage<ByQuestion<Value>>,
): PersistStorage<ByQuestion<Value>> {
  let known: ByQuestion<Value> = {};
  const read = (name: string) => {
    const stored = storage.getItem(name);
    return stored instanceof Promise ? null : stored;
  };
  return {
    getItem: (name) => {
      const stored = read(name);
      known = stored?.state ?? {};
      return stored;
    },
    setItem: (name, { state, version }) => {
      const before = known;
      known = state;
      const others = Object.entries(read(name)?.state ?? {}).filter(
        ([key]) => state[key] === before[key],
      );
      const changed = Object.entries(state).filter(([key, value]) => value !== before[key]);
      storage.setItem(name, {
        state: Object.fromEntries([...others, ...changed].slice(-KEPT_QUESTIONS)),
        ...(version === undefined ? {} : { version }),
      });
    },
    removeItem: (name) => storage.removeItem(name),
  };
}

const onThisDevice = <Value>(name: string) => {
  const storage = createJSONStorage<ByQuestion<Value>>(() =>
    resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
  );
  return {
    name,
    version: 1,
    ...(storage === undefined ? {} : { storage: storageByQuestion(storage) }),
  };
};

type Answers = Record<string, PendingUserInputDraftAnswer>;

/** Edited answers by question id; suggested answers are not stored. */
export const usePendingUserInputAnswers = create<Record<string, Answers>>()(
  persist((): Record<string, Answers> => ({}), onThisDevice<Answers>("yunoo:question-answers:v1")),
);
export const usePendingUserInputQuestionIndex = create<Record<string, number>>()(
  persist((): Record<string, number> => ({}), onThisDevice<number>("yunoo:question-index:v1")),
);

/** Texts typed as answers that did not go, by question id: a choice, or someone else, came first. */
export const useUnsentAnswerText = create<Record<string, AnswerTexts>>()(
  persist(
    (): Record<string, AnswerTexts> => ({}),
    onThisDevice<AnswerTexts>("yunoo:question-unsent:v1"),
  ),
);

/**
 * The questions something was begun for in a conversation that waits. What did not leave stays
 * there: the message field of that conversation speaks to another bot.
 */
export const useWaitedQuestions = create<Record<string, WaitedQuestion>>()(
  persist(
    (): Record<string, WaitedQuestion> => ({}),
    onThisDevice<WaitedQuestion>("yunoo:question-waited:v1"),
  ),
);

export const isWaitedQuestion = (key: string) => useWaitedQuestions.getState()[key] !== undefined;

/** Remembers where a question was last answered: a conversation that waits, or its own for null. */
export function placeQuestion(key: string, place: WaitedQuestion | null) {
  if (useWaitedQuestions.getState()[key]?.waiting === place?.waiting) return;
  useWaitedQuestions.setState(
    (state) => (place === null ? withoutQuestion(state, key) : { ...state, [key]: place }),
    true,
  );
}

export const keepUnsentText = (key: string, texts: AnswerTexts) =>
  useUnsentAnswerText.setState((state) => withUnsentText(state, key, texts), true);

export function forgetAnswerDraft(key: string) {
  usePendingUserInputAnswers.setState((state) => withoutQuestion(state, key), true);
  usePendingUserInputQuestionIndex.setState((state) => withoutQuestion(state, key), true);
}

export const forgetUnsentText = (key: string) =>
  useUnsentAnswerText.setState((state) => withoutQuestion(state, key), true);

/** Questions the person closes from here with the cross: what they had typed goes with it. */
export const dismissedHere = new Set<string>();

/** Shared by every card of a question, so two of them never send two answers. */
export const useAnswerSends = create<Record<string, AnswerSend>>(() => ({}));

/** Takes the right to answer; false while an answer leaves, or once the question is closed. */
export function claimAnswer(key: string, option: string | null = null): boolean {
  if (!mayAnswer(useAnswerSends.getState()[key])) return false;
  useAnswerSends.setState({ [key]: { status: "sending", option } });
  return true;
}

export const endAnswer = (key: string, end: AnswerSend | null) =>
  end === null
    ? useAnswerSends.setState((state) => withoutQuestion(state, key), true)
    : useAnswerSends.setState({ [key]: end });
