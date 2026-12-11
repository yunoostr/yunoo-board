import { unansweredMessagesFrom } from "@yunoo/client-runtime/state/botMail";
import type { Bot, BotId, BotMessage, EnvironmentId, ThreadId } from "@yunoo/contracts";

import type { SidebarThreadSummary } from "../../types";
import { resolveThreadStatusPill } from "../Sidebar.logic";

export type BotThread = SidebarThreadSummary;
type BotThreadStatus = Parameters<typeof resolveThreadStatusPill>[0]["thread"];

/** The bot's threads in this environment, settled ones included; archived and deleted ones are out. */
export function botThreads<
  Thread extends Pick<BotThread, "environmentId" | "archivedAt" | "deletedAt"> & {
    readonly source: { readonly botId?: BotId | undefined };
  },
>(threads: ReadonlyArray<Thread>, environmentId: EnvironmentId | null, botId: BotId) {
  return threads.filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.source.botId === botId &&
      thread.archivedAt === null &&
      thread.deletedAt === null,
  );
}

export const needsDecision = (thread: BotThreadStatus) =>
  thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingSubagentRequest;

export function summarizeBotThreads(threads: ReadonlyArray<BotThreadStatus>) {
  let running = 0;
  let decisions = 0;
  for (const thread of threads) {
    if (needsDecision(thread)) {
      decisions += 1;
    } else if (resolveThreadStatusPill({ thread })?.pulse === true) {
      running += 1;
    }
  }
  return { running, needsDecision: decisions };
}

/** Names of the bots this thread wrote to that have not answered yet. */
export function botsWaitedOn(
  messages: ReadonlyArray<BotMessage>,
  bots: ReadonlyArray<Pick<Bot, "id" | "name">>,
  threadId: ThreadId,
): ReadonlyArray<string> {
  const names = unansweredMessagesFrom(messages, threadId).flatMap(
    (message) => bots.find((bot) => bot.id === message.toBotId)?.name ?? [],
  );
  return [...new Set(names)];
}

/** A thread that is working, or waits for you, is not waiting on a bot: the bot may still be writing, or its answer can't matter until you decide. */
export const isWaiting = (thread: BotThreadStatus, waitedOn: ReadonlyArray<string>) =>
  waitedOn.length > 0 &&
  !needsDecision(thread) &&
  resolveThreadStatusPill({ thread })?.pulse !== true;

export type BotMood = "idle" | "working" | "waiting" | "done" | "error";

/** How long "done" and "error" show before the bot goes back to idle; a starting value, tune with use. */
const BOT_MOOD_LINGER_MS = 2 * 60 * 1000;

/** The most recent run that just ended: when it ended and whether it failed. */
function lastSettledRun(threads: ReadonlyArray<BotThreadStatus>) {
  let last: { readonly endedAt: number; readonly failed: boolean } | null = null;
  for (const { latestRun } of threads) {
    if (latestRun?.status !== "completed" && latestRun?.status !== "failed") continue;
    const endedAt = Date.parse(latestRun.completedAt ?? "");
    if (Number.isNaN(endedAt) || (last !== null && endedAt <= last.endedAt)) continue;
    last = { endedAt, failed: latestRun.status === "failed" };
  }
  return last;
}

/**
 * What the bot's face shows. A bot waiting on another bot stays idle here; only the sidebar dot
 * shows it, so `waitedOn` is not read.
 */
export function botMood(
  threads: ReadonlyArray<BotThreadStatus>,
  _waitedOn: ReadonlyArray<string>,
  now = Date.now(),
): BotMood {
  const settled = lastSettledRun(threads);
  const fresh = settled !== null && now - settled.endedAt < BOT_MOOD_LINGER_MS;
  if (fresh && settled.failed) return "error";
  if (threads.some(needsDecision)) return "waiting";
  if (threads.some((thread) => resolveThreadStatusPill({ thread })?.pulse === true)) {
    return "working";
  }
  return fresh ? "done" : "idle";
}

/** Milliseconds until the bot's "done" or "error" lapses, or null when nothing is pending. */
export function botMoodExpiresIn(threads: ReadonlyArray<BotThreadStatus>, now = Date.now()) {
  const settled = lastSettledRun(threads);
  const left = settled === null ? 0 : settled.endedAt + BOT_MOOD_LINGER_MS - now;
  return left > 0 ? left : null;
}
