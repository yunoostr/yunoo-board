import { useAtomValue } from "@effect/atom-react";
import type { BotId, EnvironmentId } from "@yunoo/contracts";

import { appAtomRegistry } from "../../state/atom-registry";
import { useInbox } from "../../state/inbox";
import { environmentThreadShells } from "../../state/threads";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { botChatDestination, botHomeContent } from "./bot-home.logic";

/** Opens a bot's chat, as the desktop does; see `botChatDestination`. */
export function useOpenBotChat() {
  const selectDetail = useSelectWorkspaceDetail();
  return (params: { readonly environmentId: string; readonly botId: string }) =>
    selectDetail(
      botChatDestination(
        appAtomRegistry.get(environmentThreadShells.visibleThreadShellsAtom),
        params,
      ),
    );
}

/** `botHomeContent` over the listed threads and the inbox. */
export function useBotHomeContent(
  environmentId: EnvironmentId,
  botId: BotId,
  threadId: string | null = null,
) {
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const { pending } = useInbox();
  return botHomeContent({ shells, inbox: pending, environmentId, botId, threadId });
}
