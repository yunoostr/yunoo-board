import type { BotId, EnvironmentId, ScopedThreadRef, ThreadId } from "@yunoo/contracts";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { useEffect, useEffectEvent } from "react";
import { useRightPanelStore } from "~/rightPanelStore";
import { useBotsOf } from "../../state/bots";

/** Puts the bot's own tab in the right panel of its main chat, and takes it off any other thread. */
export function useBotPanelTab({
  activeThreadEnvironmentId,
  activeThreadId,
  isServerThread,
  threadBotId,
  autoOpenBotTab,
}: {
  readonly activeThreadEnvironmentId: EnvironmentId;
  readonly activeThreadId: ThreadId;
  readonly isServerThread: boolean;
  /** The thread's bot, or the bot picked for a draft. */
  readonly threadBotId: BotId | null;
  /**
   * Whether the bot's tab may open the panel by itself: wide layout, proactive panels on. Null
   * while the settings load: the tab waits for them.
   */
  readonly autoOpenBotTab: boolean | null;
}): void {
  const { bots, loaded } = useBotsOf(threadBotId === null ? null : activeThreadEnvironmentId);
  const homeBot = isServerThread
    ? bots.find((bot) => bot.id === threadBotId && bot.mainThreadId === activeThreadId)
    : undefined;
  const tabBotId = homeBot?.id ?? null;
  // Until the bots have arrived, nothing says whether this is the bot's chat.
  const botKnown = threadBotId === null || loaded;
  // The settings decide whether the tab may open the panel; the bots and threads, where it goes.
  const botTabReady = autoOpenBotTab !== null && botKnown;
  // The name and the open rule are read when the tab is placed, so a resize or a renamed bot
  // never brings back a tab closed on this chat.
  const syncBotTab = useEffectEvent((threadRef: ScopedThreadRef, botId: BotId | null) => {
    useRightPanelStore
      .getState()
      .syncBotTab(
        threadRef,
        botId === null || homeBot === undefined ? null : { id: botId, name: homeBot.name },
        autoOpenBotTab === true,
      );
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- places or removes the bot's tab in this chat's panel, an external store
  useEffect(() => {
    if (!botTabReady) return;
    syncBotTab(scopeThreadRef(activeThreadEnvironmentId, activeThreadId), tabBotId);
  }, [activeThreadEnvironmentId, activeThreadId, tabBotId, botTabReady]);
}
