import type { Bot, BotSkill, ProjectId, ServerProviderSkill } from "@yunoo/contracts";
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

/** The skills a bot's thread offers: those of its own folder and the ones its `bot.json` enables. */
export function botComposerSkills(
  skills: ReadonlyArray<BotSkill>,
  bot: Pick<Bot, "skills">,
): ServerProviderSkill[] {
  return skills
    .filter((skill) => skill.source === "bot" || bot.skills.includes(skill.name))
    .map((skill) => ({
      name: skill.name,
      description: skill.description === "" ? undefined : skill.description,
      path: skill.path,
      enabled: true,
    }));
}

/** A bot's `/` menu lists its skills first, then the commands. */
export function splitBotSlashItems<T extends { readonly type: string }>(items: ReadonlyArray<T>) {
  return {
    skills: items.filter((item) => item.type === "skill"),
    commands: items.filter((item) => item.type !== "skill"),
  };
}
