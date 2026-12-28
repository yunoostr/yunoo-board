import {
  type BotTask,
  type BotThread,
  botTasks,
  botThreads,
  taskDotThread,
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

import { lastKnown } from "../../state/bot-directory.logic";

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
      const { dot } = resolveThreadDot(taskDotThread(task));
      return { task, isMoving: dot === "input" || dot === "working" };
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
export function botTaskTitle(thread: Pick<BotThread, "title" | "issues">): string {
  const key = thread.issues?.[0]?.displayKey;
  return key === undefined ? thread.title : `${key} · ${thread.title}`;
}

/** The last message on one line, or "" while the server has none (it does not send it everywhere yet). */
export const botTaskMessage = (thread: Pick<BotThread, "source">): string =>
  thread.source.latestVisibleMessage?.text.trim().replace(/\s+/g, " ") ?? "";

/** Rows shown before "See older tasks", so a bot with hundreds of tasks opens fast. */
export const TASK_PAGE_SIZE = 50;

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
