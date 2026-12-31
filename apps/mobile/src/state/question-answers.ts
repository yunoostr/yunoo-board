import { useAtomValue } from "@effect/atom-react";
import type { PendingUserInputDraftAnswer } from "@yunoo/client-runtime/state/pending-user-input";
import {
  type AnswerDrafts,
  type AnswerSend,
  type AnswerTexts,
  KEPT_QUESTIONS,
  mayAnswer,
  type WaitedQuestion,
  withoutQuestion,
  withUnsentText,
} from "@yunoo/client-runtime/state/questionAnswer";
import {
  BotId,
  OrchestrationV2UserInputQuestion,
  type ProviderUserInputAnswers,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./atom-registry";
import { createStoredState } from "./stored-state";

// What was begun and sent as answers to bots' questions, keyed by `userInputDraftKey`: the thread
// that asks and its request, wherever the question shows.

const StoredAnswers = Schema.Struct({
  /** Edited answers by question id; suggested answers are not stored. */
  drafts: Schema.Record(
    Schema.String,
    Schema.Record(
      Schema.String,
      Schema.Struct({
        selectedOptionValues: Schema.optionalKey(Schema.Array(Schema.String)),
        customAnswer: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  /** Which question of a request is on screen. */
  steps: Schema.Record(Schema.String, Schema.Number),
  /** Texts typed as answers that did not go: a choice, or someone else, came first. */
  unsent: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Array(Schema.String))),
  /**
   * The questions something was begun for in a conversation that waits. What did not leave stays
   * there: the message field of that conversation speaks to another bot.
   */
  waited: Schema.Record(
    Schema.String,
    Schema.Struct({
      waiting: Schema.String,
      threadId: ThreadId,
      botId: Schema.NullOr(BotId),
      requestId: RuntimeRequestId,
      createdAt: Schema.String,
      questions: Schema.Array(OrchestrationV2UserInputQuestion),
    }),
  ),
});

type ByQuestion<Value> = Readonly<Record<string, Value>>;
interface QuestionAnswers {
  readonly drafts: ByQuestion<AnswerDrafts>;
  readonly steps: ByQuestion<number>;
  readonly unsent: ByQuestion<AnswerTexts>;
  readonly waited: ByQuestion<WaitedQuestion>;
}

const store = createStoredState<QuestionAnswers>({
  fileName: "question-answers.json",
  empty: { drafts: {}, steps: {}, unsent: {}, waited: {} },
  decode: Schema.decodeUnknownSync(Schema.fromJsonString(StoredAnswers)),
});

export const questionAnswersAtom = store.atom;
export const loadQuestionAnswers = store.load;
export const whenQuestionAnswersLoaded = store.whenLoaded;
export const readQuestionAnswers = store.get;
/** Writes what changed now, as before the app goes. */
export const persistQuestionAnswers = store.persist;

/** Changes one part, whose oldest questions go past the limit. */
function patch<Part extends keyof QuestionAnswers>(
  part: Part,
  change: (state: QuestionAnswers[Part]) => QuestionAnswers[Part],
) {
  store.update((state) => {
    const next = change(state[part]);
    if (next === state[part]) return state;
    const entries = Object.entries(next);
    return {
      ...state,
      [part]:
        entries.length > KEPT_QUESTIONS ? Object.fromEntries(entries.slice(-KEPT_QUESTIONS)) : next,
    };
  });
}

const dropped = <Value>(state: ByQuestion<Value>, key: string): ByQuestion<Value> =>
  key in state ? withoutQuestion(state, key) : state;

export const changeAnswerDraft = (
  key: string,
  questionId: string,
  change: (draft: PendingUserInputDraftAnswer | undefined) => PendingUserInputDraftAnswer,
) =>
  patch("drafts", (state) => ({
    // The latest goes last: the oldest are the first to be dropped.
    ...withoutQuestion(state, key),
    [key]: { ...state[key], [questionId]: change(state[key]?.[questionId]) },
  }));

export const pruneAnswerDrafts = (
  prune: <Value>(state: Record<string, Value>) => Record<string, Value>,
) => {
  patch("drafts", prune);
  patch("steps", prune);
};

export const showQuestionStep = (key: string, step: number) =>
  patch("steps", (state) => ({ ...withoutQuestion(state, key), [key]: Math.max(0, step) }));

export function forgetAnswerDraft(key: string) {
  patch("drafts", (state) => dropped(state, key));
  patch("steps", (state) => dropped(state, key));
}

export const keepUnsentText = (key: string, texts: AnswerTexts) =>
  patch("unsent", (state) => withUnsentText(state, key, texts));

export const forgetUnsentText = (key: string) => patch("unsent", (state) => dropped(state, key));

export const isWaitedQuestion = (key: string) => store.get().waited[key] !== undefined;

/** Remembers where a question was last answered: a conversation that waits, or its own for null. */
export const placeQuestion = (key: string, place: WaitedQuestion | null) =>
  patch("waited", (state) => {
    if (state[key]?.waiting === place?.waiting) return state;
    return place === null ? withoutQuestion(state, key) : { ...state, [key]: place };
  });

/** Questions the person closes from here with the cross: what they had typed goes with it. */
export const dismissedHere = new Set<string>();

/** The last answer that left from here for a question, whose confirmation can be lost. */
const lastSent = new Map<string, ProviderUserInputAnswers>();

/** Null for an answer with files, which the server's copy cannot always be compared with. */
export function rememberSentAnswer(key: string, answers: ProviderUserInputAnswers | null) {
  if (answers === null) lastSent.delete(key);
  else lastSent.set(key, answers);
}

/** Whether the answer the server kept is, to the letter, the one that left from here. */
export function isSentAnswer(key: string, kept: ProviderUserInputAnswers | null): boolean {
  const sent = lastSent.get(key);
  if (sent === undefined || kept === null) return false;
  const ids = Object.keys(sent);
  return (
    ids.length === Object.keys(kept).length &&
    ids.every((id) => JSON.stringify(sent[id]) === JSON.stringify(kept[id]))
  );
}

/** Shared by every card of a question, so two of them never send two answers. */
const answerSendsAtom = Atom.make<ByQuestion<AnswerSend>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:answer-sends"),
);

export const useAnswerSend = (key: string): AnswerSend | undefined =>
  useAtomValue(answerSendsAtom, (sends) => sends[key]);

export const readAnswerSend = (key: string): AnswerSend | undefined =>
  appAtomRegistry.get(answerSendsAtom)[key];

export const endAnswer = (key: string, end: AnswerSend | null) =>
  appAtomRegistry.update(answerSendsAtom, (sends) =>
    end === null ? withoutQuestion(sends, key) : { ...sends, [key]: end },
  );

/** Takes the right to answer; false while an answer leaves, or once the question is closed. */
export function claimAnswer(key: string, option: string | null = null): boolean {
  if (!mayAnswer(readAnswerSend(key))) return false;
  endAnswer(key, { status: "sending", option });
  return true;
}
