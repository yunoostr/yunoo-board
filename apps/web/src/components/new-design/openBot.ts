import type { AnyRouter } from "@tanstack/react-router";
import { isScratchProject } from "@yunoo/client-runtime/state/projects";
import type { BotId, EnvironmentId, ProjectId, ThreadId } from "@yunoo/contracts";

import { isNewDesign } from "~/hooks/useNewDesign";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readSidebarBots } from "~/state/bots";
import { readProject, readVisibleThreadShells } from "~/state/entities";
import { environmentServerConfigsAtom } from "~/state/server";
import { environmentShell } from "~/state/shell";
import { conversationOfBot, openableMainChat } from "./threadTabs.logic";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The bot was opened, not its Home: its page leads to the conversation there is. */
    opensBot?: boolean;
  }
}

/** Whether the project is known not to be the folder where bots have their main chats. */
export const isOrdinaryProjectOf =
  (environmentId: EnvironmentId) =>
  (projectId: ProjectId): boolean => {
    const project = readProject({ environmentId, projectId });
    return (
      project !== null &&
      !isScratchProject(
        project,
        appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.scratchWorkspaceRoot,
      )
    );
  };

/** What this device knows of the bot's threads. Null while it knows nothing of them. */
function readBotThreads(environmentId: EnvironmentId, botId: BotId) {
  const bot = readSidebarBots().entries.find(
    (entry) => entry.environmentId === environmentId && entry.bot.id === botId,
  )?.bot;
  if (bot === undefined || !appAtomRegistry.get(environmentShell.hasSnapshotAtom(environmentId))) {
    return null;
  }
  return {
    shells: readVisibleThreadShells(),
    environmentId,
    bot,
    isOrdinaryProject: isOrdinaryProjectOf(environmentId),
  };
}

interface OpenBotInput {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly replace?: boolean;
}

const openThread = (
  router: AnyRouter,
  { environmentId, replace = false }: OpenBotInput,
  threadId: ThreadId,
) =>
  router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId, threadId },
    replace,
  });

/** Opens the bot's Home: its main chat, straight away when it is there. */
export function openBotHome(router: AnyRouter, input: OpenBotInput): Promise<void> {
  const { environmentId, botId, replace = false } = input;
  const threads = readBotThreads(environmentId, botId);
  const mainChat = threads === null ? null : openableMainChat(threads);
  if (mainChat !== null) return openThread(router, input, mainChat.id);
  return router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId, botId },
    replace,
  });
}

/**
 * Opens a bot where there is something to read: its Home, else its first tab with a message, else
 * its empty Home. Decided before leaving the page, so that Home never flashes on the way. When its
 * threads are not known yet, the bot's page decides once they are.
 */
export function openBot(
  router: AnyRouter,
  input: OpenBotInput & { readonly without?: ReadonlySet<ThreadId> },
): Promise<void> {
  const { environmentId, botId, replace = false } = input;
  const params = { environmentId, botId };
  if (!isNewDesign()) {
    return router.navigate({ to: "/bots/$environmentId/$botId", params, replace });
  }
  const threads = readBotThreads(environmentId, botId);
  if (threads === null) {
    return router.navigate({
      to: "/bots/$environmentId/$botId",
      params,
      replace,
      state: { opensBot: true },
    });
  }
  const threadId = conversationOfBot({
    ...threads,
    now: new Date().toISOString(),
    ...(input.without === undefined ? {} : { without: input.without }),
  });
  return threadId === null ? openBotHome(router, input) : openThread(router, input, threadId);
}
