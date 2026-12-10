import { BotMemoryPath } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { summarizeBotThreads, type BotThread } from "../sidebar/botStatus";

const BOT_PROFILE_TABS = ["profile", "tasks", "memory", "activity"] as const;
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
export function botActivity(threads: ReadonlyArray<BotThread>): ReadonlyArray<BotActivityEvent> {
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
