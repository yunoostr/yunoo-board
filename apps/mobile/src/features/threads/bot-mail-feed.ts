import {
  botMailGroupId,
  type BotMailState,
  botMailState,
  groupBotMail,
  joinsBotMailGroup,
} from "@yunoo/client-runtime/state/botMailRows";
import type { KnownBotMail } from "@yunoo/client-runtime/state/botRequests";
import type { ThreadFeedMessage } from "@yunoo/client-runtime/work-log/thread-feed";
import { botMailIdFromThreadMessage } from "@yunoo/contracts";

import type { createBotRequestArranger } from "./bot-request-feed";

/** What the row of a message knows of it as bot mail. */
export interface BotMailMark {
  /** Set on mail from another bot. */
  readonly botMail?: BotMailState;
}

/** Mail from other bots that came one after the other, behind one line. */
export interface BotMailGroupRow {
  readonly type: "bot-mail-group";
  readonly id: string;
  readonly createdAt: string;
  readonly historyEndOrdinal: number | undefined;
  readonly messages: ReadonlyArray<ThreadFeedMessage>;
}

type FeedRow = ReturnType<ReturnType<typeof createBotRequestArranger>>[number];
type MarkedEntry = FeedRow & BotMailMark;
type MarkedMessage = Extract<MarkedEntry, { readonly type: "message" }>;

interface BotMailInput {
  /** Null while nothing is known of the environment's mail. */
  readonly mail: KnownBotMail | null;
  /** What the reader opened, and the questions they saw wait. */
  readonly marks: ReadonlySet<string>;
  /** The message the thread was opened at: it shows, even among others. */
  readonly revealedMessageId: string | null;
}

/** Whether a message came from another bot, not from the person. */
export const isBotMailMessage = ({ id, role }: Pick<ThreadFeedMessage, "id" | "role">): boolean =>
  role === "user" && botMailIdFromThreadMessage(id) !== null;

/**
 * Gives the mail a bot received from others its place in the feed, by the rules every client
 * shares. A row that says the same as before stays the same object, so the list draws it once.
 */
export function createBotMailArranger() {
  const marked = new WeakMap<FeedRow, MarkedEntry>();
  const groups = new WeakMap<ThreadFeedMessage, BotMailGroupRow>();

  const mark = (row: FeedRow, input: BotMailInput): MarkedEntry => {
    if (row.type !== "message" || row.shownWithRequest || !isBotMailMessage(row.message)) {
      return row;
    }
    const state = botMailState(row.message, input.mail, input.marks);
    if (state === null) return row;
    const known = marked.get(row);
    if (known?.type === "message" && known.botMail === state) return known;
    const next = { ...row, botMail: state };
    marked.set(row, next);
    return next;
  };

  const group = (mails: readonly [MarkedMessage, ...MarkedMessage[]]): BotMailGroupRow => {
    const messages = mails.map(({ message }) => message);
    const known = groups.get(mails[0].message);
    if (
      known?.messages.length === messages.length &&
      known.messages.every((message, index) => message === messages[index])
    ) {
      return known;
    }
    const row: BotMailGroupRow = {
      type: "bot-mail-group",
      id: botMailGroupId(mails[0].id),
      createdAt: mails[0].createdAt,
      historyEndOrdinal: messages.at(-1)?.projectedItem?.item.ordinal,
      messages,
    };
    groups.set(mails[0].message, row);
    return row;
  };

  return (
    rows: ReadonlyArray<FeedRow>,
    input: BotMailInput,
  ): ReadonlyArray<MarkedEntry | BotMailGroupRow> => {
    if (!rows.some((row) => row.type === "message" && isBotMailMessage(row.message))) return rows;
    return groupBotMail<MarkedEntry | BotMailGroupRow, MarkedMessage>(
      rows.map((row) => mark(row, input)),
      (row): row is MarkedMessage =>
        row.type === "message" &&
        row.message.id !== input.revealedMessageId &&
        joinsBotMailGroup({
          message: row.message,
          state: row.botMail,
          item: row.message.projectedItem?.item,
          marks: input.marks,
        }),
      group,
    );
  };
}
