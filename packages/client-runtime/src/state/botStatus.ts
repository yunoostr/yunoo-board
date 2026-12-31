import {
  type Bot,
  type BotId,
  type BotMessage,
  type EnvironmentId,
  type OrchestrationV2LatestVisibleMessageSummary,
  type OrchestrationV2Notification,
  type ThreadGroup,
  isListedThreadLineage,
  threadIssueKeyOf,
  type ThreadId,
  type ThreadIssueLink,
  type YunooIssue,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { type M, mFallback } from "gt-i18n";

import { unansweredMessagesFrom } from "./botMail.ts";
import { messagePreviewLine } from "./botMailRows.ts";
import type { EnvironmentInboxItem } from "./inbox.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { resolveThreadDot } from "./threadDot.ts";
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
 * The list's threads without the ones `botThreads` files under a bot. Pinned ones stay.
 * Where no bot list has arrived (`bots` is null, or `waiting` names the environment), the threads
 * that name a bot are hidden already, so they never flash; workers and subagents join after.
 */
export function withoutBotThreads<T extends BotThread>(
  shells: ReadonlyArray<T>,
  bots: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bot: Pick<Bot, "id">;
  }> | null,
  waiting?: ReadonlySet<string>,
): ReadonlyArray<T> {
  const hidden = new Set<BotThread>();
  for (const { environmentId, bot } of bots ?? []) {
    for (const thread of botThreads(shells, environmentId, bot.id)) hidden.add(thread);
  }
  const namesUnknownBot = (thread: T) =>
    thread.source.botId !== undefined &&
    (bots === null || waiting?.has(thread.environmentId) === true);
  return shells.filter(
    (thread) => thread.pinnedAt != null || (!hidden.has(thread) && !namesUnknownBot(thread)),
  );
}

/**
 * The list's threads without each bot's main chat, for the sidebar's threads mode, which lists no
 * bot: a main chat is the bot itself, reached from the Bots page, the inbox or the search. Pinned
 * ones stay. Nothing is hidden while the bot list has not arrived.
 */
export function withoutBotMainChats<T extends BotThread>(
  shells: ReadonlyArray<T>,
  bots: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bot: Pick<Bot, "mainThreadId">;
  }> | null,
): ReadonlyArray<T> {
  const mains = new Set(
    (bots ?? []).flatMap(({ environmentId, bot }) =>
      bot.mainThreadId === undefined ? [] : [`${environmentId}\u0000${bot.mainThreadId}`],
    ),
  );
  if (mains.size === 0) return shells;
  return shells.filter(
    (thread) => thread.pinnedAt != null || !mains.has(`${thread.environmentId}\u0000${thread.id}`),
  );
}

export type BotLine = "working" | "waiting" | "error" | "offline" | "rest";

/** What leads the second line of a bot's row; a resting bot, or one that just finished, shows nothing. */
export function botLine(bot: { readonly mood: BotMood; readonly away: boolean }): BotLine {
  if (bot.away) return "offline";
  switch (bot.mood) {
    case "working":
    case "waiting":
    case "error":
      return bot.mood;
    case "idle":
    case "done":
      return "rest";
  }
}

/** The newest message any of the bot's threads shows, for its row: its text, author and time. */
export function latestBotMessage(threads: ReadonlyArray<BotThread>): {
  readonly id: string;
  readonly text: string;
  readonly role: OrchestrationV2LatestVisibleMessageSummary["role"];
  readonly at: string;
} | null {
  let latest: OrchestrationV2LatestVisibleMessageSummary | null = null;
  for (const thread of threads) {
    const message = thread.source.latestVisibleMessage;
    if (message === null) continue;
    if (latest === null || DateTime.isGreaterThan(message.updatedAt, latest.updatedAt)) {
      latest = message;
    }
  }
  return latest === null
    ? null
    : {
        id: latest.id,
        text: latest.text,
        role: latest.role,
        at: DateTime.formatIso(latest.updatedAt),
      };
}

/** What follows the state on a bot's row: the last message on one line, or its role when it has none to lead. */
export function botLineMessage(
  input: {
    readonly message: { readonly id: string; readonly text: string } | null;
    readonly role: string;
    readonly hasLead: boolean;
  },
  resolve: M = mFallback,
): string {
  const written = input.message === null ? "" : messagePreviewLine(input.message, resolve);
  return written || (input.hasLead ? "" : input.role.trim());
}

const timeZones = new Map<string, DateTime.TimeZone>();
const timeZoneNamed = (name: string) => {
  let zone = timeZones.get(name);
  if (zone === undefined) {
    zone = DateTime.zoneMakeNamedUnsafe(name);
    timeZones.set(name, zone);
  }
  return zone;
};

/** The calendar day of a time in a zone, as the UTC midnight of that date: days apart stay whole across DST. */
const dayIn = (time: number, zone: DateTime.TimeZone) =>
  Date.parse(DateTime.formatIsoDate(DateTime.setZone(DateTime.makeUnsafe(time), zone)));

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** "10:42" today, then yesterday, the weekday for the last week, the date beyond, in the zone of now. */
export function formatBotTime(input: {
  readonly at: string;
  readonly now: number;
  readonly locale: string | undefined;
  readonly yesterday: string;
}): string {
  const at = Date.parse(input.at);
  if (Number.isNaN(at)) return "";
  // Read on each call: a phone or a laptop that travels changes zone while the app runs.
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone = timeZoneNamed(timeZone);
  const days = Math.round((dayIn(input.now, zone) - dayIn(at, zone)) / 86_400_000);
  const format = (options: Intl.DateTimeFormatOptions) => {
    // A sidebar formats a time per bot on each render: one formatter per locale, zone and shape.
    const key = `${input.locale ?? ""}|${timeZone}|${JSON.stringify(options)}`;
    let formatter = dateFormatters.get(key);
    if (formatter === undefined) {
      formatter = new Intl.DateTimeFormat(input.locale, { ...options, timeZone });
      dateFormatters.set(key, formatter);
    }
    return formatter.format(at);
  };
  if (days <= 0) return format({ hour: "numeric", minute: "2-digit" });
  if (days === 1) return input.yesterday;
  if (days < 7) return format({ weekday: "short" });
  return format({ day: "numeric", month: "short" });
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
 * A child follows its parent even to another bot. The main chat is no task, but its subagents are.
 */
export function botTasks(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId | null,
  botId: BotId,
  mainThreadId?: ThreadId,
  /** Whether the settled threads of a group stay, for a list that shows all a group holds. */
  options: { readonly settledInGroups?: boolean } = {},
): ReadonlyArray<BotTask> {
  const place = placement(shells, environmentId);
  return tasksAmong(
    place,
    place.live.filter((thread) => place.isTask(thread) && place.placeOf(thread).bot === botId),
    mainThreadId,
    options,
  );
}

/** The tasks made of `own`, the threads filed under one bot. */
function tasksAmong(
  { live, taskOf }: Pick<ReturnType<typeof placement>, "live" | "taskOf">,
  own: ReadonlyArray<BotThread>,
  mainThreadId: ThreadId | undefined,
  options: { readonly settledInGroups?: boolean },
): ReadonlyArray<BotTask> {
  if (own.length === 0) return [];
  const roots = new Map<ThreadId, { children: Array<BotThread>; orphan: BotTask["orphan"] }>();
  for (const thread of own) {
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
    if (settled && entry.children.length === 0) {
      return options.settledInGroups === true && thread.group
        ? [{ thread, children: [], dimmed: false, orphan: entry.orphan }]
        : [];
    }
    return [{ thread, children: entry.children, dimmed: settled, orphan: entry.orphan }];
  });
}

/**
 * `botThreads` and `botTasks` for every bot of an environment, for a list of them all: each thread's
 * place is found once, not once per bot.
 */
export function botRoster(shells: ReadonlyArray<BotThread>, environmentId: EnvironmentId) {
  const place = placement(shells, environmentId);
  const threads = new Map<BotId, Array<BotThread>>();
  const filed = new Map<BotId, Array<BotThread>>();
  const add = (to: Map<BotId, Array<BotThread>>, bot: BotId | undefined, thread: BotThread) => {
    if (bot === undefined) return;
    const known = to.get(bot);
    if (known === undefined) to.set(bot, [thread]);
    else known.push(thread);
  };
  for (const thread of place.live) {
    const { bot } = place.placeOf(thread);
    add(threads, thread.source.botId ?? bot, thread);
    if (place.isTask(thread)) add(filed, bot, thread);
  }
  return {
    threadsOf: (botId: BotId): ReadonlyArray<BotThread> => threads.get(botId) ?? [],
    tasksOf: (botId: BotId, mainThreadId?: ThreadId): ReadonlyArray<BotTask> =>
      tasksAmong(place, filed.get(botId) ?? [], mainThreadId, {}),
  };
}

/** The states that show through a folded task, most urgent first. */
const URGENT_DOTS = ["input", "failed", "working", "queued"] as const;

/** The thread whose dot a folded task shows: its most urgent one, the task itself first. */
export function taskDotThread(task: BotTask): BotThread {
  const all = [task.thread, ...task.children].map((thread) => ({
    thread,
    dot: resolveThreadDot(thread).dot,
  }));
  for (const urgent of URGENT_DOTS) {
    const found = all.find(({ dot }) => dot === urgent);
    if (found !== undefined) return found.thread;
  }
  return task.thread;
}

/**
 * A task the bot's row keeps in view: it is not done, waits for another bot, or something under it
 * still moves, failed or waits for you. The rest fold away under the row's "N done".
 */
export function isTaskOngoing(task: BotTask, waitsOnBot: boolean): boolean {
  return waitsOnBot || resolveThreadDot(taskDotThread(task)).dot !== "done";
}

/** A bot's tasks of one thread group, as its list shows them under one heading. */
export interface BotTaskGroup {
  readonly group: ThreadGroup;
  /** Oldest first, so a thread keeps its place from one state to the next. */
  readonly tasks: ReadonlyArray<BotTask>;
  readonly doneCount: number;
  /** Nothing is left to do in it: it folds and goes last. */
  readonly finished: boolean;
  /** The threads whose dots show on the folded heading: one that waits for the user, one that failed. */
  readonly calls: ReadonlyArray<BotThread>;
}

const olderFirst = (left: BotThread, right: BotThread) =>
  left.createdAt < right.createdAt || (left.createdAt === right.createdAt && left.id < right.id)
    ? -1
    : 1;

/**
 * The tasks by thread group, the finished groups last, and those in no group in their own order.
 * A task is done when `isTaskOngoing` says so. A settled one is too, even after a failure: the user
 * is through with it, though its failure still shows on the heading.
 */
export function groupBotTasks(
  tasks: ReadonlyArray<BotTask>,
  waitsOnBot: (task: BotTask) => boolean,
): { readonly ungrouped: ReadonlyArray<BotTask>; readonly groups: ReadonlyArray<BotTaskGroup> } {
  const byId = new Map<string, Array<BotTask>>();
  for (const task of tasks) {
    const { group } = task.thread;
    if (!group) continue;
    const members = byId.get(group.id);
    if (members === undefined) byId.set(group.id, [task]);
    else members.push(task);
  }
  const isDone = (task: BotTask) => {
    const waits = waitsOnBot(task);
    if (!isTaskOngoing(task, waits)) return true;
    if (waits || task.thread.settledAt === null) return false;
    const { dot } = resolveThreadDot(taskDotThread(task));
    return dot !== "input" && dot !== "working" && task.children.length === 0;
  };
  const groups = Array.from(byId.values(), (members): BotTaskGroup => {
    const sorted = [...members].sort((left, right) => olderFirst(left.thread, right.thread));
    const doneCount = sorted.filter(isDone).length;
    const threads = sorted.flatMap((task) => [task.thread, ...task.children]);
    return {
      group: sorted[0]!.thread.group!,
      tasks: sorted,
      doneCount,
      finished: doneCount === sorted.length,
      calls: (["input", "failed"] as const).flatMap(
        (call) => threads.find((thread) => resolveThreadDot(thread).dot === call) ?? [],
      ),
    };
  }).sort(
    (left, right) =>
      Number(left.finished) - Number(right.finished) ||
      olderFirst(left.tasks[0]!.thread, right.tasks[0]!.thread),
  );
  return { ungrouped: tasks.filter((task) => !task.thread.group), groups };
}

/**
 * The thread a task counts as in its bot's totals: a decision before work before itself. Its dot is
 * `taskDotThread`'s, which also knows plans, failures and the queue.
 */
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
