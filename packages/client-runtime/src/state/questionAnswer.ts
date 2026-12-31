import {
  type BotId,
  INBOX_ANSWER_LIMIT,
  type OrchestrationV2UserInputQuestion,
  type ProviderUserInputAnswers,
  type RuntimeRequestId,
  type ThreadId,
} from "@yunoo/contracts";
import { type M, mFallback, msg } from "gt-i18n";

import {
  isClosedQuestionError,
  isDispatchCommandError,
  isUnansweredQuestionError,
} from "../errors/closedQuestion.ts";
import { thrownErrorMessage } from "../errors/translatable.ts";
import type { PendingUserInputDraftAnswer } from "./pendingUserInput.ts";

// The rules of an answer to a bot's question, the same on every client: what was begun, what did
// not leave, and its one way to the server. Each client keeps them under `userInputDraftKey`.

/** How many questions a device keeps what was begun for: the oldest go first. */
export const KEPT_QUESTIONS = 50;

type ByQuestion<Value> = Readonly<Record<string, Value>>;

export const withoutQuestion = <Value>(
  record: ByQuestion<Value>,
  key: string,
): Record<string, Value> =>
  Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));

/** What was typed and picked, by question id. */
export type AnswerDrafts = Readonly<Record<string, PendingUserInputDraftAnswer>>;

/** Texts typed as answers, by question id. */
export type AnswerTexts = Readonly<Record<string, ReadonlyArray<string>>>;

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

export const typedTexts = (answers: AnswerDrafts | undefined): AnswerTexts =>
  Object.fromEntries(
    Object.entries(answers ?? {}).flatMap(([id, { customAnswer }]) => {
      const text = customAnswer?.trim() ?? "";
      return text === "" ? [] : [[id, [text]]];
    }),
  );

/** Adds texts to those a question kept, each once; it becomes the latest. */
export function withUnsentText(
  state: ByQuestion<AnswerTexts>,
  key: string,
  texts: AnswerTexts,
): Record<string, AnswerTexts> {
  if (Object.keys(texts).length === 0) return state;
  const kept: Record<string, ReadonlyArray<string>> = { ...state[key] };
  for (const [id, added] of Object.entries(texts)) {
    kept[id] = [...new Set([...(kept[id] ?? []), ...added])];
  }
  return { ...withoutQuestion(state, key), [key]: kept };
}

type GivenAnswer = ProviderUserInputAnswers[string] | undefined;

/** Whether an answer has this text: whole, or as far as the inbox keeps it. */
const has = (given: GivenAnswer, text: string): boolean =>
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
  texts: AnswerTexts,
): ReadonlyArray<string> =>
  Object.entries(texts).flatMap(([id, kept]) => kept.filter((text) => !has(answers?.[id], text)));

/** What was typed and is not part of the answer the server took; all of it when it took none. */
export const textsLeftBehind = (
  typed: AnswerDrafts | undefined,
  taken: ProviderUserInputAnswers | null,
): AnswerTexts =>
  Object.fromEntries(
    Object.entries(typedTexts(typed)).filter(
      ([id, kept]) => textsNotIn(taken, { [id]: kept }).length > 0,
    ),
  );

/** One answer's way to the server. Without one, nothing was sent from this device. */
export type AnswerSend =
  /** `option` is the choice that was picked, null for a text or several answers. */
  | { readonly status: "sending"; readonly option: string | null }
  | { readonly status: "failed"; readonly message: string }
  /** The question is closed: by this answer, or by one that came first. */
  | { readonly status: "closed"; readonly here: boolean };

/** False while an answer leaves, or once the question is closed: one answer leaves, once. */
export const mayAnswer = (send: AnswerSend | undefined): boolean =>
  send?.status !== "sending" && send?.status !== "closed";

/**
 * What became of an answer that was not taken: its question is closed, answered first or by nobody,
 * or it failed and can be sent again.
 */
export function answerFailure(
  failure: Parameters<typeof thrownErrorMessage>[0],
  resolve: M = mFallback,
):
  | { readonly status: "closed"; readonly answered: boolean; readonly message: string }
  | { readonly status: "failed"; readonly message: string } {
  if (isClosedQuestionError(failure)) {
    return {
      status: "closed",
      answered: !isUnansweredQuestionError(failure),
      message:
        thrownErrorMessage(failure, resolve) ??
        resolve(msg("This question is no longer waiting for an answer.")),
    };
  }
  // Only the server's own refusal proves that it does not have the answer.
  const refusal = isDispatchCommandError(failure) ? thrownErrorMessage(failure, resolve) : null;
  return {
    status: "failed",
    message:
      refusal === null
        ? resolve(
            msg(
              "We could not confirm that the answer went through. Nothing is lost: send it again, only the first one counts.",
            ),
          )
        : resolve(
            msg`The answer did not go through: ${{ reason: refusal }} Nothing is lost: send it again.`,
          ),
  };
}
