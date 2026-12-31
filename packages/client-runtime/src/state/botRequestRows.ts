import {
  BOT_ANSWERED_IN_PLACE_PREFIX,
  type Bot,
  type BotId,
  type BotMessage,
  botMailIdFromThreadMessage,
  isEndedWithoutReply,
  type RunId,
  type ThreadId,
} from "@yunoo/contracts";
import type { SentBotMail } from "@yunoo/shared/toolOutput";
import { type M, mFallback, msg, part, plural } from "gt-i18n";

import { formatConjunctionList } from "../listFormat.ts";
import { botMailEssential, clearSubject, plainBotText } from "./botMailLine.ts";
import type { OpenBotRequest } from "./botRequestAtoms.ts";
import { isGivenUp, isStillWaiting, type KnownBotMail, replyToRequest } from "./botRequests.ts";

// How a conversation shows what its agent asked other bots, the same on every client: which
// requests share a line, which replies that line stands for, and what it says.

interface RequestsLine {
  readonly index: number;
  readonly runId: RunId | null;
  requests: ReadonlyArray<SentBotMail>;
}

/**
 * Gives what the agent asked other bots one line, where the first request left. Requests of the same
 * turn with only its work between them share it, and it stands for the replies they got.
 */
export function joinBotRequests<Row>(
  rows: ReadonlyArray<Row>,
  mail: Pick<KnownBotMail, "requestIds" | "requestByReply"> | null,
  read: {
    /** What a row of requests asked; null for any other row. */
    readonly asked: (
      row: Row,
    ) => { readonly runId: RunId | null; readonly requests: ReadonlyArray<SentBotMail> } | null;
    readonly withRequests: (row: Row, requests: ReadonlyArray<SentBotMail>) => Row;
    /** A step of the work, which does not part two requests. */
    readonly isStep: (row: Row) => boolean;
    /** The mail a row shows, when the line of its request may stand for it. */
    readonly replyId: (row: Row) => string | null;
    /** What stays of a reply its request's line shows. */
    readonly rest: (row: Row) => Row | null;
  },
): Row[] {
  const result: Row[] = [];
  const known = new Set<string>();
  let line: RequestsLine | null = null;
  for (const row of rows) {
    const asked = read.asked(row);
    if (asked !== null) {
      const requests = asked.requests.filter(
        ({ messageId, type }) => type !== null || mail?.requestIds.has(messageId) === true,
      );
      if (requests.length === 0) continue;
      for (const { messageId } of requests) known.add(messageId);
      if (line !== null && line.runId === asked.runId) {
        line.requests = [...line.requests, ...requests];
        result[line.index] = read.withRequests(result[line.index] ?? row, line.requests);
      } else {
        line = { index: result.length, runId: asked.runId, requests };
        result.push(row);
      }
      continue;
    }
    if (!read.isStep(row)) line = null;
    const replyId = read.replyId(row);
    const requestId = replyId === null ? undefined : mail?.requestByReply.get(replyId);
    if (requestId === undefined || !known.has(requestId)) {
      result.push(row);
      continue;
    }
    const rest = read.rest(row);
    if (rest !== null) result.push(rest);
  }
  return result;
}

/**
 * Leaves out what told the bot that the owner answered a question in its place: the question's own
 * line says it, unless that line is not here or its mail is gone.
 */
export function withoutInPlaceNotices<Row>(
  rows: ReadonlyArray<Row>,
  mail: Pick<KnownBotMail, "answersInPlace"> | null,
  read: {
    /** The message the reader was led to: it shows. */
    readonly foundMessageId: string | null | undefined;
    /** The message the thread received that a row shows; null for any other row. */
    readonly receivedId: (row: Row) => string | null;
    /** What stays of a notice that leaves. */
    readonly rest: (row: Row) => Row | null;
  },
): Row[] {
  const received = new Set<string>();
  return rows.flatMap((row): Row[] => {
    const id = read.receivedId(row);
    if (id === null) return [row];
    const mailId = botMailIdFromThreadMessage(id);
    if (mailId !== null) received.add(mailId);
    if (!id.startsWith(BOT_ANSWERED_IN_PLACE_PREFIX) || id === read.foundMessageId) return [row];
    // Until the mail is known, the notice is not drawn: it would leave a moment later.
    const answers = mail?.answersInPlace;
    if (answers) {
      const questionId = answers.get(id.slice(BOT_ANSWERED_IN_PLACE_PREFIX.length));
      if (questionId === undefined || !received.has(questionId)) return [row];
    }
    const rest = read.rest(row);
    return rest === null ? [] : [rest];
  });
}

/** One request of a line, from what the conversation, the mail and the bots still know of it. */
export interface AskedBot {
  readonly requestId: string;
  /** Undefined once an answered request left the mail. */
  readonly message: BotMessage | undefined;
  readonly botId: BotId | null;
  /** Null for a bot nothing names any more. */
  readonly name: string | null;
  /** The bot that asked; empty once nothing names it. */
  readonly askedBy: string;
  readonly askedById: BotId | null;
  /** The essential of what was asked. */
  readonly text: string;
  readonly reply: BotMessage | null;
  readonly taskId: ThreadId | null;
  /** `unknown`: the mail no longer has the request, and no reply to it. */
  readonly outcome: "answered" | "unanswered" | "waiting" | "unknown";
  /** The person went on without its reply, while it still works. */
  readonly givenUp: boolean;
}

export function askedBot(
  { messageId, to }: SentBotMail,
  requests: ReadonlyArray<OpenBotRequest>,
  mail: ReadonlyArray<BotMessage>,
  bots: ReadonlyArray<Pick<Bot, "id" | "name">>,
): AskedBot {
  const request = requests.find(({ message }) => message.id === messageId);
  const message = request?.message;
  const reply = request ? request.reply : replyToRequest(mail, messageId);
  const botId = message?.toBotId ?? reply?.fromBotId ?? null;
  const askerId = message?.fromBotId ?? reply?.toBotId;
  const nameOf = (id: BotId | null | undefined) => bots.find((bot) => bot.id === id)?.name;
  const name = nameOf(botId) ?? to ?? botId;
  return {
    requestId: messageId,
    message,
    botId,
    name: name === null ? null : plainBotText(name),
    askedBy: plainBotText(nameOf(askerId) ?? askerId ?? ""),
    askedById: askerId ?? null,
    text: message === undefined ? clearSubject(reply?.subject ?? "") : botMailEssential(message),
    reply,
    taskId: message?.toThreadId ?? reply?.fromThreadId ?? null,
    outcome:
      request !== undefined
        ? request.outcome === "waiting" && !isStillWaiting(request)
          ? "unanswered"
          : request.outcome
        : reply === null
          ? "unknown"
          : isEndedWithoutReply(reply)
            ? "unanswered"
            : "answered",
    givenUp:
      request !== undefined &&
      isGivenUp(request) &&
      request.task?.kind !== "stopped" &&
      request.task?.kind !== "closed",
  };
}

const NAMED_BOTS = 3;

/** What the line of several requests says: whom the agent asked, then who replied. */
export function botRequestsLabel(
  asked: ReadonlyArray<AskedBot>,
  locale: string,
  resolve: M = mFallback,
): string {
  const namesOf = (among: ReadonlyArray<AskedBot>) => [
    ...new Set(among.map(({ name }) => name ?? resolve(msg`a bot`))),
  ];
  const nameList = (names: ReadonlyArray<string>) => formatConjunctionList(names, locale, resolve);
  const all = namesOf(asked);
  const answered = asked.filter(({ outcome }) => outcome === "answered");
  const unanswered = asked.filter(({ outcome }) => outcome === "unanswered");
  if (answered.length + unanswered.length < asked.length) {
    return all.length > NAMED_BOTS
      ? resolve(msg`I asked ${{ count: all.length }} bots`)
      : resolve(msg`I asked ${{ names: nameList(all) }}`);
  }
  // The owner's answer is not the bot's: no name can carry it.
  if (answered.some(({ reply }) => reply?.fromOwner)) {
    return resolve(
      msg`${plural(
        { count: answered.length },
        {
          one: part`${{ count: answered.length }} of ${{ total: asked.length }} replies`,
          other: part`${{ count: answered.length }} of ${{ total: asked.length }} replies`,
        },
      )}`,
    );
  }
  if (unanswered.length === 0) {
    return all.length > NAMED_BOTS
      ? resolve(msg`${{ count: all.length }} bots replied`)
      : resolve(
          msg`${plural(
            { count: all.length },
            {
              one: part`${{ names: nameList(all) }} replied`,
              other: part`${{ names: nameList(all) }} replied`,
            },
          )}`,
        );
  }
  if (answered.length === 0) {
    return all.length > NAMED_BOTS
      ? resolve(msg`${{ count: all.length }} bots did not reply`)
      : resolve(
          msg`${plural(
            { count: all.length },
            {
              one: part`${{ names: nameList(all) }} did not reply`,
              other: part`${{ names: nameList(all) }} did not reply`,
            },
          )}`,
        );
  }
  // The same bot can have answered one request and not another: names would then contradict.
  const replied = namesOf(answered);
  const silent = namesOf(unanswered);
  return all.length > NAMED_BOTS || replied.some((name) => silent.includes(name))
    ? resolve(
        msg`${{ answered: answered.length }} of ${{ count: asked.length }} requests got a reply`,
      )
    : resolve(
        msg`${plural(
          { count: replied.length },
          {
            one: part`${{ names: nameList(replied) }} replied, not ${{ silent: nameList(silent) }}`,
            other: part`${{ names: nameList(replied) }} replied, not ${{ silent: nameList(silent) }}`,
          },
        )}`,
      );
}
