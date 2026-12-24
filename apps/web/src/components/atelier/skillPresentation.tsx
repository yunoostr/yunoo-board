import { useNavigate } from "@tanstack/react-router";
import type {
  Bot,
  EnvironmentId,
  SkillCategory,
  SkillLibraryEntry,
  SkillVersion,
} from "@yunoo/contracts";
import { useGT } from "gt-react";
import {
  CodeIcon,
  DatabaseIcon,
  FolderIcon,
  ImageIcon,
  ListTodoIcon,
  PenLineIcon,
  SearchIcon,
  ShapesIcon,
  ShieldIcon,
  SmartphoneIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { StillBotAvatar } from "../bots/BotAvatar";
import { BotStack } from "../catalog/BotStack";
import { CatalogRow } from "../catalog/Catalog";
import { ClaudeAI, OpenAI } from "../Icons";
import { cn } from "~/lib/utils";

/** One version per file: a folder linked to another one is the same version, found twice. */
export const fileVersions = (versions: ReadonlyArray<SkillVersion>) =>
  versions.filter(
    (version, index) =>
      versions.findIndex(
        (other) => (other.realPath ?? other.path) === (version.realPath ?? version.path),
      ) === index,
  );

export const SOURCES = ["claude", "plugin", "agents", "codex", "omp", "project", "bot"] as const;
export type SkillSource = (typeof SOURCES)[number];

export const CATEGORY_ICONS: Record<SkillCategory, ReactNode> = {
  code: <CodeIcon />,
  projects: <ListTodoIcon />,
  writing: <PenLineIcon />,
  design: <ImageIcon />,
  data: <DatabaseIcon />,
  security: <ShieldIcon />,
  research: <SearchIcon />,
  mobile: <SmartphoneIcon />,
  other: <ShapesIcon />,
};

export function useCategoryLabels(): Record<SkillCategory, string> {
  const gt = useGT();
  return {
    code: gt`Code and servers`,
    projects: gt`Tickets and projects`,
    writing: gt({ context: "category of skills" })`Writing`,
    design: gt`Design and video`,
    data: gt({ context: "category of skills" })`Data`,
    security: gt({ context: "category of skills" })`Security`,
    research: gt({ context: "category of skills" })`Research`,
    mobile: gt({ context: "category of skills" })`Mobile`,
    other: gt({ context: "category of skills" })`Other`,
  };
}

export function useSourceLabels(): Record<SkillSource, string> {
  const gt = useGT();
  return {
    claude: "Claude Code",
    plugin: gt`Plugins`,
    agents: gt({ context: "skills in the shared .agents folder" })`Shared`,
    codex: "Codex",
    omp: "Oh My Pi",
    project: gt({ context: "skills found in project folders" })`Projects`,
    bot: gt`Written for a bot`,
  };
}

/** The agent a skill was written for, or the bot that owns it. */
export function SkillMark(props: {
  readonly skill: SkillLibraryEntry | undefined;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyMap<string, Bot>;
  /** Edge in px of the bot's face; a logo takes the size its place gives. */
  readonly size: number;
}) {
  const first = props.skill?.versions[0];
  const owner = first?.botId === undefined ? undefined : props.bots.get(first.botId);
  return owner ? (
    <StillBotAvatar environmentId={props.environmentId} bot={owner} size={props.size} />
  ) : first?.origin === "codex" ? (
    <OpenAI aria-hidden />
  ) : first?.origin === "claude" || first?.origin === "plugin" ? (
    <ClaudeAI aria-hidden />
  ) : (
    <FolderIcon aria-hidden className="text-muted-foreground" />
  );
}

/** That mark in its box, as a list of skills shows it. */
export function SkillIcon(props: {
  readonly skill: SkillLibraryEntry;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyMap<string, Bot>;
  readonly large?: boolean;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center border bg-card",
        props.large
          ? "size-[72px] rounded-2xl [&>svg]:size-9"
          : "size-[34px] rounded-xl [&>svg]:size-[17px]",
      )}
    >
      <SkillMark
        skill={props.skill}
        environmentId={props.environmentId}
        bots={props.bots}
        size={props.large ? 52 : 24}
      />
    </span>
  );
}

/** A skill in a list: its versions or its bot as a note, the bots that have it on the right. */
export function SkillRow(props: {
  readonly skill: SkillLibraryEntry;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyMap<string, Bot>;
  /** In place of the bots on the right edge. */
  readonly trailing?: ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { skill } = props;
  const files = fileVersions(skill.versions);
  const count = files.length;
  const ownerId = files.length === 1 ? files[0]?.botId : undefined;
  const ownerName = ownerId === undefined ? undefined : props.bots.get(ownerId)?.name;
  const broken = skill.versions.find((version) => version.broken !== undefined)?.broken;
  const note =
    count === 0
      ? gt`Not on this computer`
      : // A broken version among several shows on the skill's page.
        count > 1
        ? gt`${{ count }} versions`
        : broken === "unreadable"
          ? gt`SKILL.md unreadable`
          : broken === "too-large"
            ? gt`SKILL.md header too long`
            : broken !== undefined
              ? gt`SKILL.md header unreadable`
              : ownerName === undefined
                ? undefined
                : gt`for ${{ name: ownerName }}`;
  return (
    <CatalogRow
      icon={<SkillIcon skill={skill} environmentId={props.environmentId} bots={props.bots} />}
      name={skill.name}
      note={note}
      description={skill.description}
      onOpen={() =>
        void navigate({
          to: "/atelier/skills/$name",
          params: { name: skill.name },
          search: props.environmentId === null ? {} : { env: props.environmentId },
        })
      }
      trailing={
        props.trailing ?? (
          <BotStack
            environmentId={props.environmentId}
            bots={skill.botIds.flatMap((id) => {
              const bot = props.bots.get(id);
              return bot === undefined ? [] : [bot];
            })}
          />
        )
      }
    />
  );
}

/** A size in the app's language: « 12 ko » in French, « 12 kB » in English. */
export const formatBytes = (bytes: number, locale: string) =>
  bytes >= 1024 * 1024
    ? new Intl.NumberFormat(locale, {
        style: "unit",
        unit: "megabyte",
        unitDisplay: "short",
        maximumFractionDigits: 1,
      }).format(bytes / (1024 * 1024))
    : new Intl.NumberFormat(locale, {
        style: "unit",
        unit: "kilobyte",
        unitDisplay: "short",
        maximumFractionDigits: 0,
      }).format(Math.max(1, Math.round(bytes / 1024)));
