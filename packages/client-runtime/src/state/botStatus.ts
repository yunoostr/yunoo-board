import {
  type Bot,
  type BotId,
  type BotMessage,
  type EnvironmentId,
  type OrchestrationV2Notification,
  isListedThreadLineage,
  threadIssueKeyOf,
  type ThreadId,
  type ThreadIssueLink,
  type YunooIssue,
} from "@yunoo/contracts";

import { unansweredMessagesFrom } from "./botMail.ts";
import type { EnvironmentInboxItem } from "./inbox.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { resolveThreadStatusPillState, type ThreadStatusPillInput } from "./threadStatus.ts";

export type BotThread = EnvironmentThreadShell;
type BotThreadStatus = ThreadStatusPillInput;

const isBusy = (thread: BotThreadStatus) => resolveThreadStatusPillState(thread)?.pulse === true;

const ACTIVE_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);
/** Whether the thread has a run under way: what Stop on a bot's launched thread stops. */
export const hasActiveRun = (thread: Pick<BotThread, "runtime">): boolean =>
  thread.runtime != null && ACTIVE_RUN_STATUSES.has(thread.runtime.status);

/**
 * What a report from a thread a bot's main chat started says: it finished, failed, or waits for
 * you; once nothing waits in it any more, that it was waiting.
 */
export function childThreadReport(
  outcome: OrchestrationV2Notification["outcome"],
  thread: Pick<BotThread, "hasPendingUserInput" | "hasPendingApprovals">,
): "finished" | "failed" | "waiting" | "waited" {
  if (outcome === "failed") return "failed";
  if (outcome !== "updated") return "finished";
  return thread.hasPendingUserInput || thread.hasPendingApprovals ? "waiting" : "waited";
}

/**
 * The bot's threads in this environment, settled ones included; archived and deleted ones are out.
 * Besides its own, a bot has the threads with no bot of their own that the sidebar files under it:
 * the workers its agents opened and their subagents.
 */
export function botThreads(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId | null,
  botId: BotId,
): ReadonlyArray<BotThread> {
  const { live, placeOf } = placement(shells, environmentId);
  return live.filter(
    (thread) =>
      thread.source.botId === botId ||
      (thread.source.botId === undefined && placeOf(thread).bot === botId),
  );
}

/**
 * The list's threads without the ones filed under a bot (its own, its workers, their subagents),
 * through the same `botThreads` the Bots section uses. Pinned ones stay.
 * `bots` is null while the bot list has not arrived: the threads that name a bot are hidden already,
 * so they never flash in the list; workers and subagents join once it is there.
 */
export function withoutBotThreads<T extends BotThread>(
  shells: ReadonlyArray<T>,
  bots: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bot: Pick<Bot, "id">;
  }> | null,
): ReadonlyArray<T> {
  if (bots === null) {
    return shells.filter((thread) => thread.source.botId === undefined || thread.pinnedAt != null);
  }
  const hidden = new Set<BotThread>();
  for (const { environmentId, bot } of bots) {
    for (const thread of botThreads(shells, environmentId, bot.id)) hidden.add(thread);
  }
  return shells.filter((thread) => !hidden.has(thread) || thread.pinnedAt != null);
}

const MAX_PARENT_HOPS = 16;

/**
 * One task of a bot in the sidebar, with the subagents and workers shown under it.
 * `orphan` is set on a child whose parent is not shown: it stays at the root, naming the parent when known.
 */
export interface BotTask {
  readonly thread: BotThread;
  readonly children: ReadonlyArray<BotThread>;
  /** A parent already settled but still running a child: shown dimmed. */
  readonly dimmed: boolean;
  readonly orphan: { readonly parentTitle: string | null } | null;
}

const isSubagentThread = (thread: Pick<BotThread, "lineage">) =>
  thread.lineage.relationshipToParent === "subagent" && thread.lineage.sideChat !== true;

/**
 * A worker handed to a bot of its own is that bot's task. One that runs as the bot it was opened
 * from (a bot's `create_threads`) stays a worker: it follows its launcher and is not in the totals.
 */
const isHandedToBot = ({ source }: Pick<BotThread, "source">) =>
  source.botId !== undefined && source.botId !== source.originBot?.botId;

function placement(shells: ReadonlyArray<BotThread>, environmentId: EnvironmentId | null) {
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
  const isTask = (thread: BotThread) =>
    isListedThreadLineage(thread.lineage) || isSubagentThread(thread);
  const parentOf = (thread: BotThread) =>
    isSubagentThread(thread)
      ? thread.lineage.parentThreadId
      : isListedThreadLineage(thread.lineage) && !isHandedToBot(thread)
        ? (thread.source.spawnedBy?.threadId ?? null)
        : null;

  /**
   * Where a thread goes, following `link` up: under `top`, its first ancestor with no parent of its
   * own or, when the chain breaks, the topmost child still reachable, which then stays at the root as
   * an orphan. `bot` is the bot it is filed under: the top's, or for an orphan with none, the bot it
   * was opened from.
   */
  const climb = (
    thread: BotThread,
    link: (thread: BotThread) => ThreadId | null,
  ): { top: BotThread; orphan: BotTask["orphan"]; bot: BotId | undefined } => {
    const at = (top: BotThread, orphan: BotTask["orphan"]) => ({
      top,
      orphan,
      bot: top.source.botId ?? (orphan === null ? undefined : top.source.originBot?.botId),
    });
    let child = thread;
    for (let hop = 0; hop < MAX_PARENT_HOPS; hop += 1) {
      const parentId = link(child);
      // A thread with no parent link is a task of its own.
      if (parentId === null) return at(child, null);
      const parent = byId.get(parentId);
      if (parent === undefined || !isTask(parent)) {
        return at(child, { parentTitle: everyone.get(parentId)?.title ?? null });
      }
      if (link(parent) === null) return at(parent, null);
      child = parent;
    }
    // A cycle, or a chain too long to follow.
    return at(thread, { parentTitle: null });
  };
  /** The bot a thread is filed under: a worker follows its launcher, even to another bot. */
  const placeOf = (thread: BotThread) => climb(thread, parentOf);
  /** The row a thread goes under: a subagent under its parent, a worker at the root of its own. */
  const taskOf = (thread: BotThread) =>
    climb(thread, (child) => (isSubagentThread(child) ? child.lineage.parentThreadId : null));
  return { live, isTask, placeOf, taskOf };
}

/**
 * The bot's tasks as the sidebar shows them: subagents under their top ancestor, workers (threads an
 * agent opened with `create_threads`) at the root next to their launcher. No side chats or workflow steps.
 * A child follows its parent even to another bot. The main chat (`mainThreadId`) is not a task: it
 * opens from the bot's row, and its subagents are tasks of their own.
 */
export function botTasks(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId | null,
  botId: BotId,
  mainThreadId?: ThreadId,
): ReadonlyArray<BotTask> {
  const { live, isTask, placeOf, taskOf } = placement(shells, environmentId);
  const roots = new Map<ThreadId, { children: Array<BotThread>; orphan: BotTask["orphan"] }>();
  for (const thread of live) {
    if (!isTask(thread)) continue;
    if (placeOf(thread).bot !== botId) continue;
    const { top, orphan } = taskOf(thread);
    const entry = roots.get(top.id) ?? { children: [], orphan };
    roots.set(top.id, entry);
    if (top !== thread && thread.settledAt === null) entry.children.push(thread);
  }
  // In the order of the threads, so an orphan keeps its place among the roots.
  return live.flatMap((thread) => {
    const entry = roots.get(thread.id);
    if (entry === undefined) return [];
    if (thread.id === mainThreadId) {
      return entry.children.map((child) => ({
        thread: child,
        children: [],
        dimmed: false,
        orphan: null,
      }));
    }
    const settled = thread.settledAt !== null;
    if (settled && entry.children.length === 0) return [];
    return [{ thread, children: entry.children, dimmed: settled, orphan: entry.orphan }];
  });
}

/** What a task shows when folded: its most urgent thread, a decision before work before itself. */
export function taskStatusThread(task: BotTask): BotThread {
  const all = [task.thread, ...task.children];
  return all.find(needsDecision) ?? all.find(isBusy) ?? task.thread;
}

/** The threads that count as the bot's tasks: subagents, workers, side chats and workflow steps do not. */
export const rootBotThreads = <Thread extends Pick<BotThread, "lineage" | "source">>(
  threads: ReadonlyArray<Thread>,
) =>
  threads.filter(
    (thread) =>
      isListedThreadLineage(thread.lineage) &&
      (thread.source.spawnedBy === undefined || isHandedToBot(thread)),
  );

/**
 * The bot's chat: the thread you started last with it from an app, by creation date (writing in an
 * older thread does not make it the chat), or null when there is none.
 * Mail, automations and the threads its agents open are not chats.
 */
// ponytail: the web reads the server's `bot.mainThreadId`; this rule stays for mobile until it does.
export function botHomeThread(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId,
  botId: BotId,
): BotThread | null {
  let home: BotThread | null = null;
  for (const thread of shells) {
    if (
      thread.environmentId !== environmentId ||
      thread.source.botId !== botId ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      !isListedThreadLineage(thread.lineage) ||
      thread.source.spawnedBy !== undefined ||
      (thread.source.creationSource !== "web" && thread.source.creationSource !== "mobile")
    ) {
      continue;
    }
    if (home === null || thread.createdAt.localeCompare(home.createdAt) > 0) home = thread;
  }
  return home;
}

/**
 * What the bot's panel lists, from data the client already has: the threads filed under the bot
 * besides its chat (subagents and side chats left out), the inbox items of the bot or of any of
 * its threads, the Yunoo issues assigned to it and the issues linked to its threads.
 */
export function botPanelContent<
  Item extends EnvironmentInboxItem,
  Issue extends Pick<YunooIssue, "assignee"> & { readonly environmentId: EnvironmentId },
>(input: {
  readonly shells: ReadonlyArray<BotThread>;
  readonly inbox: ReadonlyArray<Item>;
  readonly issues: ReadonlyArray<Issue>;
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly home: BotThread | null;
}) {
  const { environmentId, botId } = input;
  const all = botThreads(input.shells, environmentId, botId);
  const ids = new Set<ThreadId>(all.map((thread) => thread.id));
  const linked = new Map<string, ThreadIssueLink>();
  for (const thread of all) {
    for (const link of thread.issues ?? []) linked.set(threadIssueKeyOf(link), link);
  }
  return {
    threads: all.filter((thread) => thread !== input.home && isListedThreadLineage(thread.lineage)),
    inbox: input.inbox.filter(
      ({ environmentId: itemEnvironmentId, item }) =>
        itemEnvironmentId === environmentId && (item.botId === botId || ids.has(item.threadId)),
    ),
    issues: input.issues.filter(
      (issue) =>
        issue.environmentId === environmentId &&
        issue.assignee?.type === "bot" &&
        issue.assignee.botId === botId,
    ),
    linkedIssues: [...linked.values()],
  };
}

export const needsDecision = (thread: BotThreadStatus) =>
  thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingSubagentRequest;

export function summarizeBotThreads(threads: ReadonlyArray<BotThreadStatus>) {
  let running = 0;
  let decisions = 0;
  for (const thread of threads) {
    if (needsDecision(thread)) {
      decisions += 1;
    } else if (isBusy(thread)) {
      running += 1;
    }
  }
  return { running, needsDecision: decisions };
}

/** The bots this thread wrote to that have not answered yet. */
export function botsWaitedOn<B extends Pick<Bot, "id">>(
  messages: ReadonlyArray<BotMessage>,
  bots: ReadonlyArray<B>,
  threadId: ThreadId,
): ReadonlyArray<B> {
  const waited = unansweredMessagesFrom(messages, threadId).flatMap(
    (message) => bots.find((bot) => bot.id === message.toBotId) ?? [],
  );
  return [...new Set(waited)];
}

/** A thread that is working, or waits for you, is not waiting on a bot: the bot may still be writing, or its answer can't matter until you decide. */
export const isWaiting = (thread: BotThreadStatus, waitedOn: ReadonlyArray<Pick<Bot, "id">>) =>
  waitedOn.length > 0 && !needsDecision(thread) && !isBusy(thread);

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
// @effect-diagnostics-next-line globalDate:off - Render-time default for React callers, outside an Effect runtime.
export function botMood(threads: ReadonlyArray<BotThreadStatus>, now = Date.now()): BotMood {
  const fresh = freshRuns(threads, now);
  if (fresh.some((run) => run.failed)) return "error";
  if (threads.some(needsDecision)) return "waiting";
  if (threads.some(isBusy)) {
    return "working";
  }
  return fresh.length > 0 ? "done" : "idle";
}

/** When the next "done" or "error" lapses (epoch ms), or null when none is showing. */
// @effect-diagnostics-next-line globalDate:off - Render-time default for React callers, outside an Effect runtime.
export function botMoodExpiresAt(threads: ReadonlyArray<BotThreadStatus>, now = Date.now()) {
  const fresh = freshRuns(threads, now);
  return fresh.length === 0 ? null : Math.min(...fresh.map((run) => run.expiresAt));
}
