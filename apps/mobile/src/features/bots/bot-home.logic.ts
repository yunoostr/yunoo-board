import {
  type BotThread,
  botPanelContent,
  summarizeBotThreads,
} from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import type { BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";

import { botPageTasks, TASK_PAGE_SIZE } from "./bot-page.logic";

const NO_ISSUES: ReadonlyArray<never> = [];

/** The bot's main chat, `bot.mainThreadId`, when its thread is listed; else null. */
export const botMainThread = (
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId,
  mainThreadId: ThreadId | undefined,
): BotThread | null =>
  mainThreadId === undefined
    ? null
    : (shells.find(
        (thread) => thread.environmentId === environmentId && thread.id === mainThreadId,
      ) ?? null);

/**
 * Where a tap on a bot goes when the server could not open its main chat: the chat when it is
 * listed, else the bot's page with the composer up, which hands over to the chat if one shows
 * once its machine has synced.
 */
export function botChatDestination(
  shells: ReadonlyArray<BotThread>,
  params: { readonly environmentId: EnvironmentId; readonly botId: BotId },
  mainThreadId: ThreadId | undefined,
) {
  const main = botMainThread(shells, params.environmentId, mainThreadId);
  const route = { environmentId: String(params.environmentId), botId: String(params.botId) };
  return main === null
    ? ({ name: "Bot", params: { ...route, focusComposer: true, openChat: true } } as const)
    : ({
        name: "Thread",
        params: { environmentId: route.environmentId, threadId: String(main.id) },
      } as const);
}

/**
 * What the bot's sheet and work row show: the threads of its page (a page of them), the inbox
 * items of the bot and its threads, the issues linked to its threads, and whether `threadId` is
 * its main chat (`bot.mainThreadId`).
 */
export function botHomeContent<Item extends EnvironmentInboxItem>(input: {
  readonly shells: ReadonlyArray<BotThread>;
  readonly inbox: ReadonlyArray<Item>;
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly threadId: string | null;
  readonly mainThreadId: ThreadId | undefined;
}) {
  const tasks = botPageTasks(
    input.shells,
    input.environmentId,
    input.botId,
    false,
    input.mainThreadId,
  );
  // ponytail: the mobile app has no Yunoo issues yet, so the issues assigned to the bot are left out.
  const { inbox, linkedIssues } = botPanelContent({ ...input, issues: NO_ISSUES, home: null });
  const { running, needsDecision } = summarizeBotThreads(tasks.map(({ thread }) => thread));
  return {
    inbox,
    linkedIssues,
    tasks: tasks.slice(0, TASK_PAGE_SIZE),
    moreTasks: tasks.length > TASK_PAGE_SIZE,
    isHome: input.threadId !== null && input.threadId === input.mainThreadId,
    atWork: running + needsDecision,
    waiting: inbox.length,
  };
}

/** Whether a bot page opened before its machine synced still has to look for the bot's chat. */
export type SyncHandoff = "waiting" | "settled";

/**
 * Decides once, when the sync arrives, whether the bot's chat takes the page's place. A chat that
 * shows later, such as the one the page's first message starts, does not.
 */
export function settleSyncHandoff<Thread>(
  state: SyncHandoff,
  synced: boolean,
  findChat: () => Thread | null,
): { readonly state: SyncHandoff; readonly chat: Thread | null } {
  if (state === "settled" || !synced) return { state, chat: null };
  return { state: "settled", chat: findChat() };
}
