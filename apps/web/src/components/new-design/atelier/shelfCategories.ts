import {
  APP_CATEGORIES,
  type AppCategory,
  SKILL_CATEGORIES,
  type SkillCategory,
  type SkillLibraryEntry,
} from "@yunoo/contracts";

import type { AtelierApp } from "../../atelier/apps/atelierApps.logic";

export type ShelfCategory = AppCategory | SkillCategory;

/** Apps and skills share one list of categories, the most asked for first. */
const ORDER: ReadonlyArray<ShelfCategory> = [
  "messages",
  "writing",
  "docs",
  "design",
  "projects",
  "code",
  "data",
  "sales",
  "calendar",
  "security",
];
export const SHELF_CATEGORIES: ReadonlyArray<ShelfCategory> = [
  ...new Set([...ORDER, ...APP_CATEGORIES, ...SKILL_CATEGORIES]),
];

export interface CategoryShelf {
  readonly id: ShelfCategory;
  readonly apps: ReadonlyArray<AtelierApp>;
  readonly skills: ReadonlyArray<SkillLibraryEntry>;
}

/** What each category holds, in the order given; one with nothing is left out. */
export const categoryShelves = (
  apps: ReadonlyArray<AtelierApp>,
  skills: ReadonlyArray<SkillLibraryEntry>,
): ReadonlyArray<CategoryShelf> =>
  SHELF_CATEGORIES.map((id) => ({
    id,
    apps: apps.filter((app) => app.categories.includes(id)),
    skills: skills.filter((skill) => skill.category === id),
  })).filter((shelf) => shelf.apps.length + shelf.skills.length > 0);

/** The first few of a category: what is connected or given, then the rest, apps before skills. */
export function firstOf(
  shelf: CategoryShelf,
  count: number,
): Pick<CategoryShelf, "apps" | "skills"> {
  const has = [
    shelf.apps.filter((app) => app.connection !== null),
    shelf.skills.filter((skill) => skill.botIds.length > 0),
  ] as const;
  const rest = [
    shelf.apps.filter((app) => app.connection === null),
    shelf.skills.filter((skill) => skill.botIds.length === 0),
  ] as const;
  let left = count;
  const take = <Item>(list: ReadonlyArray<Item>) => {
    const taken = list.slice(0, left);
    left -= taken.length;
    return taken;
  };
  const ownApps = take(has[0]);
  const givenSkills = take(has[1]);
  const otherApps = take(rest[0]);
  const otherSkills = take(rest[1]);
  return { apps: [...ownApps, ...otherApps], skills: [...givenSkills, ...otherSkills] };
}
