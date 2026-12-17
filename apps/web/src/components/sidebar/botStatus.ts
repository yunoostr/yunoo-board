import { unansweredMessagesFrom } from "@yunoo/client-runtime/state/botMail";
import {
  type Bot,
  type BotId,
  type BotMessage,
  type EnvironmentId,
  isListedThreadLineage,
  type ThreadId,
} from "@yunoo/contracts";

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

const MAX_PARENT_HOPS = 16;

/**
 * One task of a bot in the sidebar, with the subagents shown under it.
 * `orphan` is set on a subagent whose parent is not shown: it stays at the root, naming the parent when known.
 */
export interface BotTask {
  readonly thread: BotThread;
  readonly children: ReadonlyArray<BotThread>;
  /** A parent already settled but still running a subagent: shown dimmed. */
  readonly dimmed: boolean;
  readonly orphan: { readonly parentTitle: string | null } | null;
}

/**
 * The bot's tasks as the sidebar shows them: subagents under the parent they belong to, two levels at most
 * (a deeper descendant goes under its top ancestor). Side chats and workflow steps are left out.
 * `shells` is every visible thread: a subagent follows its parent even when that one moved to another bot.
 * ponytail: other kinds of parent link (workers) plug in `parentOf`.
 */
export function botTasks(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId | null,
  botId: BotId,
): ReadonlyArray<BotTask> {
  const live = shells.filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.archivedAt === null &&
      thread.deletedAt === null,
  );
  const byId = new Map(live.map((thread) => [thread.id, thread]));
  const everyone = new Map(
    shells.filter((thread) => thread.environmentId === environmentId).map((t) => [t.id, t]),
  );
  const parentOf = (thread: BotThread) =>
    thread.lineage.relationshipToParent === "subagent" && thread.lineage.sideChat !== true
      ? thread.lineage.parentThreadId
      : null;

  /** The top of the subagent chain, or null when no row shows it. */
  const rootOf = (thread: BotThread) => {
    let current = thread;
    for (let hop = 0; hop < MAX_PARENT_HOPS; hop += 1) {
      const parentId = parentOf(current);
      if (parentId === null) return isListedThreadLineage(current.lineage) ? current : null;
      const parent = byId.get(parentId);
      if (parent === undefined) return null;
      current = parent;
    }
    return null;
  };

  const roots = new Map<ThreadId, { children: Array<BotThread>; orphan: BotTask["orphan"] }>();
  const rootThreads = new Map<ThreadId, BotThread>();
  for (const thread of live) {
    if (isListedThreadLineage(thread.lineage)) {
      if (thread.source.botId !== botId) continue;
      rootThreads.set(thread.id, thread);
      roots.set(thread.id, { children: [], orphan: null });
    }
  }
  for (const thread of live) {
    const parentId = parentOf(thread);
    if (parentId === null || thread.settledAt !== null) continue;
    const root = rootOf(thread);
    const entry = root === null ? undefined : roots.get(root.id);
    if (entry !== undefined) {
      entry.children.push(thread);
    } else if (root === null && thread.source.botId === botId) {
      rootThreads.set(thread.id, thread);
      roots.set(thread.id, {
        children: [],
        orphan: { parentTitle: everyone.get(parentId)?.title ?? null },
      });
    }
  }
  return [...rootThreads.values()].flatMap((thread) => {
    const entry = roots.get(thread.id);
    if (entry === undefined) return [];
    const settled = thread.settledAt !== null;
    if (settled && entry.children.length === 0) return [];
    return [{ thread, children: entry.children, dimmed: settled, orphan: entry.orphan }];
  });
}

/** What a task shows when folded: its most urgent thread, a decision before work before itself. */
export function taskStatusThread(task: BotTask): BotThread {
  const all = [task.thread, ...task.children];
  return (
    all.find(needsDecision) ??
    all.find((thread) => resolveThreadStatusPill({ thread })?.pulse === true) ??
    task.thread
  );
}

/** The threads that count as the bot's tasks: subagents, side chats and workflow steps do not. */
export const rootBotThreads = <Thread extends Pick<BotThread, "lineage">>(
  threads: ReadonlyArray<Thread>,
) => threads.filter((thread) => isListedThreadLineage(thread.lineage));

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

/** When each of the bot's runs that ended in the last two minutes lapses, and whether it failed. */
function freshRuns(threads: ReadonlyArray<BotThreadStatus>, now: number) {
  const fresh: Array<{ readonly expiresAt: number; readonly failed: boolean }> = [];
  for (const { latestRun } of threads) {
    if (latestRun?.status !== "completed" && latestRun?.status !== "failed") continue;
    const expiresAt = Date.parse(latestRun.completedAt ?? "") + BOT_MOOD_LINGER_MS;
    if (expiresAt > now) fresh.push({ expiresAt, failed: latestRun.status === "failed" });
  }
  return fresh;
}

/** What the bot's face shows. A bot waiting on another bot stays idle here; only the sidebar dot shows it. */
export function botMood(threads: ReadonlyArray<BotThreadStatus>, now = Date.now()): BotMood {
  const fresh = freshRuns(threads, now);
  if (fresh.some((run) => run.failed)) return "error";
  if (threads.some(needsDecision)) return "waiting";
  if (threads.some((thread) => resolveThreadStatusPill({ thread })?.pulse === true)) {
    return "working";
  }
  return fresh.length > 0 ? "done" : "idle";
}

/** When the next "done" or "error" lapses (epoch ms), or null when none is showing. */
export function botMoodExpiresAt(threads: ReadonlyArray<BotThreadStatus>, now = Date.now()) {
  const fresh = freshRuns(threads, now);
  return fresh.length === 0 ? null : Math.min(...fresh.map((run) => run.expiresAt));
}
