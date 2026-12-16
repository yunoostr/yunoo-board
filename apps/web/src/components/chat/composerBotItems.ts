import type {
  Bot,
  BotSkill,
  EnvironmentId,
  ProjectId,
  ServerProviderSkill,
} from "@yunoo/contracts";
import type { ComposerProjectCandidate } from "@yunoo/client-runtime/composerThreadItems";
import { foldSearchQuery } from "@yunoo/shared/paletteSearch";
import { fileBasename } from "@yunoo/shared/path";

import type { ComposerPathSearchTarget } from "@yunoo/client-runtime/state/threads";

import { formatComposerProjectMention } from "../../composer-bot-mentions";
import type { ComposerCommandItem } from "./ComposerCommandMenu";

type BotItem = Extract<ComposerCommandItem, { type: "bot" }>;

function matchesBot(bot: Bot, query: string) {
  return (
    query.length === 0 ||
    foldSearchQuery(bot.name).includes(query) ||
    foldSearchQuery(bot.role).includes(query)
  );
}

type Heading = NonNullable<BotItem["heading"]>;

function toBotItems(
  environmentId: EnvironmentId,
  bots: ReadonlyArray<Bot>,
  query: string,
  heading: Heading,
): BotItem[] {
  return bots
    .filter((bot) => matchesBot(bot, query))
    .map((bot, index) => ({
      id: `bot:${bot.id}`,
      type: "bot",
      environmentId,
      bot,
      label: bot.name,
      description: bot.role,
      ...(index === 0 ? { heading } : {}),
    }));
}

/**
 * The project's bots first, then the others (picking one adds it to the project when the message
 * is sent). Each group opens with its heading; with no bot on the project, the first of the
 * others says so.
 */
export function matchComposerBotItems(input: {
  readonly environmentId: EnvironmentId;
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
  return [
    ...toBotItems(input.environmentId, onProject, query, { title: input.headings.project }),
    ...toBotItems(
      input.environmentId,
      input.bots.filter((bot) => !bot.projects.includes(input.projectId)),
      query,
      {
        title: input.headings.other,
        ...(onProject.length === 0 ? { note: input.headings.noneOnProject } : {}),
      },
    ),
  ];
}

/**
 * In a bot's thread, `@` lists the bot's own projects (each picks the folder to work in), then
 * the other bots it can write to.
 */
export function matchComposerBotThreadItems(input: {
  readonly bot: Bot;
  readonly bots: ReadonlyArray<Bot>;
  readonly projects: ReadonlyArray<ComposerProjectCandidate>;
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly searchTarget: ComposerPathSearchTarget;
  readonly headings: { readonly projects: string; readonly bots: string };
}): ComposerCommandItem[] {
  const query = foldSearchQuery(input.query);
  const projects = input.projects
    .filter(
      (project) =>
        project.environmentId === input.environmentId &&
        input.bot.projects.includes(project.id) &&
        !project.archivedAt &&
        !project.isScratch &&
        (query.length === 0 ||
          foldSearchQuery(project.title).includes(query) ||
          foldSearchQuery(fileBasename(project.workspaceRoot)).includes(query)),
    )
    .map((project, index): ComposerCommandItem => ({
      id: `project:${project.environmentId}:${project.id}`,
      type: "path",
      path: project.workspaceRoot,
      pathKind: "directory",
      insert: formatComposerProjectMention(project.id),
      searchTarget: input.searchTarget,
      label: project.title,
      description: project.workspaceRoot,
      ...(index === 0 ? { heading: { title: input.headings.projects } } : {}),
    }));
  return [
    ...projects,
    ...toBotItems(
      input.environmentId,
      input.bots.filter((bot) => bot.id !== input.bot.id),
      query,
      { title: input.headings.bots },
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
