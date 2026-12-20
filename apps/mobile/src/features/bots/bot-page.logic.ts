import {
  type BotThread,
  botThreads,
  needsDecision,
  rootBotThreads,
  summarizeBotThreads,
} from "@yunoo/client-runtime/state/botStatus";
import type { BotId, EnvironmentId } from "@yunoo/contracts";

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
 * The bot's tasks as the desktop's profile page lists them: its own threads, no subagents or
 * workers, those at work or waiting first, then the finished ones, each group newest first.
 * An environment that is not connected shows each task as it was last seen.
 */
export function botPageTasks(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId,
  botId: BotId,
  offline: boolean,
): ReadonlyArray<BotThread> {
  const own = rootBotThreads(botThreads(shells, environmentId, botId));
  return [...(offline ? own.map(lastKnown) : own)].sort(
    (left, right) =>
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
