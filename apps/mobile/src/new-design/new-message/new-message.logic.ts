import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { BotId, EnvironmentId } from "@yunoo/contracts";

import { botLaunchProject, botLaunchProjects } from "../../features/bots/bot-page.logic";
import { resolveEnvironmentProjectMatch } from "../../features/threads/new-task-project-selection";
import type { DirectoryBot } from "../../state/bot-directory.logic";

/** A face of the "New message" page. */
export interface MessageBot {
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot;
  readonly machine: string;
  /** The bots shown are on several machines, so each one names its own. */
  readonly namesMachine: boolean;
  /** Only a bot whose machine answers can be chosen. */
  readonly state: "ready" | "connecting" | "away";
}

/** The bot a draft goes to. */
export type DraftBot = Pick<MessageBot, "environmentId" | "bot" | "machine">;

/**
 * The faces to choose from, in the order of the discussions. A kept draft can go to a bot of
 * another space: that one comes first, so the page always shows who the message is for.
 */
export function messageBots(
  shown: ReadonlyArray<DirectoryBot>,
  namesMachine: boolean,
  chosen: DraftBot | null,
): ReadonlyArray<MessageBot> {
  const faces = shown.map((entry): MessageBot => ({
    environmentId: entry.environmentId,
    bot: entry.bot,
    machine: entry.environmentLabel,
    namesMachine,
    state: !entry.offline ? "ready" : entry.away ? "away" : "connecting",
  }));
  if (chosen === null || faces.some((face) => isMessageBot(face, chosen))) return faces;
  return [{ ...chosen, namesMachine, state: "ready" }, ...faces];
}

export const isMessageBot = (
  face: Pick<MessageBot, "environmentId" | "bot">,
  other: { readonly environmentId: EnvironmentId; readonly bot: { readonly id: BotId } },
): boolean => face.environmentId === other.environmentId && face.bot.id === other.bot.id;

/**
 * Where a message to this bot starts: the draft's project when the bot may work in it, else the
 * same repository on the bot's machine, else the bot's first project. Null when it has none.
 */
export function messageBotProject(
  face: Pick<MessageBot, "environmentId" | "bot">,
  projects: ReadonlyArray<EnvironmentProject>,
  current: EnvironmentProject | null,
): EnvironmentProject | null {
  const choices = botLaunchProjects({
    environmentId: face.environmentId,
    botProjects: face.bot.projects,
    projects,
  });
  return botLaunchProject(
    choices,
    current?.environmentId === face.environmentId && choices.some(({ id }) => id === current.id)
      ? current.id
      : resolveEnvironmentProjectMatch(choices, current)?.id,
  );
}
