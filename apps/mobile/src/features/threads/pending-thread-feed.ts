import { isCompactionCommandMessage } from "@yunoo/contracts";
import {
  RESTING_STATUS_ROW,
  type LiveStatusFeedRow,
  type ThreadWorkFold,
} from "@yunoo/client-runtime/work-log/arrange-thread-feed";
import { feedRowOutcome, type ThreadFeedEntry } from "@yunoo/client-runtime/work-log/thread-feed";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { threadHasCaughtUpTo } from "@yunoo/client-runtime/state/threads";
import { resolveUserMessageGrouping } from "@yunoo/client-runtime/user-message";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { BotMailGroupRow, BotMailMark } from "./bot-mail-feed";
import type { BotRequestsRow, RequestMark } from "./bot-request-feed";
import type { QuestionRow } from "./question-feed";
import type {
  AcknowledgedThreadMessage,
  QueuedThreadMessage,
} from "../../state/thread-outbox-model";

export type PendingThreadFeedEntry = ThreadFeedEntry &
  BotMailMark &
  RequestMark & {
    readonly pendingMessage?: QueuedThreadMessage;
    readonly acknowledged?: boolean;
    /** The work that led to this reply. */
    readonly workFold?: ThreadWorkFold;
    /** This error directly follows its message: no work stands above it. */
    readonly nothingAbove?: true;
  };

// An acknowledged row stops being pending once the thread catches up to it,
// even when the feed hides that message (a rolled-back or cancelled run).
export function selectPendingAcknowledgedMessages(
  acknowledged: ReadonlyArray<AcknowledgedThreadMessage>,
  thread: {
    readonly threadKey: string | null;
    readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
    readonly sequence: number;
    readonly projectedMessages: ReadonlyArray<{ readonly id: string }> | undefined;
  },
): ReadonlyArray<AcknowledgedThreadMessage> {
  return acknowledged.filter(
    (message) =>
      scopedThreadKey(message.environmentId, message.threadId) === thread.threadKey &&
      !thread.queuedMessages.some((queued) => queued.messageId === message.messageId) &&
      !threadHasCaughtUpTo(message, {
        sequence: thread.sequence,
        messages: thread.projectedMessages,
      }),
  );
}

/** The conversation's last line, which can also speak for a sent message no run has picked up. */
export type LiveStatusRow = LiveStatusFeedRow & { readonly sendingMessageId?: string };

/** A row of the thread feed's list. */
export type ThreadFeedRow =
  | PendingThreadFeedEntry
  | LiveStatusRow
  | BotMailGroupRow
  | BotRequestsRow
  | QuestionRow;

/** Whether a row was arranged here, from several entries of the feed or from none. */
export const isArrangedRow = (
  row: ThreadFeedRow,
): row is Extract<
  ThreadFeedRow,
  { readonly type: "bot-mail-group" | "bot-requests" | "question" }
> => row.type === "bot-mail-group" || row.type === "bot-requests" || row.type === "question";

export type GroupedThreadFeedRow = ThreadFeedRow & {
  readonly userMessageGrouping: ReturnType<typeof resolveUserMessageGrouping>;
};

export function createThreadFeedGrouping() {
  const rows = new WeakMap<ThreadFeedRow, GroupedThreadFeedRow>();
  const ungrouped = resolveUserMessageGrouping(undefined, undefined, undefined);
  return (
    feed: ReadonlyArray<ThreadFeedRow>,
    options: { readonly workflowOpeningMessageId?: string; readonly setupAnchorIndex?: number },
  ): ReadonlyArray<GroupedThreadFeedRow> => {
    const groupingMessage = (index: number) => {
      const entry = feed[index];
      return entry?.type === "message" &&
        entry.message.role === "user" &&
        !isCompactionCommandFeedEntry(entry) &&
        entry.message.id !== options.workflowOpeningMessageId
        ? entry.message
        : undefined;
    };
    return feed.map((entry, index) => {
      const message = groupingMessage(index);
      const grouping =
        message === undefined
          ? ungrouped
          : resolveUserMessageGrouping(
              message,
              index - 1 === options.setupAnchorIndex ? undefined : groupingMessage(index - 1),
              index === options.setupAnchorIndex ? undefined : groupingMessage(index + 1),
            );
      const previous = rows.get(entry);
      if (
        previous?.userMessageGrouping.groupedWithPrevious === grouping.groupedWithPrevious &&
        previous.userMessageGrouping.groupedWithNext === grouping.groupedWithNext &&
        previous.userMessageGrouping.continuesSteer === grouping.continuesSteer
      )
        return previous;
      const row = { ...entry, userMessageGrouping: grouping };
      rows.set(entry, row);
      return row;
    });
  };
}

export function appendPendingThreadMessages<Row extends ThreadFeedRow>(
  presentedFeed: ReadonlyArray<Row>,
  feed: ReadonlyArray<ThreadFeedEntry>,
  queuedMessages: ReadonlyArray<QueuedThreadMessage>,
): ReadonlyArray<Row | PendingThreadFeedEntry> {
  if (queuedMessages.length === 0) return presentedFeed;
  const deliveredIds = new Set(
    feed.flatMap((entry) => (entry.type === "message" ? [entry.message.id] : [])),
  );
  return [
    ...presentedFeed.map((entry) => {
      const pendingMessage = queuedMessages.find(
        (message) => message.creation !== undefined && message.messageId === entry.id,
      );
      return pendingMessage ? { ...entry, pendingMessage, acknowledged: false } : entry;
    }),
    ...queuedMessages
      .filter((message) => !deliveredIds.has(message.messageId))
      .map((pendingMessage): PendingThreadFeedEntry => ({
        type: "message",
        id: pendingMessage.messageId,
        createdAt: pendingMessage.createdAt,
        pendingMessage,
        message: {
          id: pendingMessage.messageId,
          role: "user",
          text: pendingMessage.text,
          attachments: [],
          context: pendingMessage.context,
          createdAt: pendingMessage.createdAt,
          updatedAt: pendingMessage.createdAt,
          runId: null,
          streaming: false,
          visibility: "local",
          sourceThreadId: pendingMessage.threadId,
        },
      })),
  ];
}

/**
 * Messages the server accepted but has not projected yet. A new thread's first message stays
 * anchored until the server's copy loads, and keeps its local attachments so its media does
 * not drop out of the feed in between.
 */
export function appendAcceptedThreadMessages(
  feed: ReadonlyArray<ThreadFeedEntry>,
  acknowledged: ReadonlyArray<QueuedThreadMessage>,
  creation: QueuedThreadMessage | null,
): ReadonlyArray<PendingThreadFeedEntry> {
  const accepted = creation === null ? acknowledged : [...acknowledged, creation];
  if (accepted.length === 0) return feed;
  return appendPendingThreadMessages<PendingThreadFeedEntry>(feed, feed, accepted).map((entry) =>
    entry.pendingMessage ? { ...entry, acknowledged: true } : entry,
  );
}

/**
 * Ends the feed with its live line when no run gave it one: what happens to a sent message no run
 * has picked up, the worktree being set up, or a bot's face between turns. All of them take the
 * place, and the key, of the line the run will fill.
 */
export function createLiveStatusAppender() {
  let sending: LiveStatusRow | null = null;
  let preparing: LiveStatusRow | null = null;
  return (
    feed: ReadonlyArray<ThreadFeedRow>,
    options: { readonly hasBot: boolean; readonly preparingWorktree: boolean },
    resolve: MessageResolver = m,
  ): ReadonlyArray<ThreadFeedRow> => {
    const last = feed.at(-1);
    if (last === undefined || feed.some((entry) => entry.type === "live-status")) return feed;
    if (
      last.type === "message" &&
      last.message.role === "user" &&
      last.pendingMessage !== undefined &&
      last.pendingMessage.creation === undefined &&
      !isCompactionCommandMessage(last.message)
    ) {
      const label = last.acknowledged ? resolve(msg("Starting…")) : resolve(msg("Sending…"));
      if (sending?.sendingMessageId !== last.id || sending.activity?.label !== label) {
        sending = { ...RESTING_STATUS_ROW, activity: { label }, sendingMessageId: last.id };
      }
      return [...feed, sending];
    }
    if (!options.hasBot) return feed;
    // An error or a stop on the last line carries the bot's face itself.
    if (!options.preparingWorktree) {
      return feedRowOutcome(last) === null ? [...feed, RESTING_STATUS_ROW] : feed;
    }
    const label = resolve(msg("Setting up worktree…"));
    if (preparing?.activity?.label !== label) {
      preparing = { ...RESTING_STATUS_ROW, activity: { label } };
    }
    return [...feed, preparing];
  };
}

export function isCompactionCommandFeedEntry(entry: PendingThreadFeedEntry): boolean {
  return (
    entry.type === "message" &&
    entry.pendingMessage === undefined &&
    isCompactionCommandMessage(entry.message)
  );
}
