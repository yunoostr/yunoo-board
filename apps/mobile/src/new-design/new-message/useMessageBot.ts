import { useAtomValue } from "@effect/atom-react";
import type { BotId, EnvironmentId } from "@yunoo/contracts";

import { useNewTaskFlow } from "../../features/threads/new-task-flow-provider";
import { appAtomRegistry } from "../../state/atom-registry";
import { botEnvironmentsAtom } from "../../state/bot-directory";
import type { DraftBot } from "./new-message.logic";

/** The bot the open draft goes to; null without one, once it is deleted, or before it is known. */
export function useMessageBot(): DraftBot | null {
  const { botId, selectedProject } = useNewTaskFlow();
  const environment = useAtomValue(botEnvironmentsAtom).find(
    (entry) => entry.environmentId === selectedProject?.environmentId,
  );
  const bot = environment?.bots?.find((candidate) => candidate.id === botId);
  return environment === undefined || bot === undefined
    ? null
    : { environmentId: environment.environmentId, bot, machine: environment.label };
}

/** Whether the machine sent its bots and this one is no longer among them. */
export function isBotDeleted(environmentId: EnvironmentId, botId: BotId): boolean {
  const environment = appAtomRegistry
    .get(botEnvironmentsAtom)
    .find((entry) => entry.environmentId === environmentId);
  return (
    environment !== undefined &&
    !environment.fromCache &&
    environment.bots !== null &&
    !environment.bots.some((bot) => bot.id === botId)
  );
}
