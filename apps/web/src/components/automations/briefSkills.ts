import type { ProviderInstanceId, ServerProvider, SkillLibraryEntry } from "@yunoo/contracts";
import {
  isProviderSkillUserInvocable,
  resolveProviderSkillsForCwd,
} from "@yunoo/client-runtime/providerSkills";
import { workspaceRelativeFilePath } from "@yunoo/shared/path";

import type { OfferedSkill } from "./BriefMenu";
import type { SkillState } from "./briefMarks";

/** The skills a brief can name, and what is known of any name in it. */
export interface BriefSkills {
  /** Whose they are, over them in the menu. */
  readonly title: string;
  readonly offered: ReadonlyArray<OfferedSkill>;
  readonly stateOf: (name: string) => SkillState;
  /** What is said of one that exists and is not theirs. */
  readonly otherSaid: string;
  /** What it does, in the words of its author. */
  readonly saidOf: (name: string) => string;
  /** Whether the Atelier has a page for it. */
  readonly isInAtelier: (name: string) => boolean;
}

const sameName = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** The skills of a bot, once the library is read; before that, nothing is held against a name. */
export const skillsOfBot = (
  library: ReadonlyArray<SkillLibraryEntry> | null,
  /** Those it has, by name; null for a bot that is not known from here. */
  own: ReadonlyArray<string> | null,
  /** The folder its thread works in, whose skills it finds there. */
  projectFolder: string | null,
): Pick<BriefSkills, "offered" | "stateOf" | "saidOf" | "isInAtelier"> => {
  const entryOf = (name: string) => library?.find((skill) => sameName(skill.name, name));
  const isOfProject = (skill: SkillLibraryEntry) =>
    skill.versions.some(({ path }) => workspaceRelativeFilePath(path, projectFolder) !== null);
  const names =
    own === null
      ? []
      : [...new Set([...own, ...(library ?? []).filter(isOfProject).map((skill) => skill.name)])];
  const saidOf = (name: string) => entryOf(name)?.description ?? "";
  return {
    offered: names.map((name) => ({ name, said: saidOf(name) })),
    stateOf: (name) =>
      names.some((each) => sameName(each, name))
        ? "known"
        : library === null || own === null
          ? "unknown"
          : entryOf(name) === undefined
            ? "missing"
            : "other",
    saidOf,
    isInAtelier: (name) => entryOf(name) !== undefined,
  };
};

/** The skills an agent finds in a project, as its provider lists them there. */
export const skillsOfProvider = (
  providers: ReadonlyArray<ServerProvider>,
  instance: ProviderInstanceId | undefined,
  projectFolder: string | null,
  /** The project is still being looked through. */
  isScanning: boolean,
): Pick<BriefSkills, "offered" | "stateOf" | "saidOf" | "isInAtelier"> => {
  const provider = providers.find((each) => each.instanceId === instance);
  const skills = provider === undefined ? [] : resolveProviderSkillsForCwd(provider, projectFolder);
  // Read there or not at all: a skill of the project is not in the list of the provider alone.
  const isRead =
    !isScanning && provider?.workspaceSnapshots?.some(({ cwd }) => cwd === projectFolder) === true;
  const find = (name: string) => skills.find((skill) => sameName(skill.name, name));
  return {
    offered: skills
      .filter((skill) => skill.enabled && isProviderSkillUserInvocable(skill))
      .map((skill) => ({ name: skill.name, said: skill.description ?? "" })),
    stateOf: (name) => (find(name) !== undefined ? "known" : isRead ? "missing" : "unknown"),
    saidOf: (name) => find(name)?.description ?? "",
    isInAtelier: () => false,
  };
};
