import {
  type Bot,
  type BotId,
  BOT_ANSWERED_IN_PLACE_PREFIX,
  type BotMessage,
  botMailIdFromThreadMessage,
  type OrchestrationV2TurnItem,
  THREAD_GIVEN_MESSAGE_PREFIX,
  THREAD_GIVEN_SUMMARY,
  type ThreadId,
} from "@yunoo/contracts";
import { type M, mFallback, msg } from "gt-i18n";

import { notificationSummary } from "../errors/providerFailure.ts";
import { formatConjunctionList } from "../listFormat.ts";
import {
  botMailEssential,
  botMailPreview,
  clearSubject,
  isEndNotice,
  plainBotText,
  type ReceivedBotMail,
  receivedBotMail,
} from "./botMailLine.ts";
import type { KnownBotMail } from "./botRequests.ts";

// How a conversation shows the mail its bot received from others, the same on every client: what
// waits for an answer, what reads as one line, and who wrote it.

interface MailMessage {
  readonly id: string;
  readonly text: string;
}

const receivedMail = new WeakMap<MailMessage, { readonly mail: ReceivedBotMail | null }>();

/** The bot mail a message of the thread carries, as its own text has it; read once per message. */
function receivedMailOf(message: MailMessage): ReceivedBotMail | null {
  const known = receivedMail.get(message);
  if (known !== undefined) return known.mail;
  const mail = receivedBotMail(message);
  receivedMail.set(message, { mail });
  return mail;
}

/** From this many messages in a row, bot mail reads as one line. */
const MAILS_IN_GROUP = 4;

/**
 * Marks, among the expanded groups, a message the reader opened on its own: no group closes over it,
 * even once more mail comes.
 */
export const botMailApartKey = (messageId: string) => `bot-mail-apart:${messageId}`;

/**
 * Marks, the same way, a question the reader saw wait: its answer leaves it as it is, since a
 * smaller one would move what they read and bring them back to the end.
 */
export const botQuestionSeenKey = (messageId: string) => `bot-question-seen:${messageId}`;

/**
 * A question still without an answer (`unsure` before the mail tells), one answered since it was on
 * screen, or anything else.
 */
export type BotMailState = "waiting" | "unsure" | "answered" | "calm";

/** What a message received by the thread is as bot mail; null for one that is not. */
export function botMailState(
  message: MailMessage,
  mail: Pick<KnownBotMail, "openQuestions"> | null,
  marks: ReadonlySet<string> | undefined,
): BotMailState | null {
  const id = botMailIdFromThreadMessage(message.id);
  if (id === null) return null;
  const openQuestions = mail?.openQuestions ?? null;
  if (openQuestions?.has(id)) return "waiting";
  if (marks?.has(botQuestionSeenKey(message.id))) return "answered";
  const type = receivedMailOf(message)?.type;
  if (type === undefined) return null;
  return openQuestions === null && type === "question" ? "unsure" : "calm";
}

/** Whether a group may take a message: nobody waits for it, and it draws no line of its own above. */
export const joinsBotMailGroup = (input: {
  readonly message: MailMessage;
  readonly state: BotMailState | null | undefined;
  readonly item: OrchestrationV2TurnItem | undefined;
  readonly marks: ReadonlySet<string> | undefined;
}): boolean =>
  input.state === "calm" &&
  input.marks?.has(botMailApartKey(input.message.id)) !== true &&
  !(
    input.item?.type === "user_message" &&
    (input.item.freshContext === true || input.item.modelSwitch !== undefined)
  );

/** Puts rows of mail that came one after the other behind one row, from four of them. */
export function groupBotMail<Row, Mail extends Row>(
  rows: ReadonlyArray<Row>,
  joins: (row: Row) => row is Mail,
  group: (mails: readonly [Mail, ...Mail[]]) => Row,
): Row[] {
  const result: Row[] = [];
  let series: Mail[] = [];
  const endSeries = () => {
    const [first, ...others] = series;
    if (first === undefined || series.length < MAILS_IN_GROUP) result.push(...series);
    else result.push(group([first, ...others]));
    series = [];
  };
  for (const row of rows) {
    if (joins(row)) {
      series.push(row);
      continue;
    }
    endSeries();
    result.push(row);
  }
  endSeries();
  return result;
}

/** A group's row, and what it keeps its open state under: older mail can join it from above. */
export const botMailGroupId = (messageId: string) => `bot-mail-group:${messageId}`;

/** A message from a bot, from the environment's mail or, once it left it, from the thread's own text. */
export interface BotMailView extends Pick<
  BotMessage,
  "id" | "type" | "subject" | "body" | "links" | "fromOwner"
> {
  readonly senderName: string;
  readonly senderBotId: BotId | null;
  readonly senderThreadId: ThreadId | null;
  readonly createdAt: string;
}

type NamedBot = Pick<Bot, "id" | "name">;

export const storedMailView = (
  message: BotMessage,
  bots: ReadonlyArray<NamedBot>,
): BotMailView => ({
  ...message,
  senderName: bots.find((bot) => bot.id === message.fromBotId)?.name ?? message.fromBotId,
  senderBotId: message.fromBotId,
  senderThreadId: message.fromThreadId,
});

/** The bot mail a thread message carries; null when the message is anything else. */
export function botMailView(
  message: MailMessage & {
    readonly createdAt: string;
    readonly senderThreadId?: ThreadId | null | undefined;
  },
  mail: ReadonlyArray<BotMessage>,
  bots: ReadonlyArray<NamedBot>,
): BotMailView | null {
  const id = botMailIdFromThreadMessage(message.id);
  const stored = id === null ? undefined : mail.find((candidate) => candidate.id === id);
  const received = receivedMailOf(message);
  if (stored !== undefined) {
    const view = storedMailView(stored, bots);
    // A bot that is gone keeps the name it wrote under.
    const known = bots.some((bot) => bot.id === stored.fromBotId);
    return known || received === null ? view : { ...view, senderName: received.senderName };
  }
  return received === null
    ? null
    : {
        ...received,
        senderBotId: null,
        senderThreadId: message.senderThreadId ?? null,
        createdAt: message.createdAt,
      };
}

/** Enough of an answer to fill its line. */
const ANSWER_SOURCE = 1_000;

/** An answer the person gave in place of a bot, for one line: their own words, from the first. */
export const inPlaceAnswerText = (body: string) => plainBotText(body.slice(0, ANSWER_SOURCE));

/**
 * What a mail's line says: who, whether its task only ended or the person answered in its place, and
 * the essential.
 */
export function botMailLine(view: BotMailView): {
  readonly name: string;
  readonly kind: BotMessage["type"] | "ended" | "in-place";
  readonly text: string;
} {
  if (view.fromOwner === true) {
    return {
      name: plainBotText(view.senderName),
      kind: "in-place",
      text: inPlaceAnswerText(view.body),
    };
  }
  const ended = isEndNotice(view);
  return {
    name: plainBotText(view.senderName),
    kind: ended ? "ended" : view.type,
    text: ended ? clearSubject(view.subject) : botMailEssential(view),
  };
}

/** The same line as plain text, for a list of discussions or a screen reader. */
export function botMailLineText(
  { name, kind, text }: ReturnType<typeof botMailLine>,
  resolve: M = mFallback,
): string {
  switch (kind) {
    case "ended":
      return resolve(msg`${{ name }} did not reply: ${{ text }}`);
    case "in-place":
      return resolve(msg`You answered in place of ${{ name }}: ${{ text }}`);
    case "question":
      return resolve(msg`${{ name }} asks: ${{ text }}`);
    case "handoff":
      return resolve(msg`${{ name }} hands over: ${{ text }}`);
    case "reply":
      return resolve(msg`${{ name }} replies: ${{ text }}`);
  }
}

/**
 * A thread's last message on one line, as a list of discussions shows it: mail from another bot
 * reads as in the conversation, with its subject since the list has no more of it.
 */
export function messagePreviewLine(message: MailMessage, resolve: M = mFallback): string {
  // Written for the bot; its person reads what they did.
  if (message.id.startsWith(BOT_ANSWERED_IN_PLACE_PREFIX)) {
    return resolve(msg("You answered in its place"));
  }
  if (message.id.startsWith(THREAD_GIVEN_MESSAGE_PREFIX)) {
    return notificationSummary(THREAD_GIVEN_SUMMARY, resolve);
  }
  const written = message.text.trim().replace(/\s+/g, " ");
  const mail = botMailPreview({ id: message.id, text: written });
  if (mail === null) return written;
  const text = mail.subject === null ? "" : clearSubject(mail.subject);
  if (mail.senderName === null) return text === "" ? resolve(msg("Replied")) : text;
  const name = plainBotText(mail.senderName);
  if (mail.fromOwner) return resolve(msg`You answered in place of ${{ name }}`);
  if (text === "") return resolve(msg`Message from ${{ name }}`);
  return mail.type === null
    ? resolve(msg`Message from ${{ name }}: ${{ text }}`)
    : botMailLineText({ name, kind: mail.type, text }, resolve);
}

/**
 * The title of a task that a bot's mail opened, whose server wrote it in English. Only the words
 * between the subject and the name of a bot it knows change; the stored title stays.
 */
export function sentTaskTitle(
  title: string,
  bots: ReadonlyArray<Pick<Bot, "name">>,
  resolve: M = mFallback,
): string {
  const [end = null] = bots
    .map(({ name }) => ({ name, written: `, from ${name}` }))
    .filter(({ written }) => title.length > written.length && title.endsWith(written))
    .sort((left, right) => right.name.length - left.name.length);
  if (end === null) return title;
  const subject = title.slice(0, -end.written.length);
  return resolve(msg`${{ subject }}, from ${{ name: end.name }}`);
}

const NAMES_IN_GROUP = 3;

/** Who wrote a group of mail, each once: all of them, or the first two and how many more. */
export function botMailGroupNames(
  views: ReadonlyArray<BotMailView>,
  resolve: M = mFallback,
): {
  readonly names: ReadonlyArray<string>;
  readonly others: number;
} {
  const names = [
    ...new Set(
      views.map(({ fromOwner, senderName }) =>
        fromOwner === true
          ? resolve(msg({ context: "author of the user's own message" })`You`)
          : plainBotText(senderName),
      ),
    ),
  ];
  return names.length <= NAMES_IN_GROUP
    ? { names, others: 0 }
    : { names: names.slice(0, 2), others: names.length - 2 };
}

/** The same as plain text: "Inès, Marin and 3 others". */
export function botMailGroupSenders(
  views: ReadonlyArray<BotMailView>,
  locale: string,
  resolve: M = mFallback,
): string {
  const { names, others } = botMailGroupNames(views, resolve);
  return others === 0
    ? formatConjunctionList(names, locale, resolve)
    : resolve(msg`${{ names: names.join(", ") }} and ${{ others }} others`);
}

const FACES_IN_GROUP = 3;

/** One message of each bot to draw the faces of a group from. */
export const botMailGroupFaces = (views: ReadonlyArray<BotMailView>): ReadonlyArray<BotMailView> =>
  [...new Map(views.map((view) => [view.senderName, view])).values()].slice(0, FACES_IN_GROUP);
