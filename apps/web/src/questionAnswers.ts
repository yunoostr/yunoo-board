import type { PendingUserInputDraftAnswer } from "@yunoo/client-runtime/state/pending-user-input";
import {
  type BotId,
  INBOX_ANSWER_LIMIT,
  type OrchestrationV2UserInputQuestion,
  type ProviderUserInputAnswers,
  type RuntimeRequestId,
  type ThreadId,
} from "@yunoo/contracts";
import { create } from "zustand";
import { createJSONStorage, persist, type PersistStorage } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

// What was begun and sent as answers to bots' questions, keyed by `userInputDraftKey`: the thread
// that asks and its request, wherever the question shows.

/** How many questions keep what was begun: the oldest go first. */
const KEPT = 50;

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
        state: Object.fromEntries([...others, ...changed].slice(-KEPT)),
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

type Texts = Readonly<Record<string, ReadonlyArray<string>>>;

/** Texts typed as answers that did not go, by question id: a choice, or someone else, came first. */
export const useUnsentAnswerText = create<Record<string, Texts>>()(
  persist((): Record<string, Texts> => ({}), onThisDevice<Texts>("yunoo:question-unsent:v1")),
);

/** A question of a bot, where another conversation that waits for it showed it last. */
export interface WaitedQuestion {
  /** The `scopedThreadKey` of that conversation. */
  readonly waiting: string;
  readonly threadId: ThreadId;
  readonly botId: BotId | null;
  readonly requestId: RuntimeRequestId;
  readonly createdAt: string;
  readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
}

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
    (state) => (place === null ? without(state, key) : { ...state, [key]: place }),
    true,
  );
}

const without = <Value>(record: Record<string, Value>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));

export const typedTexts = (answers: Answers | undefined): Texts =>
  Object.fromEntries(
    Object.entries(answers ?? {}).flatMap(([id, { customAnswer }]) => {
      const text = customAnswer?.trim() ?? "";
      return text === "" ? [] : [[id, [text]]];
    }),
  );

export function keepUnsentText(key: string, texts: Texts) {
  if (Object.keys(texts).length === 0) return;
  useUnsentAnswerText.setState((state) => {
    const kept: Record<string, ReadonlyArray<string>> = { ...state[key] };
    for (const [id, added] of Object.entries(texts)) {
      kept[id] = [...new Set([...(kept[id] ?? []), ...added])];
    }
    return { ...without(state, key), [key]: kept };
  }, true);
}

/** Whether an answer has this text: whole, or as far as the inbox keeps it. */
const has = (given: unknown, text: string): boolean =>
  Array.isArray(given)
    ? given.some((one) => has(one, text))
    : typeof given === "string" &&
      (given.trim() === text ||
        (given.length === INBOX_ANSWER_LIMIT &&
          given.endsWith("…") &&
          text.startsWith(given.slice(0, -1).trim())));

/** The texts that no answer to their own question has. */
export const textsNotIn = (
  answers: ProviderUserInputAnswers | null,
  texts: Texts,
): ReadonlyArray<string> =>
  Object.entries(texts).flatMap(([id, kept]) => kept.filter((text) => !has(answers?.[id], text)));

export function forgetAnswerDraft(key: string) {
  usePendingUserInputAnswers.setState((state) => without(state, key), true);
  usePendingUserInputQuestionIndex.setState((state) => without(state, key), true);
}

export const forgetUnsentText = (key: string) =>
  useUnsentAnswerText.setState((state) => without(state, key), true);

/** Questions the person closes from here with the cross: what they had typed goes with it. */
export const dismissedHere = new Set<string>();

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
