import { useAtomValue } from "@effect/atom-react";
import { botHomeThread, botPanelContent } from "@yunoo/client-runtime/state/botStatus";
import { BotId, EnvironmentId } from "@yunoo/contracts";

import { appAtomRegistry } from "../../state/atom-registry";
import { useInbox } from "../../state/inbox";
import { environmentThreadShells } from "../../state/threads";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { botTaskIsDone } from "./bot-page.logic";

const NO_ISSUES: ReadonlyArray<never> = [];

/**
 * Opens a bot's chat, as the desktop does: its latest thread started from an app, or its page
 * with the composer up when it has none, where the first message starts that chat.
 */
export function useOpenBotChat() {
  const selectDetail = useSelectWorkspaceDetail();
  return (params: { readonly environmentId: string; readonly botId: string }) => {
    const home = botHomeThread(
      appAtomRegistry.get(environmentThreadShells.visibleThreadShellsAtom),
      EnvironmentId.make(params.environmentId),
      BotId.make(params.botId),
    );
    if (home === null) {
      selectDetail({ name: "Bot", params: { ...params, focusComposer: true } });
      return;
    }
    selectDetail({
      name: "Thread",
      params: { environmentId: String(home.environmentId), threadId: String(home.id) },
    });
  };
}

/**
 * What the bot's sheet lists: its threads besides its chat, the inbox items of the bot and its
 * threads, and the issues linked to its threads. `isHome` tells whether `threadId` is its chat.
 */
export function useBotHomeContent(
  environmentId: EnvironmentId,
  botId: BotId,
  threadId: string | null = null,
) {
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const { pending } = useInbox();
  const home = botHomeThread(shells, environmentId, botId);
  // ponytail: the mobile app has no Yunoo issues yet, so the issues assigned to the bot are left out.
  const content = botPanelContent({
    shells,
    inbox: pending,
    issues: NO_ISSUES,
    environmentId,
    botId,
    home,
  });
  const atWork = content.threads.filter((thread) => !botTaskIsDone(thread));
  return {
    ...content,
    isHome: home !== null && threadId === String(home.id),
    atWork: atWork.length,
    waiting: content.inbox.length,
  };
}
