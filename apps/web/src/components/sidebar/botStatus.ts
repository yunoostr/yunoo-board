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
