import type { Bot, ProjectId } from "@yunoo/contracts";
import { foldSearchQuery } from "@yunoo/shared/paletteSearch";

import type { ComposerCommandItem } from "./ComposerCommandMenu";

type BotItem = Extract<ComposerCommandItem, { type: "bot" }>;

/**
 * The project's bots first, then the others (picking one adds it to the project when the message
 * is sent). Each group opens with its heading; with no bot on the project, the first of the
 * others says so.
 */
export function matchComposerBotItems(input: {
  readonly bots: ReadonlyArray<Bot>;
  readonly projectId: ProjectId;
  readonly query: string;
  readonly headings: {
    readonly project: string;
    readonly other: string;
    readonly noneOnProject: string;
  };
}): BotItem[] {
  const query = foldSearchQuery(input.query);
  const onProject = input.bots.filter((bot) => bot.projects.includes(input.projectId));
  const matches = (bot: Bot) =>
    query.length === 0 ||
    foldSearchQuery(bot.name).includes(query) ||
    foldSearchQuery(bot.role).includes(query);
  const toItems = (bots: ReadonlyArray<Bot>, heading: NonNullable<BotItem["heading"]>): BotItem[] =>
    bots.filter(matches).map((bot, index) => ({
      id: `bot:${bot.id}`,
      type: "bot",
      bot,
      label: bot.name,
      description: bot.role,
      ...(index === 0 ? { heading } : {}),
    }));
  return [
    ...toItems(onProject, { title: input.headings.project }),
    ...toItems(
      input.bots.filter((bot) => !bot.projects.includes(input.projectId)),
      {
        title: input.headings.other,
        ...(onProject.length === 0 ? { note: input.headings.noneOnProject } : {}),
      },
    ),
  ];
}
