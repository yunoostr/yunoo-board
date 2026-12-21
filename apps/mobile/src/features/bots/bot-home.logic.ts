import {
  type BotThread,
  botHomeThread,
  botPanelContent,
} from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import { BotId, EnvironmentId, type ThreadId } from "@yunoo/contracts";

import { botTaskIsDone, sortBotTasks, TASK_PAGE_SIZE } from "./bot-page.logic";

const NO_ISSUES: ReadonlyArray<never> = [];

type BotParams = { readonly environmentId: string; readonly botId: string };

/**
 * Where a tap on a bot goes: its chat, or its page with the composer up when it has none yet,
 * which hands over to the chat if one shows once its machine has synced.
 */
export function botChatDestination(shells: ReadonlyArray<BotThread>, params: BotParams) {
  const home = botHomeThread(
    shells,
    EnvironmentId.make(params.environmentId),
    BotId.make(params.botId),
  );
  return home === null
    ? ({ name: "Bot", params: { ...params, focusComposer: true, openChat: true } } as const)
    : ({
        name: "Thread",
        params: { environmentId: String(home.environmentId), threadId: String(home.id) },
      } as const);
}

/**
 * What the bot's sheet and work row show: its threads besides its chat in the bot page's order
 * (a page of them), the inbox items of the bot and its threads, the issues linked to its threads,
 * and whether `threadId` is its chat: the server's `bot.mainThreadId`, else the stand-in rule.
 */
export function botHomeContent<Item extends EnvironmentInboxItem>(input: {
  readonly shells: ReadonlyArray<BotThread>;
  readonly inbox: ReadonlyArray<Item>;
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly threadId: string | null;
  readonly mainThreadId?: ThreadId | undefined;
}) {
  const home =
    input.mainThreadId === undefined
      ? botHomeThread(input.shells, input.environmentId, input.botId)
      : (input.shells.find(
          (thread) =>
            thread.environmentId === input.environmentId && thread.id === input.mainThreadId,
        ) ?? null);
  // ponytail: the mobile app has no Yunoo issues yet, so the issues assigned to the bot are left out.
  const content = botPanelContent({ ...input, issues: NO_ISSUES, home });
  return {
    ...content,
    threads: sortBotTasks(content.threads).slice(0, TASK_PAGE_SIZE),
    moreThreads: content.threads.length > TASK_PAGE_SIZE,
    isHome: input.threadId !== null && input.threadId === (input.mainThreadId ?? home?.id),
    atWork: content.threads.filter((thread) => !botTaskIsDone(thread)).length,
    waiting: content.inbox.length,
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
