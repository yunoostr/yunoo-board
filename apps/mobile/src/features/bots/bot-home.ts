import { useAtomValue } from "@effect/atom-react";
import { BotId, EnvironmentId } from "@yunoo/contracts";

import { appAtomRegistry } from "../../state/atom-registry";
import { useBot } from "../../state/bot-directory";
import { botEnvironment } from "../../state/bots";
import { useAtomCommand } from "../../state/use-atom-command";
import { useInbox } from "../../state/inbox";
import { environmentThreadShells } from "../../state/threads";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { botChatDestination, botHomeContent } from "./bot-home.logic";

/**
 * Opens a bot's main chat, as the desktop does: the server names it, and makes it the first time
 * (`bots.openMainThread`). When it cannot, the bot's page or its latest chat, as before.
 */
export function useOpenBotChat() {
  const selectDetail = useSelectWorkspaceDetail();
  const openMainThread = useAtomCommand(botEnvironment.openMainThread, { reportFailure: false });
  const open = async (params: BotParams) => {
    const result = await openMainThread({
      environmentId: EnvironmentId.make(params.environmentId),
      input: { id: BotId.make(params.botId) },
    });
    selectDetail(
      result._tag === "Success"
        ? {
            name: "Thread",
            params: { environmentId: params.environmentId, threadId: result.value.threadId },
          }
        : botChatDestination(
            appAtomRegistry.get(environmentThreadShells.visibleThreadShellsAtom),
            params,
          ),
    );
  };
  return (params: BotParams) => void open(params);
}

type BotParams = { readonly environmentId: string; readonly botId: string };

/** `botHomeContent` over the listed threads and the inbox. */
export function useBotHomeContent(
  environmentId: EnvironmentId,
  botId: BotId,
  threadId: string | null = null,
) {
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const { pending } = useInbox();
  const mainThreadId = useBot(environmentId, botId)?.bot.mainThreadId;
  return botHomeContent({ shells, inbox: pending, environmentId, botId, threadId, mainThreadId });
}
