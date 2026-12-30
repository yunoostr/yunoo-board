import type { EnvironmentId, ThreadId } from "@yunoo/contracts";

import { collectComposerBotMentions } from "~/composer-bot-mentions";
import { type ComposerThreadTarget, DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useDraftBot } from "~/components/chat/ComposerBotPicker";
import { useBotsOf } from "~/state/bots";
import { useServerConfigs, useThreadShell } from "~/state/entities";

/**
 * Whether what is selected goes into the message: the server must pass it on, and only a bot can
 * open a design. A new thread has its bot from its menu or from the message itself.
 */
export function useCanPointAtElements({
  environmentId,
  threadId,
  threadStarted,
  draftTarget,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadStarted: boolean;
  readonly draftTarget: ComposerThreadTarget;
}): boolean {
  const config = useServerConfigs().get(environmentId);
  const threadBotId = useThreadShell({ environmentId, threadId })?.source.botId;
  const draftBot = useDraftBot(
    environmentId,
    typeof draftTarget === "string" ? DraftId.make(draftTarget) : null,
  );
  const { bots } = useBotsOf(environmentId);
  const isBot = (id: string | undefined) => bots.some((bot) => bot.id === id);
  const namesBot = useComposerDraftStore((store) =>
    collectComposerBotMentions(store.getComposerDraft(draftTarget)?.prompt ?? "").some(
      ({ kind, mentionId }) => kind === "bot" && isBot(mentionId),
    ),
  );
  if (config?.environment.capabilities.designInMessages !== true) return false;
  return threadStarted ? isBot(threadBotId) : draftBot !== null || namesBot;
}
