import type { ScopedProjectRef, ThreadGroup } from "@yunoo/contracts";
import { useRouter } from "@tanstack/react-router";

import { openCommandPalette } from "../commandPaletteBus";
import { readEmptyBotTabDraft, useComposerDraftStore } from "../composerDraftStore";
import { type BotToStart, resolveBotLaunchProject } from "../components/bots/botAddress.logic";
import { moveDraftToProject } from "../lib/moveDraftToProject";
import { useProjects } from "../state/entities";
import { useHandleNewThread } from "./useHandleNewThread";
import { isNewDesign } from "./useNewDesign";

interface StartBotThreadOptions {
  readonly replace?: boolean;
  /** Where the bot's task starts. Left out, the bot's own project is taken. */
  readonly projectRef?: ScopedProjectRef;
  /** The thread group the bot's task joins. */
  readonly group?: ThreadGroup;
}

/**
 * Opens a new thread with the bot, or with none for null. A bot's task starts in a project of the
 * bot's environment, wherever the default project is; with no such project, the palette asks. The
 * new design opens it as a chat among the bot's tabs, and goes back to the one still empty there.
 */
export function useStartBotThread() {
  const { defaultProjectRef, defaultProjectFallbackReady, handleNewThread } = useHandleNewThread();
  const projects = useProjects();
  const router = useRouter();
  const start = async (entry: BotToStart | null, options: StartBotThreadOptions = {}) => {
    const { projectRef: chosenRef, ...draftOptions } = options;
    const inTabs = entry !== null && isNewDesign();
    if (inTabs) {
      const draftId = readEmptyBotTabDraft(entry.environmentId, entry.bot.id, options.group?.id);
      const draft =
        draftId === null ? null : useComposerDraftStore.getState().getDraftSession(draftId);
      // A chat whose project is gone could not be sent.
      const chatProject = projects.find(
        ({ environmentId, id }) => environmentId === draft?.environmentId && id === draft.projectId,
      );
      if (draftId !== null && chatProject !== undefined) {
        // A group's menu names the project, so the empty chat goes there. "+" leaves it where it is.
        const chosen =
          options.group === undefined
            ? undefined
            : projects.find(
                ({ environmentId, id }) =>
                  environmentId === chosenRef?.environmentId && id === chosenRef.projectId,
              );
        if (chosen !== undefined && chosen.id !== chatProject.id) {
          moveDraftToProject(draftId, chosen);
        }
        await router.navigate({
          to: "/draft/$draftId",
          params: { draftId },
          replace: options.replace ?? false,
        });
        return;
      }
    }
    const projectRef =
      chosenRef ??
      (entry === null
        ? defaultProjectRef
        : resolveBotLaunchProject({ entry, projects, defaultProjectRef }));
    if (!projectRef) {
      return openCommandPalette({
        open: "new-thread-in",
        ...(entry
          ? { botLaunch: { environmentId: entry.environmentId, botId: entry.bot.id } }
          : {}),
      });
    }
    const started = await handleNewThread(projectRef, {
      ...draftOptions,
      ...(inTabs ? { tabsOf: entry.bot.id } : {}),
    });
    if (started && !inTabs) {
      useComposerDraftStore
        .getState()
        .setDraftThreadContext(started.draftId, { botId: entry?.bot.id ?? null });
    }
  };
  return { start, ready: defaultProjectFallbackReady };
}
