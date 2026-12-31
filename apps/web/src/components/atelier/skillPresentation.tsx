import { useNavigate } from "@tanstack/react-router";
import type { Bot, EnvironmentId, SkillCategory, SkillLibraryEntry } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { FolderIcon } from "~/icons";
import { type ReactNode } from "react";

import { StillBotAvatar } from "../bots/BotAvatar";
import { ClaudeAI, OpenAI } from "../Icons";
import { BotFaces } from "../catalog/BotFaces";
import { ShelfCard, SkillTile } from "../new-design/atelier/Shelf";
import { fileVersions } from "./atelierSkills.logic";

export const SOURCES = ["claude", "plugin", "agents", "codex", "omp", "project", "bot"] as const;
export type SkillSource = (typeof SOURCES)[number];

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
}) {
  const first = props.skill?.versions[0];
  const owner = first?.botId === undefined ? undefined : props.bots.get(first.botId);
  return owner ? (
    <StillBotAvatar environmentId={props.environmentId} bot={owner} size={16} />
  ) : first?.origin === "codex" ? (
    <OpenAI aria-hidden />
  ) : first?.origin === "claude" || first?.origin === "plugin" ? (
    <ClaudeAI aria-hidden />
  ) : (
    <FolderIcon aria-hidden className="text-muted-foreground" />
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
    <ShelfCard
      icon={<SkillTile category={skill.category} />}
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
          <BotFaces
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
