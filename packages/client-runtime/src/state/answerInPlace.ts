import {
  BOT_ANSWER_IN_PLACE_MAX_LENGTH,
  BotAnswerInPlaceError,
  type BotId,
  type BotMessage,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { type M, mFallback, msg } from "gt-i18n";

import { thrownErrorMessage } from "../errors/translatable.ts";
import { botMailEssential, isEndNotice, plainBotText } from "./botMailLine.ts";
import { type BotMailState, type BotMailView, inPlaceAnswerText } from "./botMailRows.ts";
import { botTaskState, replyToRequest } from "./botRequests.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { type AnswerDrafts, type AnswerSend, typedTexts } from "./questionAnswer.ts";

// The rules of an answer the person gives to a question between two bots, in place of the one that
// was asked, the same on every client.

/** The one field of the answer, among the answers a device keeps. */
export const IN_PLACE_FIELD = "in-place";

/** What a device keeps the answer under, for the task that has the question and the thread that asked. */
export const inPlaceAnswerKey = (environmentId: EnvironmentId, questionId: string) =>
  `${IN_PLACE_FIELD}:${environmentId}:${questionId}`;

/** Whether a message is a question that still takes the person's answer. */
export const takesAnswerInPlace = (message: BotMessage | undefined): boolean =>
  message?.type === "question" && message.status === "delivered";

/** What would leave of a text. */
export function answerToSend(text: string) {
  const given = text.trim();
  const tooLong = given.length > BOT_ANSWER_IN_PLACE_MAX_LENGTH;
  return { given, tooLong, ready: given !== "" && !tooLong };
}

const isAnswerInPlaceError = Schema.is(BotAnswerInPlaceError);

/**
 * Why an answer was not taken. The text stays in its field, even when another answer came first:
 * that one may still fail on its way, and the question then waits again.
 */
export function inPlaceFailure(
  failure: Parameters<typeof thrownErrorMessage>[0],
  resolve: M = mFallback,
): Extract<AnswerSend, { readonly status: "failed" }> {
  const failed = (message: string) => ({ status: "failed", message }) as const;
  switch (isAnswerInPlaceError(failure) ? failure.reason : null) {
    case "answered":
      return failed(
        resolve(msg("Another answer is already on its way. Yours did not leave: it stays here.")),
      );
    case "closed":
      return failed(
        resolve(msg("This question no longer waits for an answer. Your text did not leave.")),
      );
    case "failed":
      return failed(
        resolve(
          msg`The answer did not go through: ${{ reason: thrownErrorMessage(failure, resolve) ?? "" }} Nothing is lost: send it again.`,
        ),
      );
    case null:
      // Without the server's own word, it may have the answer.
      return failed(
        resolve(
          msg(
            "We could not confirm that the answer went through. Nothing is lost: send it again, only the first one counts.",
          ),
        ),
      );
  }
}

/** Whether the bot asked is at work on its answer, or its last words are about to be one. */
export function botWillAnswer(
  askedAt: string,
  shell: EnvironmentThreadShell | null,
  now: number,
): boolean {
  if (shell === null) return false;
  const { kind } = botTaskState({ createdAt: askedAt }, shell, true, now);
  // The reply arrives a moment after the turn that wrote it.
  return (
    kind === "working" ||
    kind === "queued" ||
    (kind === "ending" && shell.latestRun?.status === "completed")
  );
}

/** What a line of mail answers: a question of the thread that shows it. */
export interface AskedQuestion {
  readonly id: string;
  readonly by: string;
  readonly byBotId: BotId | null;
  readonly text: string;
}

/** Who ended a question between two bots, for the person who answered it or had begun to. */
export interface QuestionEnd {
  /** `bot`: the one asked was first. */
  readonly by: "person" | "bot";
  readonly body: string;
  readonly text: string;
  readonly asker: string;
  readonly askerBotId: BotId | null;
  readonly replaced: string;
}

/** The question a line of mail shows, or answers; null for any other mail. */
export const questionOfMail = (view: BotMailView, asked?: AskedQuestion): string | null =>
  asked?.id ?? (view.type === "question" ? view.id : null);

/**
 * How a question between two bots ended, for a line that shows the question or its answer: by the
 * person in place of the bot asked, or by that bot while they were writing.
 */
export function questionEnd(
  input: {
    readonly view: BotMailView;
    readonly asked?: AskedQuestion | undefined;
    readonly mail: ReadonlyArray<BotMessage>;
    /** The bot of the thread that shows it. */
    readonly reader: { readonly id: BotId | null; readonly name: string | null };
    /** What this device keeps of the person's own answer. */
    readonly typed: AnswerDrafts | undefined;
    readonly opened: boolean;
    readonly send: AnswerSend | undefined;
  },
  resolve: M = mFallback,
): {
  /** Null for any other end, and before it. */
  readonly answered: QuestionEnd | null;
  /** The person's words that did not leave. */
  readonly unsent: string | null;
} {
  const { asked, mail, opened, reader, send, typed, view } = input;
  const isQuestion = view.type === "question";
  const answer = isQuestion ? replyToRequest(mail, view.id) : view.type === "reply" ? view : null;
  const reply = answer !== null && !isEndNotice(answer) ? answer : null;
  const text = Object.values(typedTexts(typed)).flat().join("\n\n");
  const fromOwner = reply?.fromOwner === true;
  // While an answer leaves, nobody knows yet that it did not; nor is one that arrived unsent.
  const unsent =
    text === "" || send?.status === "sending" || (fromOwner && reply?.body === text) ? null : text;
  // They had begun to answer, and the bot was first.
  const late = !fromOwner && (opened || unsent !== null);
  if (reply === null || !(fromOwner || late)) return { answered: null, unsent };
  const readerName = plainBotText(reader.name ?? reader.id ?? resolve(msg`a bot`));
  const sender = plainBotText(view.senderName);
  return {
    answered: {
      by: fromOwner ? "person" : "bot",
      body: reply.body,
      text: fromOwner ? inPlaceAnswerText(reply.body) : botMailEssential(reply),
      asker: isQuestion ? sender : (asked?.by ?? readerName),
      askerBotId: isQuestion ? view.senderBotId : (asked?.byBotId ?? reader.id),
      replaced: isQuestion ? readerName : sender,
    },
    unsent,
  };
}

/** The line of such an end as plain text, for a screen reader. */
export const questionEndText = (
  { asker, by, replaced, text }: QuestionEnd,
  resolve: M = mFallback,
): string =>
  by === "person"
    ? resolve(msg`You answered ${{ asker }} in place of ${{ replaced }}: ${{ text }}`)
    : resolve(msg`${{ replaced }} answered ${{ asker }} before you: ${{ text }}`);

/** What the card of a question between bots says; null once a line takes its place. */
export function questionCardState(input: {
  readonly questionId: string;
  readonly state: BotMailState | undefined;
  readonly mail: ReadonlyArray<BotMessage>;
  readonly end: ReturnType<typeof questionEnd>;
}): Exclude<BotMailState, "calm"> | null {
  const { end, mail, questionId, state } = input;
  if (state === undefined || state === "calm") return null;
  // The person's answer is on its way: the card says so until it arrived.
  const leaves = mail.some(
    ({ fromOwner, inReplyTo, status }) =>
      fromOwner === true && inReplyTo === questionId && status === "sent",
  );
  if (leaves) return "waiting";
  // Seen open, it stays, unless the person had begun to answer: its line has their words.
  return state === "answered" && (end.answered !== null || end.unsent !== null) ? null : state;
}
