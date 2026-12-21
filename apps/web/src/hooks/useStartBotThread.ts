import { openCommandPalette } from "../commandPaletteBus";
import { useComposerDraftStore } from "../composerDraftStore";
import { type EnvironmentBot, resolveBotLaunchProject } from "../components/bots/botAddress.logic";
import { useProjects } from "../state/entities";
import { useHandleNewThread } from "./useHandleNewThread";

/**
 * Opens a new thread with the bot, or with none for null. A bot's task starts in a project of the
 * bot's environment, wherever the default project is; with no such project, the palette asks.
 */
export function useStartBotThread() {
  const { defaultProjectRef, defaultProjectFallbackReady, handleNewThread } = useHandleNewThread();
  const projects = useProjects();
  const start = async (entry: EnvironmentBot | null, options?: { replace?: boolean }) => {
    const projectRef =
      entry === null
        ? defaultProjectRef
        : resolveBotLaunchProject({ entry, projects, defaultProjectRef });
    if (!projectRef) {
      return openCommandPalette({
        open: "new-thread-in",
        ...(entry
          ? { botLaunch: { environmentId: entry.environmentId, botId: entry.bot.id } }
          : {}),
      });
    }
    const started = await handleNewThread(projectRef, options);
    if (started) {
      useComposerDraftStore
        .getState()
        .setDraftThreadContext(started.draftId, { botId: entry?.bot.id ?? null });
    }
  };
  return { start, ready: defaultProjectFallbackReady };
}
