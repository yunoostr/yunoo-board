import { messagePreviewLine } from "@yunoo/client-runtime/state/botMailRows";
import {
  type BotTask,
  type BotTaskGroup,
  type BotThread,
  botTasks,
  botThreads,
  groupBotTasks,
} from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import { resolveThreadDot, type ThreadDot } from "@yunoo/client-runtime/state/thread-dot";
import {
  type BotId,
  type EnvironmentId,
  isListedThreadLineage,
  type ProjectId,
  type ThreadId,
} from "@yunoo/contracts";

import type { MessageResolver } from "../../i18n/messages";
import { lastKnown } from "../../state/bot-directory.logic";

/**
 * Whether a bot's page shows its threads rather than its profile. A page opened to write, or to
 * wait for a chat, does: the composer is there.
 */
export const showsBotThreads = (params: {
  readonly view?: "threads" | undefined;
  readonly focusComposer?: boolean | undefined;
  readonly openChat?: boolean | undefined;
}): boolean =>
  params.view === "threads" || params.focusComposer === true || params.openChat === true;

/** Whether a row is grey: the thread is done or put away. A failure never is, so it always shows. */
export const threadRowIsFaded = (
  dot: ThreadDot,
  info: { readonly settled: boolean; readonly snoozed: boolean },
): boolean => dot === "done" || (dot !== "failed" && (info.settled || info.snoozed));

/**
 * The bot's threads besides its main chat, those it launched included, as its page and its sheet
 * list them: the pinned ones first, then those at work or waiting for you, then the others, each
 * part newest first. No side chats; a subagent comes with the thread it works for, whose dot it can
 * change. An environment that is not connected shows each thread as it was last seen.
 */
export function botPageTasks(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId,
  botId: BotId,
  offline: boolean,
  mainThreadId: ThreadId | undefined,
): ReadonlyArray<BotTask> {
  const known = offline ? shells.map(lastKnown) : shells;
  // The sidebar's tasks leave out settled threads, which this list keeps.
  const tasks = new Map(
    botTasks(known, environmentId, botId, mainThreadId).map((task) => [task.thread.id, task]),
  );
  return botThreads(known, environmentId, botId)
    .filter((thread) => thread.id !== mainThreadId && isListedThreadLineage(thread.lineage))
    .map((thread) => {
      const task = tasks.get(thread.id) ?? { thread, children: [], dimmed: false, orphan: null };
      // Any of its threads counts: a failed subagent takes the dot of a thread still at work.
      const isMoving = [task.thread, ...task.children].some((member) => {
        const { dot } = resolveThreadDot(member);
        return dot === "input" || dot === "working";
      });
      return { task, isMoving };
    })
    .sort(
      (left, right) =>
        Number(right.task.thread.pinnedAt != null) - Number(left.task.thread.pinnedAt != null) ||
        Number(right.isMoving) - Number(left.isMoving) ||
        right.task.thread.updatedAt.localeCompare(left.task.thread.updatedAt),
    )
    .map(({ task }) => task);
}

/** The ticket's key, then the title: "COU-859 · Date picker". */
export function botTaskTitle(
  thread: Pick<BotThread, "issues">,
  /** The thread's, as the reader's language says it. */
  title: string,
): string {
  const key = thread.issues?.[0]?.displayKey;
  return key === undefined ? title : `${key} · ${title}`;
}

/** The last message on one line, or "" while the server has none (it does not send it everywhere yet). */
export const botTaskMessage = (
  { source: { latestVisibleMessage } }: Pick<BotThread, "source">,
  resolve?: MessageResolver,
): string =>
  latestVisibleMessage === null ? "" : messagePreviewLine(latestVisibleMessage, resolve);

/** Rows in no group shown before "See older tasks", so a bot with hundreds of tasks opens fast. */
export const TASK_PAGE_SIZE = 50;

/** A group with threads of two bots lists under each, and folds under each on its own. */
export const botThreadGroupKey = (environmentId: EnvironmentId, botId: BotId, groupId: string) =>
  `${environmentId}:${botId}:${groupId}`;

export interface ShownBotTaskGroup extends BotTaskGroup {
  readonly key: string;
  readonly open: boolean;
}

/** What a bot's page and its sheet list: the threads in no group, then the thread groups. */
export interface BotTaskList {
  readonly ungrouped: ReadonlyArray<BotTask>;
  /** More threads in no group than `limit` lets through. */
  readonly hasMore: boolean;
  readonly groups: ReadonlyArray<ShownBotTaskGroup>;
}

/** `limit` counts the threads in no group: a group counts and shows all of its own. */
export function botTaskList(input: {
  readonly tasks: ReadonlyArray<BotTask>;
  readonly waitsOnBot: (task: BotTask) => boolean;
  readonly keyOf: (groupId: string) => string;
  /** What the user chose, by key; a group with no choice is open until it is finished. */
  readonly openGroups: Readonly<Record<string, boolean>>;
  readonly limit: number;
}): BotTaskList {
  const { ungrouped, groups } = groupBotTasks(input.tasks, input.waitsOnBot);
  return {
    ungrouped: ungrouped.slice(0, input.limit),
    hasMore: ungrouped.length > input.limit,
    groups: groups.map((tasks) => {
      const key = input.keyOf(tasks.group.id);
      return { ...tasks, key, open: input.openGroups[key] ?? !tasks.finished };
    }),
  };
}

/** The threads whose rows are on screen: a folded group shows none. */
export const shownBotThreads = (list: BotTaskList): ReadonlyArray<BotThread> =>
  [...list.ungrouped, ...list.groups.flatMap((group) => (group.open ? group.tasks : []))].map(
    ({ thread }) => thread,
  );

type LaunchProject = Pick<EnvironmentProject, "environmentId" | "id" | "archivedAt" | "isScratch">;

/**
 * The projects a bot's task can start in: the bot's own, in its order, or every project of its
 * environment when none of them is left. Archived and scratch projects are never offered.
 */
export function botLaunchProjects<P extends LaunchProject>(input: {
  readonly environmentId: EnvironmentId;
  readonly botProjects: ReadonlyArray<ProjectId>;
  readonly projects: ReadonlyArray<P>;
}): ReadonlyArray<P> {
  const usable = input.projects.filter(
    (project) =>
      project.environmentId === input.environmentId &&
      project.archivedAt == null &&
      project.isScratch !== true,
  );
  const own = input.botProjects.flatMap((id) => usable.find((project) => project.id === id) ?? []);
  return own.length > 0 ? own : usable;
}

/** The project the composer shows: the draft's when the bot may use it, else the first one. */
export function botLaunchProject<P extends Pick<EnvironmentProject, "id">>(
  choices: ReadonlyArray<P>,
  draftProjectId: ProjectId | undefined,
): P | null {
  return choices.find((project) => project.id === draftProjectId) ?? choices[0] ?? null;
}

/**
 * What a screen reader says for a task: its state, title, flags (settled, snoozed, pinned), last
 * message and time, without the empty ones.
 */
export const botTaskAccessibilityLabel = (parts: {
  readonly state: string;
  readonly title: string;
  readonly flags: ReadonlyArray<string>;
  readonly message: string;
  readonly time: string;
}): string =>
  [parts.state, parts.title, ...parts.flags, parts.message, parts.time]
    .filter((part) => part !== "")
    .join(", ");
