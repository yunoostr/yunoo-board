import {
  APP_CATEGORIES,
  type AppCategory,
  SKILL_CATEGORIES,
  type SkillCategory,
} from "@yunoo/contracts";

import { NO_FILTER, type SkillFilter } from "./atelierSkills.logic";

export type AtelierView = "used" | "unused" | "popular" | SkillCategory | AppCategory;

/** What the Atelier shows, once it has apps; both when the address names none. */
export type AtelierTab = "all" | "apps" | "skills";

export const isSkillCategory = (value: AtelierView): value is SkillCategory =>
  SKILL_CATEGORIES.some((id) => id === value);
export const isAppCategory = (value: AtelierView): value is AppCategory =>
  APP_CATEGORIES.some((id) => id === value);

/** The view the address asks for, when the open tab has it. */
export const viewIn = (tab: AtelierTab, view: AtelierSearch["view"]): AtelierView | undefined =>
  view !== undefined &&
  view !== "mine" &&
  ((tab !== "apps" && (view === "used" || view === "unused" || isSkillCategory(view))) ||
    (tab !== "skills" && (view === "popular" || isAppCategory(view))))
    ? view
    : undefined;

export interface AtelierSearch {
  readonly q?: string | undefined;
  /** `mine`: what is connected or given to a bot, a place of the new design only. */
  readonly view?: AtelierView | "mine" | undefined;
  /** Shows what one bot has, with a switch per skill. */
  readonly bot?: string | undefined;
  /** The computer whose skills show; this one when absent. */
  readonly env?: string | undefined;
  readonly show?: "given" | "unused" | undefined;
  /** Origins, comma-separated. */
  readonly source?: string | undefined;
  /** Only where the Atelier has apps. */
  readonly tab?: "apps" | "skills" | undefined;
  /** Only the apps whose connection no longer works. */
  readonly reconnect?: true | undefined;
}

/** What the address keeps from one view to the next: the computer, the tab and the filter. */
export const kept = (search: AtelierSearch): AtelierSearch => ({
  ...(search.env === undefined ? {} : { env: search.env }),
  ...(search.show === undefined ? {} : { show: search.show }),
  ...(search.source === undefined ? {} : { source: search.source }),
  ...(search.tab === undefined ? {} : { tab: search.tab }),
  ...(search.reconnect === undefined ? {} : { reconnect: search.reconnect }),
});

export const filterOf = (search: AtelierSearch): SkillFilter => ({
  ...NO_FILTER,
  given: search.show === "given",
  unused: search.show === "unused",
  sources: search.source?.split(",").filter((source) => source !== "") ?? [],
});

export const filterSearch = (filter: SkillFilter): AtelierSearch => ({
  ...(filter.given === filter.unused ? {} : { show: filter.given ? "given" : "unused" }),
  ...(filter.sources.length === 0 ? {} : { source: filter.sources.join(",") }),
});

export const isAtelierView = (value: unknown): value is AtelierView | "mine" =>
  value === "mine" ||
  value === "used" ||
  value === "unused" ||
  value === "popular" ||
  SKILL_CATEGORIES.some((id) => id === value) ||
  APP_CATEGORIES.some((id) => id === value);
