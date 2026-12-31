import { joinBotRequests, withoutInPlaceNotices } from "@yunoo/client-runtime/state/botRequestRows";
import type { KnownBotMail } from "@yunoo/client-runtime/state/botRequests";
import type { ArrangedFeedEntry } from "@yunoo/client-runtime/work-log/arrange-thread-feed";
import {
  isWorkLogFeedRow,
  type ThreadFeedMessage,
} from "@yunoo/client-runtime/work-log/thread-feed";
import {
  BOT_ANSWERED_IN_PLACE_PREFIX,
  type BotMessageId,
  botMailIdFromThreadMessage,
  type RunId,
} from "@yunoo/contracts";
import type { SentBotMail } from "@yunoo/shared/toolOutput";

/** What the agent asked other bots, on one line; their replies are read from it. */
export interface BotRequestsRow {
  readonly type: "bot-requests";
  readonly id: string;
  readonly createdAt: string;
  readonly runId: RunId | null;
  readonly historyEndOrdinal: number | undefined;
  readonly requests: ReadonlyArray<SentBotMail>;
  /** The messages the replies came in, which this line stands for. */
  readonly replies: ReadonlyMap<string, ThreadFeedMessage>;
}

/** What the row of a message knows of the request it answers. */
export interface RequestMark {
  /** The line of its request says it: only the note above it, of a new session, stays here. */
  readonly shownWithRequest?: true;
}

type FeedRowWithRequests = (ArrangedFeedEntry & RequestMark) | BotRequestsRow;
type MessageRow = Extract<ArrangedFeedEntry, { readonly type: "message" }>;

interface BotRequestsInput {
  readonly mail: KnownBotMail | null;
  /** The message the thread was opened at: it shows, even a reply its request's line stands for. */
  readonly revealedMessageId: string | null;
}

const sameRow = (left: BotRequestsRow, right: BotRequestsRow) =>
  left.requests.length === right.requests.length &&
  left.requests.every((mail, index) => mail === right.requests[index]) &&
  left.replies.size === right.replies.size &&
  [...left.replies].every(([id, message]) => right.replies.get(id) === message);

const replyIdOf = (row: FeedRowWithRequests): BotMessageId | null =>
  row.type === "message" && row.message.role === "user"
    ? botMailIdFromThreadMessage(row.message.id)
    : null;

/**
 * Gives what the agent asked other bots its lines, by the rules every client shares. A row that
 * says the same as before stays the same object, so the list draws it once.
 */
export function createBotRequestArranger() {
  const known = new Map<string, BotRequestsRow>();
  const notes = new WeakMap<MessageRow, MessageRow & RequestMark>();

  /** What stays of a message another line says: the note above it, of a new session. */
  const noteOf = (row: MessageRow): (MessageRow & RequestMark) | null => {
    const item = row.message.projectedItem?.item;
    if (item?.type !== "user_message" || !(item.freshContext || item.modelSwitch)) return null;
    const note = notes.get(row) ?? { ...row, shownWithRequest: true };
    notes.set(row, note);
    return note;
  };

  return (
    arranged: ReadonlyArray<ArrangedFeedEntry>,
    { mail, revealedMessageId }: BotRequestsInput,
  ): ReadonlyArray<FeedRowWithRequests> => {
    const rows = arranged.some(({ id }) => id.startsWith(BOT_ANSWERED_IN_PLACE_PREFIX))
      ? withoutInPlaceNotices<ArrangedFeedEntry & RequestMark>(arranged, mail, {
          foundMessageId: revealedMessageId,
          receivedId: (row) =>
            row.type === "message" && row.message.role === "user" ? row.message.id : null,
          rest: (row) => (row.type === "message" ? noteOf(row) : null),
        })
      : arranged;
    if (!rows.some(({ type }) => type === "bot-request")) return rows;
    const source = rows.map((row): FeedRowWithRequests => {
      if (row.type !== "bot-request") return row;
      const { createdAt, historyEndOrdinal, id, runId, mail: sent } = row;
      return {
        type: "bot-requests",
        id,
        createdAt,
        runId,
        historyEndOrdinal,
        requests: [sent],
        replies: new Map(),
      };
    });
    const absorbed = new Map<string, ThreadFeedMessage>();
    const joined = joinBotRequests(source, mail, {
      asked: (row) => (row.type === "bot-requests" ? row : null),
      withRequests: (row, requests) => (row.type === "bot-requests" ? { ...row, requests } : row),
      isStep: (row) =>
        row.type === "viewed-images" ||
        (row.type !== "bot-requests" && row.type !== "live-status" && isWorkLogFeedRow(row)),
      replyId: (row) => (row.id === revealedMessageId ? null : replyIdOf(row)),
      rest: (row) => {
        const replyId = replyIdOf(row);
        if (row.type !== "message" || replyId === null) return null;
        absorbed.set(replyId, row.message);
        return noteOf(row);
      },
    });
    return joined.map((row) => {
      if (row.type !== "bot-requests") return row;
      const asked = new Set<string>(row.requests.map(({ messageId }) => messageId));
      const next: BotRequestsRow = {
        ...row,
        replies: new Map(
          [...absorbed].filter(([replyId]) => asked.has(mail?.requestByReply.get(replyId) ?? "")),
        ),
      };
      const previous = known.get(next.id);
      if (previous !== undefined && sameRow(previous, next)) return previous;
      known.set(next.id, next);
      return next;
    });
  };
}
