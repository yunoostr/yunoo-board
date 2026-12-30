import {
  APP_CATEGORIES,
  type AppCategory,
  type Bot,
  type EnvironmentId,
  SKILL_CATEGORIES,
  type SkillCategory,
  type SkillLibraryEntry,
} from "@yunoo/contracts";
import { part, plural, T, useGT } from "gt-react";
import type { ReactNode } from "react";

import { CatalogCategories, CatalogColumns, CatalogSection } from "../../catalog/Catalog";
import { mostUsed, sortedByName } from "../atelierSkills.logic";
import { CATEGORY_ICONS } from "../skillCategories";
import { useCategoryLabels } from "../skillPresentation";
import { APP_CATEGORY_ICONS, useAppCategoryLabels } from "./appCategories";
import { AppRows, AppsNotice, OwnApps, PopularApps, useCatalogCount } from "./AtelierApps";
import { type AtelierApp, inCategory, pausedApps } from "./atelierApps.logic";
import type { AtelierServer } from "../servers/useAtelierServers";
import { AppsPausedLine } from "./AppTrouble";
import { AppsCutNotice } from "./AppsCutDialogs";
import type { AtelierAppsView } from "./useAtelierApps";

const HOME_USED = 12;

/** The views the apps bring; the skills keep theirs. */
export type AppsBodyView = "used" | "popular" | AppCategory | SkillCategory;

/** The All and Apps tabs: what the person has first, then what can be connected. */
export function AppsBody(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyMap<string, Bot>;
  readonly apps: AtelierAppsView;
  /** After the search and the filter. */
  readonly own: ReadonlyArray<AtelierApp>;
  /** The servers added by hand, after the search and the filter. */
  readonly servers: ReadonlyArray<AtelierServer>;
  readonly others: ReadonlyArray<AtelierApp>;
  /** After the search and the filter; null on the Apps tab, which has none. */
  readonly skills: ReadonlyArray<SkillLibraryEntry> | null;
  readonly skillRows: (skills: ReadonlyArray<SkillLibraryEntry>) => ReadonlyArray<ReactNode>;
  /** Said in place of the skills while they are read, or when they cannot be. */
  readonly skillsNotice: ReactNode;
  readonly search: string;
  readonly filtered: boolean;
  readonly view: AppsBodyView | undefined;
  readonly onOpen: (view: AppsBodyView) => void;
}) {
  const gt = useGT();
  const skillLabels = useCategoryLabels();
  const appLabels = useAppCategoryLabels();
  const { apps, own, others, servers, view } = props;
  const catalogCount = useCatalogCount(apps);
  const skills = props.skills ?? [];
  const context = { environmentId: props.environmentId, bots: props.bots, logos: apps.logos };
  const skillSection = (
    title: ReactNode,
    list: ReadonlyArray<SkillLibraryEntry>,
    onShowAll?: () => void,
  ) =>
    list.length === 0 ? null : (
      <CatalogSection
        title={title}
        count={list.length}
        {...(onShowAll === undefined ? {} : { onShowAll })}
      >
        <CatalogColumns>
          {props.skillRows(onShowAll === undefined ? list : list.slice(0, HOME_USED))}
        </CatalogColumns>
      </CatalogSection>
    );
  const toConnect = (list: ReadonlyArray<AtelierApp>, key: string) =>
    list.length === 0 ? null : (
      <CatalogSection title={<T>To connect</T>} count={list.length}>
        <AppRows key={key} {...context} apps={list} />
      </CatalogSection>
    );
  const nothing = (
    <p className="px-2 text-sm text-muted-foreground">
      {props.skills === null ? <T>No app matches.</T> : <T>No app or skill matches.</T>}
    </p>
  );
  // What is still being read may hold a match.
  const loading = apps.catalogLoading || !apps.ownLoaded;
  const reading = apps.catalogLoading ? (
    <p className="px-2 text-sm text-muted-foreground">
      <T>Reading the catalog…</T>
    </p>
  ) : null;

  if (props.search !== "" || (props.filtered && view === undefined)) {
    const empty = own.length + servers.length + others.length + skills.length === 0;
    return (
      <>
        <OwnApps {...context} apps={own} servers={servers} />
        {toConnect(others, props.search)}
        {skillSection(<T>Skills</T>, sortedByName(skills))}
        {props.skillsNotice}
        {empty && !loading && props.skillsNotice === null ? nothing : null}
        {reading}
        <AppsNotice view={apps} />
      </>
    );
  }
  if (view === "used") return skillSection(<T>Most used</T>, mostUsed(skills));
  if (view === "popular") {
    return (
      <>
        <CatalogSection title={<T>Popular apps</T>} count={catalogCount}>
          <AppRows key="popular" {...context} apps={others} />
        </CatalogSection>
        {reading}
        <AppsNotice view={apps} />
      </>
    );
  }
  if (view !== undefined) {
    const appCategory = APP_CATEGORIES.find((id) => id === view);
    const skillCategory = SKILL_CATEGORIES.find((id) => id === view);
    const mine = appCategory === undefined ? [] : inCategory(own, appCategory);
    const more = appCategory === undefined ? [] : inCategory(others, appCategory);
    const category = sortedByName(skills.filter((skill) => skill.category === skillCategory));
    const total = mine.length + more.length;
    const appCount = gt`${plural(
      { count: total },
      { one: part`${{ count: total }} app`, other: part`${{ count: total }} apps` },
    )}`;
    const skillCount = gt`${plural(
      { count: category.length },
      {
        one: part`${{ count: category.length }} skill`,
        other: part`${{ count: category.length }} skills`,
      },
    )}`;
    const counts = [
      // Without the whole catalog, how many apps the category has is not known.
      ...(apps.wholeCatalog ? [appCount] : []),
      ...(props.skills === null || props.skillsNotice !== null ? [] : [skillCount]),
    ];
    return (
      <>
        <div className="flex flex-wrap items-baseline gap-x-3 px-2">
          <h2 className="text-xl font-semibold tracking-tight">
            {appCategory !== undefined
              ? appLabels[appCategory]
              : skillCategory !== undefined
                ? skillLabels[skillCategory]
                : null}
          </h2>
          <span className="text-sm text-muted-foreground tabular-nums">{counts.join(", ")}</span>
        </div>
        <OwnApps {...context} apps={mine} />
        {toConnect(more, view)}
        {skillSection(<T>Skills</T>, category)}
        {props.skillsNotice}
        {total + category.length === 0 && !loading && props.skillsNotice === null ? nothing : null}
        {reading}
        <AppsNotice view={apps} />
      </>
    );
  }
  // The person's apps, and what stops them, are above all the rest: shown late, they would push it.
  if (!apps.ownLoaded) {
    return (
      <p className="px-2 text-sm text-muted-foreground">
        <T>Reading your apps…</T>
      </p>
    );
  }
  const used = mostUsed(skills);
  const every = [...own, ...others];
  const categories: ReadonlyArray<{
    readonly id: AppCategory | SkillCategory;
    readonly label: string;
    readonly icon: ReactNode;
  }> = [
    ...APP_CATEGORIES.filter(
      (id) =>
        // Before the whole catalog is there, an empty category is only not read yet.
        !apps.wholeCatalog ||
        every.some((app) => app.categories.includes(id)) ||
        skills.some((skill) => skill.category === id),
    ).map((id) => ({ id, label: appLabels[id], icon: APP_CATEGORY_ICONS[id] })),
    ...SKILL_CATEGORIES.filter(
      (id) =>
        !APP_CATEGORIES.some((app) => app === id) && skills.some((skill) => skill.category === id),
    ).map((id) => ({ id, label: skillLabels[id], icon: CATEGORY_ICONS[id] })),
  ];
  return (
    <>
      {own.length + servers.length === 0 ? null : (
        <div className="flex flex-col gap-6">
          <OwnApps
            {...context}
            apps={own}
            servers={servers}
            notice={<AppsPausedLine apps={apps.own} />}
          />
          {/* The line above already says it, and what it stops; not that every app is cut too. */}
          {pausedApps(own)[0]?.connection?.paused !== "key" ? (
            <AppsNotice view={apps} />
          ) : apps.cut === null ? null : (
            <AppsCutNotice cut={apps.cut} />
          )}
        </div>
      )}
      {own.length + servers.length === 0 ? <AppsNotice view={apps} /> : null}
      {skillSection(
        <T>Your most used skills</T>,
        used,
        used.length > HOME_USED ? () => props.onOpen("used") : undefined,
      )}
      {props.skillsNotice}
      <PopularApps {...context} view={apps} onShowAll={() => props.onOpen("popular")} />
      <CatalogCategories title={<T>Categories</T>} categories={categories} onOpen={props.onOpen} />
    </>
  );
}
