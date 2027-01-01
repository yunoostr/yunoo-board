import {
  type BotTask,
  botTasks,
  type BotThread,
  botThreads,
  taskDotThread,
} from "@yunoo/client-runtime/state/botStatus";
import { resolveThreadDot } from "@yunoo/client-runtime/state/thread-dot";
import { threadGroups } from "@yunoo/client-runtime/state/thread-groups";
import { effectiveSnoozed } from "@yunoo/client-runtime/state/thread-settled";
import {
  sortPinnedThreadsByOrderKey,
  sortSettledThreads,
} from "@yunoo/client-runtime/state/thread-sort";
import {
  type Bot,
  type ContextMenuItem,
  type EnvironmentId,
  isListedThreadLineage,
  type ProjectId,
  type ThreadGroup,
  type ThreadId,
} from "@yunoo/contracts";

import type { DraftId } from "../../composerDraftStore";
import type { ThreadActionMenuId } from "../threadActionMenu.logic";

/** A thread of the row or of its "⌄" list. */
export interface TabThread {
  readonly thread: BotThread;
  /** Whose state the icon shows: the thread's own, or its most urgent subagent's. */
  readonly status: BotThread;
  /** Set on a thread that works under another: that one's title, null when it is unknown. */
  readonly under: { readonly title: string | null } | null;
}

export interface BotTabs {
  /** One per open thread of the bot, in the order of the tabs. */
  readonly tabs: ReadonlyArray<TabThread>;
  /** The open subagents of those threads, which have no tab of their own. */
  readonly subagents: ReadonlyArray<TabThread>;
  /** Settled and snoozed ones, the latest first. */
  readonly closed: ReadonlyArray<BotThread>;
}

type Dated = Pick<BotThread, "id" | "createdAt">;

const isNewer = (left: Dated, right: Dated) =>
  left.createdAt === right.createdAt ? left.id > right.id : left.createdAt > right.createdAt;

const newestFirst = (left: TabThread, right: TabThread) =>
  isNewer(left.thread, right.thread) ? -1 : 1;

/**
 * Pinned threads first, in the order the user gave them, then the newest. Never by state, title or
 * last activity: a tab keeps its place while its thread works.
 */
function inTabOrder(tabs: ReadonlyArray<TabThread>): ReadonlyArray<TabThread> {
  const byId = new Map(tabs.map((tab) => [tab.thread.id, tab]));
  const pinned = sortPinnedThreadsByOrderKey(
    tabs.flatMap(({ thread }) => (thread.pinnedAt == null ? [] : [thread])),
  );
  return [
    ...pinned.flatMap((thread) => byId.get(thread.id) ?? []),
    ...tabs.filter(({ thread }) => thread.pinnedAt == null).toSorted(newestFirst),
  ];
}

const tabOfTask = (task: BotTask): ReadonlyArray<TabThread> =>
  // A settled parent is closed; what still works under it is not.
  task.dimmed
    ? task.children.map((thread) => ({
        thread,
        status: thread,
        under: { title: task.thread.title },
      }))
    : [
        {
          thread: task.thread,
          status: taskDotThread(task),
          under: task.orphan === null ? null : { title: task.orphan.parentTitle },
        },
      ];

/** A bot's threads as the row shows them. Its main chat is the bot itself, not one of them. */
export function botTabs(input: {
  readonly shells: ReadonlyArray<BotThread>;
  readonly environmentId: EnvironmentId;
  readonly bot: Pick<Bot, "id" | "mainThreadId">;
  readonly now: string;
}): BotTabs {
  const { shells, environmentId, bot, now } = input;
  const isSnoozed = (thread: BotThread) => effectiveSnoozed(thread, { now });
  const tasks = botTasks(shells, environmentId, bot.id, bot.mainThreadId);
  const open = tasks.flatMap(tabOfTask);
  const snoozed = open.filter(({ thread }) => isSnoozed(thread));
  const settled = botThreads(shells, environmentId, bot.id).filter(
    (thread) =>
      thread.settledAt !== null &&
      thread.id !== bot.mainThreadId &&
      isListedThreadLineage(thread.lineage),
  );
  return {
    tabs: inTabOrder(open.filter(({ thread }) => !isSnoozed(thread))),
    subagents: tasks.flatMap((task) =>
      task.dimmed
        ? []
        : task.children.map((thread) => ({
            thread,
            status: thread,
            under: { title: task.thread.title },
          })),
    ),
    closed: [...snoozed.map(({ thread }) => thread), ...sortSettledThreads(settled)],
  };
}

/** Whether anything was said in the thread, or waits in line to be. */
const hasMessages = ({ latestUserMessageAt, latestRun, source }: BotThread) =>
  latestUserMessageAt !== null ||
  latestRun !== null ||
  source.latestVisibleMessage !== null ||
  source.queue != null;

/**
 * The bot's main chat, when it can be opened as it is. Null when the server has yet to make one, or
 * to replace one that is gone or was moved out of the bot's folder.
 */
export function openableMainChat(input: {
  readonly shells: ReadonlyArray<BotThread>;
  readonly environmentId: EnvironmentId;
  readonly bot: Pick<Bot, "id" | "mainThreadId">;
  /** The projects known not to be a bot's own folder. */
  readonly isOrdinaryProject: (projectId: ProjectId) => boolean;
}): BotThread | null {
  const { shells, environmentId, bot } = input;
  const thread = shells.find(
    (shell) => shell.environmentId === environmentId && shell.id === bot.mainThreadId,
  );
  return thread !== undefined &&
    thread.archivedAt === null &&
    thread.source.deletedAt === null &&
    thread.source.botId === bot.id &&
    !input.isOrdinaryProject(thread.projectId)
    ? thread
    : null;
}

/**
 * Where opening a bot leads: its main chat if something was said there, else the first tab where
 * something was. Null when nothing was said anywhere, for its empty main chat.
 */
export function conversationOfBot(
  input: Parameters<typeof openableMainChat>[0] & {
    readonly now: string;
    /** Threads being closed: they do not come back in place of themselves. */
    readonly without?: ReadonlySet<ThreadId>;
  },
): ThreadId | null {
  const mainChat = openableMainChat(input);
  const candidates = [
    ...(mainChat === null ? [] : [mainChat]),
    ...botTabs(input).tabs.map(({ thread }) => thread),
  ];
  return (
    candidates.find((thread) => hasMessages(thread) && input.without?.has(thread.id) !== true)
      ?.id ?? null
  );
}

/** A chat among the bot's tabs that was not sent yet. */
export interface UnsentChat {
  /** The id its thread takes once sent: the tab stays the same one. */
  readonly id: ThreadId;
  readonly draftId: DraftId;
  readonly createdAt: string;
}

/** The threads' tabs with the chats not sent yet, each where its thread will be. */
export function withUnsentChats(
  tabs: BotTabs["tabs"],
  chats: ReadonlyArray<UnsentChat>,
): ReadonlyArray<TabThread | UnsentChat> {
  if (chats.length === 0) return tabs;
  const row: Array<TabThread | UnsentChat> = [...tabs];
  for (const chat of chats.toSorted((left, right) => (isNewer(left, right) ? 1 : -1))) {
    const at = row.findIndex(
      (tab) => "draftId" in tab || (tab.thread.pinnedAt == null && isNewer(chat, tab.thread)),
    );
    row.splice(at === -1 ? row.length : at, 0, chat);
  }
  return row;
}

/** The tab that takes the place of one that closes: the next, else the one before it. */
export function tabBeside(tabs: BotTabs["tabs"], threadId: ThreadId): ThreadId | null {
  const at = tabs.findIndex(({ thread }) => thread.id === threadId);
  return at === -1 ? null : ((tabs[at + 1] ?? tabs[at - 1])?.thread.id ?? null);
}

/** The bot whose tabs show a thread that names none: a worker or a subagent goes with its launcher's. */
export function botHolding<B extends Pick<Bot, "id">>(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId,
  bots: ReadonlyArray<B>,
  threadId: ThreadId,
): B | null {
  // While the server archives the open thread, its page still shows the bot's other tabs.
  const placed = shells.map((thread) =>
    thread.id === threadId && thread.archivedAt !== null ? { ...thread, archivedAt: null } : thread,
  );
  return (
    bots.find((bot) =>
      botThreads(placed, environmentId, bot.id).some((thread) => thread.id === threadId),
    ) ?? null
  );
}

/**
 * What "⌄" lists. A thread that waits for the user comes first; the rest keep the tabs' order. A
 * group is listed whole, even its threads that have a tab: its heading holds the group's actions.
 */
export function otherThreads(input: {
  readonly tabs: ReadonlyArray<TabThread>;
  readonly subagents: ReadonlyArray<TabThread>;
  readonly shownIds: ReadonlySet<string>;
  readonly query: string;
}): ReadonlyArray<TabThread> {
  const query = input.query.trim().toLocaleLowerCase();
  const dotOf = ({ status }: TabThread) => resolveThreadDot(status).dot;
  const listed =
    query === ""
      ? [
          ...input.tabs.filter(({ thread }) => thread.group || !input.shownIds.has(thread.id)),
          // The finished ones would bury the rest: the search finds them.
          ...input.subagents.filter(
            (entry) =>
              !input.shownIds.has(entry.thread.id) &&
              ["input", "failed", "working", "queued"].includes(dotOf(entry)),
          ),
        ]
      : [...input.tabs, ...input.subagents].filter(({ thread }) =>
          [thread.title, thread.group?.name ?? ""].some((name) =>
            name.toLocaleLowerCase().includes(query),
          ),
        );
  const waits = (entry: TabThread) => dotOf(entry) === "input";
  return [...listed.filter(waits), ...listed.filter((entry) => !waits(entry))];
}

export interface ThreadBlock {
  /** Null for a thread that is in no group. */
  readonly group: ThreadGroup | null;
  readonly entries: ReadonlyArray<TabThread>;
}

/** Brings the threads of a group together, at the place of its first one. */
export function threadBlocks(entries: ReadonlyArray<TabThread>): ReadonlyArray<ThreadBlock> {
  const groups = threadGroups(entries.map((entry) => ({ entry, group: entry.thread.group })));
  const placed = new Set<string>();
  return entries.flatMap((entry): ReadonlyArray<ThreadBlock> => {
    const group = entry.thread.group ?? null;
    if (group === null) return [{ group, entries: [entry] }];
    if (placed.has(group.id)) return [];
    placed.add(group.id);
    return [{ group, entries: (groups.get(group.id) ?? []).map((member) => member.entry) }];
  });
}

export const TAB_GAP = 2;

/**
 * The tabs that fit, in order. Those in `keep` always show, the first one above all: they take the
 * place of the last tabs, so the ones before stay where they are.
 */
export function fitTabs(input: {
  readonly ids: ReadonlyArray<string>;
  readonly widths: ReadonlyMap<string, number>;
  readonly available: number;
  readonly keep: ReadonlyArray<string>;
}): ReadonlyArray<string> {
  const { ids, available } = input;
  const keep = input.keep.filter(
    (id, index) => ids.includes(id) && input.keep.indexOf(id) === index,
  );
  const widthOf = (id: string) => (input.widths.get(id) ?? 0) + TAB_GAP;
  const widthOfAll = (list: ReadonlyArray<string>) =>
    list.reduce((total, id) => total + widthOf(id), 0);
  const shown: Array<string> = [];
  for (const id of ids) {
    if (widthOfAll(shown) + widthOf(id) > available) break;
    shown.push(id);
  }
  for (const [rank, id] of keep.entries()) {
    if (shown.includes(id)) continue;
    const kept = shown.filter((shownId) => keep.includes(shownId));
    if (rank > 0 && widthOfAll(kept) + widthOf(id) > available) continue;
    while (widthOfAll(shown) + widthOf(id) > available) {
      const last = shown.findLastIndex((shownId) => !keep.includes(shownId));
      if (last === -1) break;
      shown.splice(last, 1);
    }
    shown.push(id);
  }
  return shown;
}

type MenuItem = ContextMenuItem<ThreadActionMenuId>;

/** The tab's menu, in three parts: the thread, where it belongs, then finding and removing it. */
const MENU_ORDER: ReadonlyArray<ReadonlyArray<string>> = [
  [
    "rename",
    "regenerate-title",
    "pin",
    "unpin",
    "mark-unread",
    "settle",
    "unsettle",
    "snooze",
    "unsnooze",
    "auto-settle",
  ],
  [
    "bots",
    "groups",
    "group",
    "ungroup",
    "move-workspace",
    "turn-into-project",
    "continue-elsewhere",
    "new-thread-on-branch",
    "popout",
  ],
];

/** An action this list does not know keeps its place at the end: none is ever lost. */
export function arrangeThreadTabMenu(items: ReadonlyArray<MenuItem>): ReadonlyArray<MenuItem> {
  const named = new Set(MENU_ORDER.flat());
  const parts = [
    ...MENU_ORDER.map((ids) => ids.flatMap((id) => items.find((item) => item.id === id) ?? [])),
    items.filter((item) => !named.has(item.id)),
  ].filter((part) => part.length > 0);
  return parts.flatMap((part, partIndex) =>
    part.map(({ separatorBefore: _, ...item }, index) =>
      partIndex > 0 && index === 0 ? { ...item, separatorBefore: true } : item,
    ),
  );
}
