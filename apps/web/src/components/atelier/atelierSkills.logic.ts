import type { BotId, SkillLibraryEntry } from "@yunoo/contracts";

export interface SkillFilter {
  /** Both or neither show every skill. */
  readonly given: boolean;
  readonly unused: boolean;
  /** Origins of `SkillVersion`; empty shows every source. */
  readonly sources: ReadonlyArray<string>;
  readonly botId: BotId | null;
}

export const NO_FILTER: SkillFilter = { given: false, unused: false, sources: [], botId: null };

export const isFiltered = (filter: SkillFilter) =>
  filter.given || filter.unused || filter.sources.length > 0 || filter.botId !== null;

/** The skills that pass the filter and whose name or description holds the search. */
export function filterSkills(
  library: ReadonlyArray<SkillLibraryEntry>,
  filter: SkillFilter,
  search: string,
): ReadonlyArray<SkillLibraryEntry> {
  const words = search.trim().toLowerCase();
  return library.filter(
    (skill) =>
      (filter.given === filter.unused || filter.given === skill.botIds.length > 0) &&
      (filter.sources.length === 0 ||
        skill.versions.some((version) => filter.sources.includes(version.origin))) &&
      (filter.botId === null || skill.botIds.includes(filter.botId)) &&
      (words === "" ||
        skill.name.toLowerCase().includes(words) ||
        skill.description.toLowerCase().includes(words)),
  );
}

const byName = (left: SkillLibraryEntry, right: SkillLibraryEntry) =>
  left.name.localeCompare(right.name);

/** Given to the most bots first. */
export const mostUsed = (skills: ReadonlyArray<SkillLibraryEntry>) =>
  skills
    .filter((skill) => skill.botIds.length > 0)
    .toSorted((left, right) => right.botIds.length - left.botIds.length || byName(left, right));

export const givenToNone = (skills: ReadonlyArray<SkillLibraryEntry>) =>
  skills.filter((skill) => skill.botIds.length === 0).toSorted(byName);

export const sortedByName = (skills: ReadonlyArray<SkillLibraryEntry>) => skills.toSorted(byName);
