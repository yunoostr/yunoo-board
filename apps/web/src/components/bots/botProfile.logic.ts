import {
  BotMemoryPath,
  type BotId,
  type BotMessage,
  type BotMessageType,
  type ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { summarizeBotThreads, type BotThread } from "@yunoo/client-runtime/state/botStatus";

const BOT_PROFILE_TABS = ["profile", "tasks", "automations", "memory", "activity"] as const;
export type BotProfileTab = (typeof BOT_PROFILE_TABS)[number];

export function parseBotProfileSearch(
  search: Record<string, string | number | boolean | null | undefined>,
): {
  readonly tab?: BotProfileTab;
} {
  const tab = BOT_PROFILE_TABS.find((candidate) => candidate === search.tab);
  return tab === undefined ? {} : { tab };
}

export interface MemoryEntry {
  readonly title: string;
  readonly path: BotMemoryPath;
  readonly date: string | null;
}

const isMemoryPath = Schema.is(BotMemoryPath);
const MEMORY_LINK = /\[([^\]]+)\]\(\.?\/?([^)\s]+)\)/;
const ISO_DAY = /\d{4}-\d{2}-\d{2}/;

/** One entry per `MEMORY.md` line that links to a file of `memory/`. */
export function parseMemoryIndex(markdown: string): ReadonlyArray<MemoryEntry> {
  const entries: Array<MemoryEntry> = [];
  for (const line of markdown.split("\n")) {
    const link = MEMORY_LINK.exec(line);
    const path = link?.[2];
    if (link === null || path === undefined || !isMemoryPath(path)) continue;
    entries.push({
      title: link[1] ?? path,
      path,
      date: ISO_DAY.exec(line)?.[0] ?? ISO_DAY.exec(path)?.[0] ?? null,
    });
  }
  return entries;
}

const isActive = (thread: BotThread) => {
  const { running, needsDecision } = summarizeBotThreads([thread]);
  return running + needsDecision > 0;
};

const newestFirst = (left: string, right: string) => right.localeCompare(left);

export function splitBotTasks(threads: ReadonlyArray<BotThread>) {
  const byUpdate = threads.toSorted((a, b) => newestFirst(a.updatedAt, b.updatedAt));
  return {
    inProgress: byUpdate.filter(isActive),
    done: byUpdate.filter((thread) => !isActive(thread)),
  };
}

export interface BotActivityEvent {
  readonly key: string;
  readonly kind: "started" | "finished";
  readonly at: string;
  readonly thread: BotThread;
}

/** Each task's start, and its finish once its latest run has ended. */
function botActivity(threads: ReadonlyArray<BotThread>): ReadonlyArray<BotActivityEvent> {
  const events: Array<BotActivityEvent> = [];
  for (const thread of threads) {
    events.push({ key: `${thread.id}:started`, kind: "started", at: thread.createdAt, thread });
    const finishedAt = isActive(thread) ? null : (thread.latestRun?.completedAt ?? null);
    if (finishedAt !== null) {
      events.push({ key: `${thread.id}:finished`, kind: "finished", at: finishedAt, thread });
    }
  }
  return events.toSorted((a, b) => newestFirst(a.at, b.at));
}

export type MailState = "sent" | "waiting" | "answered" | "held" | "dropped";

/**
 * A reply is an answer; a question or handoff waits for one once the recipient has it. A message
 * past its exchange's limit waits for the owner, and stays undelivered if the owner stops it.
 */
export function botMailState(message: Pick<BotMessage, "type" | "status">): MailState {
  if (message.status === "held" || message.status === "dropped") return message.status;
  if (message.type === "reply" || message.status === "answered") return "answered";
  return message.status === "sent" ? "sent" : "waiting";
}

export type BotActivityEntry =
  | {
      readonly key: string;
      readonly at: string;
      readonly kind: "task";
      readonly event: BotActivityEvent;
    }
  | {
      readonly key: string;
      readonly at: string;
      readonly kind: BotMessageType;
      readonly direction: "sent" | "received";
      readonly otherBotId: BotId;
      readonly message: BotMessage;
      readonly state: MailState;
      /** The bot's own thread for this message, when it is still one of its tasks. */
      readonly threadId: ThreadId | null;
    };

/** Tasks started and finished, and the mail the bot sent or received, newest first. */
export function botActivityFeed(
  threads: ReadonlyArray<BotThread>,
  messages: ReadonlyArray<BotMessage>,
  botId: BotId,
): ReadonlyArray<BotActivityEntry> {
  const known = new Set<ThreadId>(threads.map((thread) => thread.id));
  const entries: Array<BotActivityEntry> = botActivity(threads).map((event) => ({
    key: event.key,
    at: event.at,
    kind: "task",
    event,
  }));
  for (const message of messages) {
    if (message.fromBotId !== botId && message.toBotId !== botId) continue;
    const sent = message.fromBotId === botId;
    const own = sent ? message.fromThreadId : message.toThreadId;
    entries.push({
      key: message.id,
      at: message.createdAt,
      kind: message.type,
      direction: sent ? "sent" : "received",
      otherBotId: sent ? message.toBotId : message.fromBotId,
      message,
      state: botMailState(message),
      threadId: own !== null && known.has(own) ? own : null,
    });
  }
  return entries.toSorted((a, b) => newestFirst(a.at, b.at));
}

export type ActivityDirection = "all" | "sent" | "received";
export type ActivityKind = "all" | BotActivityEntry["kind"];

/** Tasks are neither sent nor received, so a direction other than "all" leaves them out. */
export function filterBotActivity(
  entries: ReadonlyArray<BotActivityEntry>,
  filter: { readonly direction: ActivityDirection; readonly kind: ActivityKind },
): ReadonlyArray<BotActivityEntry> {
  return entries.filter(
    (entry) =>
      (filter.kind === "all" || entry.kind === filter.kind) &&
      (filter.direction === "all" ||
        (entry.kind !== "task" && entry.direction === filter.direction)),
  );
}
