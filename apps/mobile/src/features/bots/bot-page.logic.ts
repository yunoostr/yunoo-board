import {
  type BotThread,
  botThreads,
  needsDecision,
  summarizeBotThreads,
} from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import {
  type BotId,
  type EnvironmentId,
  isListedThreadLineage,
  type ProjectId,
  type ThreadId,
} from "@yunoo/contracts";

import { lastKnown } from "../../state/bot-directory.logic";

export type BotTaskState = "working" | "waiting" | "error" | "done";

/** What a task's dot shows: a decision before work, work before a failure, then done. */
export function botTaskState(thread: BotThread): BotTaskState {
  if (needsDecision(thread)) return "waiting";
  if (summarizeBotThreads([thread]).running > 0) return "working";
  return thread.latestRun?.status === "failed" ? "error" : "done";
}

/** Settled work: the task neither runs nor waits for a decision; it is shown grey. */
export const botTaskIsDone = (thread: BotThread) => {
  const state = botTaskState(thread);
  return state === "done" || state === "error";
};

/**
 * The bot's threads besides its main chat, those it launched included, as its page and its sheet
 * list them: no subagents or side chats, the pinned ones first, then those at work or waiting,
 * then the finished ones, each group newest first.
 * An environment that is not connected shows each task as it was last seen.
 */
export function botPageTasks(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId,
  botId: BotId,
  offline: boolean,
  mainThreadId: ThreadId | undefined,
): ReadonlyArray<BotThread> {
  const own = botThreads(shells, environmentId, botId).filter(
    (thread) => thread.id !== mainThreadId && isListedThreadLineage(thread.lineage),
  );
  return sortBotTasks(offline ? own.map(lastKnown) : own);
}

/** The bot page's order: the pinned tasks first, then those at work or waiting, then the finished ones, each group newest first. */
export function sortBotTasks<Thread extends BotThread>(
  threads: ReadonlyArray<Thread>,
): ReadonlyArray<Thread> {
  return [...threads].sort(
    (left, right) =>
      Number(right.pinnedAt != null) - Number(left.pinnedAt != null) ||
      Number(botTaskIsDone(left)) - Number(botTaskIsDone(right)) ||
      right.updatedAt.localeCompare(left.updatedAt),
  );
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
 * What a screen reads for a task: its title, state, flags (settled, snoozed, pinned), last
 * message and time, without the empty ones.
 */
export const botTaskAccessibilityLabel = (parts: {
  readonly title: string;
  readonly state: string;
  readonly flags: ReadonlyArray<string>;
  readonly message: string;
  readonly time: string;
}): string =>
  [parts.title, parts.state, ...parts.flags, parts.message, parts.time]
    .filter((part) => part !== "")
    .join(", ");
