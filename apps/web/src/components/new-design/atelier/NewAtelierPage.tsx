import type { Bot, EnvironmentId, SkillLibraryEntry } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { LockIcon, PlusIcon, SearchIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { DraftsInProgress, useBotSkills } from "../../atelier/AtelierPage";
import { AppEntryPoints } from "../../atelier/apps/appEntryPoints";
import { AppRows, AppsNotice, useCatalogCount } from "../../atelier/apps/AtelierApps";
import { pausedApps, searchApps, usedBy } from "../../atelier/apps/atelierApps.logic";
import { AppsPausedLine } from "../../atelier/apps/AppTrouble";
import type { AtelierSearch } from "../../atelier/atelierSearch";
import { givenToNone, mostUsed, sortedByName } from "../../atelier/atelierSkills.logic";
import { serverUsedBy } from "../../atelier/servers/atelierServers.logic";
import { SkillRow } from "../../atelier/skillPresentation";
import { type AtelierPageState, useAtelierPage } from "../../atelier/useAtelierPage";
import { CatalogAddMenu } from "../../catalog/CatalogAddMenu";
import { useSlashFocus } from "../../catalog/useSlashFocus";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";
import { EmptyState } from "../EmptyState";
import { AtelierFrame, AtelierNote, atelierShelves, useShelfCategoryLabels } from "./AtelierFrame";
import { Shelf, ShelfGrid } from "./Shelf";
import { firstOf, SHELF_CATEGORIES } from "./shelfCategories";

/** Two rows of three on the first page, one for a category. */
const FIRST = 6;
const FIRST_OF_CATEGORY = 3;
const RESULTS = 9;

type OpenPage = AtelierPageState & { readonly environmentId: EnvironmentId };

function cardsOf(page: OpenPage) {
  const { apps, botsById, environmentId } = page;
  const context = { environmentId, bots: botsById, logos: apps.logos };
  return {
    context,
    skillCards: (skills: ReadonlyArray<SkillLibraryEntry>) =>
      skills.map((skill) => (
        <SkillRow key={skill.name} skill={skill} environmentId={environmentId} bots={botsById} />
      )),
  };
}

function SearchField({ page }: { readonly page: AtelierPageState }) {
  const gt = useGT();
  const input = useSlashFocus();
  const { appsShown, here, query, setSearch, tab } = page;
  const label =
    !appsShown || tab === "skills"
      ? gt`Search a skill`
      : tab === "apps"
        ? gt`Search an app`
        : gt`Search an app or a skill`;
  return (
    <label className="flex h-10 shrink-0 cursor-text items-center gap-2.5 rounded-nd-panel border border-nd-line-input bg-nd-raised px-3.25 text-nd-text-faint focus-within:border-nd-line-selected focus-within:ring-2 focus-within:ring-ring focus-within:ring-inset">
      <SearchIcon aria-hidden className="size-4 shrink-0" />
      <input
        ref={input}
        type="text"
        aria-label={label}
        aria-keyshortcuts="/"
        placeholder={label}
        value={query}
        onChange={(event) => setSearch({ ...here, q: event.currentTarget.value })}
        onKeyDown={(event) => {
          if (event.key === "Escape" && query !== "" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            setSearch({ ...here, q: undefined });
          }
        }}
        className="min-w-0 flex-1 bg-transparent text-sm text-nd-text outline-none placeholder:text-nd-text-faint"
      />
    </label>
  );
}

function ReadingCatalog() {
  return (
    <AtelierNote>
      <T>Reading the catalog…</T>
    </AtelierNote>
  );
}

/** What a search or a filter keeps, apps then skills. With nothing, the ways to add it. */
function Results({ page }: { readonly page: OpenPage }) {
  const gt = useGT();
  const { apps, appsFiltered, openTab, ownApps, query, reconnect, servers, tab } = page;
  const { context, skillCards } = cardsOf(page);
  // Nothing to give or to reconnect in an app that is not connected.
  const others = tab === "skills" || appsFiltered ? [] : searchApps(apps.others, query);
  const own = tab === "skills" ? [] : ownApps;
  const byHand = tab === "skills" ? [] : servers;
  const skills = tab === "apps" || reconnect ? [] : sortedByName(page.skills);
  const has = own.length + byHand.length;
  const count = has + others.length;
  // Beside the skills, the whole catalog would push them out of sight.
  const shown = skills.length === 0 ? others : others.slice(0, Math.max(RESULTS - has, 3));
  const catalogLoading = tab !== "skills" && apps.catalogLoading;
  return (
    <>
      {count === 0 ? null : (
        <Shelf
          title={<T>Apps</T>}
          count={count}
          {...(shown.length < others.length ? { onShowAll: () => openTab("apps") } : {})}
        >
          <AppRows key={query} {...context} apps={own} servers={byHand} others={shown} />
        </Shelf>
      )}
      {skills.length === 0 ? null : (
        <Shelf title={<T>Skills</T>} count={skills.length}>
          <ShelfGrid>{skillCards(skills)}</ShelfGrid>
        </Shelf>
      )}
      {catalogLoading ? <ReadingCatalog /> : null}
      {count + skills.length > 0 || catalogLoading ? null : (
        <EmptyState
          title={gt`Nothing matches`}
          description={
            query.trim() === "" ? (
              <T>Change the filters, or add what you need.</T>
            ) : (
              <T>Try another word, or add what you need.</T>
            )
          }
          action={
            <CatalogAddMenu
              label={gt`Add`}
              groups={page.addGroups}
              trigger={
                <Button size="sm" variant="outline">
                  <PlusIcon aria-hidden />
                  {gt`Add`}
                </Button>
              }
            />
          }
        />
      )}
    </>
  );
}

/** What one bot has, with a switch per skill, then what it could take. */
function BotSheet({ page, bot }: { readonly page: OpenPage; readonly bot: Bot }) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  const { environmentId, ownApps, reconnect, servers, tab } = page;
  const { context } = cardsOf(page);
  const { error, has, on, others, own, toggle } = useBotSkills(environmentId, bot, page.skills);
  const withApps = tab !== "skills";
  const withSkills = tab !== "apps" && !reconnect;
  const hasApps = withApps ? ownApps.filter((app) => usedBy(app, bot.id)) : [];
  const hasServers = withApps ? servers.filter((server) => serverUsedBy(server, bot)) : [];
  // The bot's sheet opens the Apps tab here to give it one: from an app's page, or once connected.
  const appsToGive = tab === "apps" ? ownApps.filter((app) => !usedBy(app, bot.id)) : [];
  const serversToGive =
    tab === "apps" ? servers.filter((server) => !serverUsedBy(server, bot)) : [];
  const card = (skill: SkillLibraryEntry) => {
    const written = own(skill);
    return (
      <SkillRow
        key={skill.name}
        skill={skill}
        environmentId={environmentId}
        bots={page.botsById}
        trailing={
          <span className="flex items-center gap-2">
            {written ? (
              <LockIcon
                aria-label={gt`Written for ${{ name: bot.name }}`}
                className="size-4 text-nd-text-muted"
              />
            ) : null}
            <Switch
              aria-label={skill.name}
              checked={on(skill)}
              disabled={written}
              onCheckedChange={(next) => void toggle(skill.name, next)}
            />
          </span>
        }
      />
    );
  };
  const shownOthers = showAll ? others : others.slice(0, RESULTS);
  const shelves: Array<ReactNode> = [];
  if (hasApps.length + hasServers.length > 0) {
    shelves.push(
      <Shelf key="apps" title={<T>Their apps</T>} count={hasApps.length + hasServers.length}>
        <AppRows {...context} apps={hasApps} servers={hasServers} />
      </Shelf>,
    );
  }
  if (withSkills && has.length > 0) {
    shelves.push(
      <Shelf key="skills" title={<T>Their skills</T>} count={has.length}>
        <ShelfGrid>{has.map(card)}</ShelfGrid>
      </Shelf>,
    );
  }
  return (
    <>
      {error === null ? null : (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      )}
      {shelves.length > 0 ? (
        shelves
      ) : (
        <AtelierNote>
          {page.query.trim() === ""
            ? gt`${{ name: bot.name }} has nothing here yet.`
            : gt`Nothing ${{ name: bot.name }} has matches.`}
        </AtelierNote>
      )}
      {appsToGive.length + serversToGive.length === 0 ? null : (
        <Shelf title={<T>The other apps</T>} count={appsToGive.length + serversToGive.length}>
          <AppRows {...context} apps={appsToGive} servers={serversToGive} />
        </Shelf>
      )}
      {tab === "apps" && page.query.trim() === "" && !page.appsFiltered ? (
        <PopularShelf page={page} />
      ) : null}
      {!withSkills || others.length === 0 ? null : (
        <Shelf
          title={<T>The other skills</T>}
          count={others.length}
          {...(shownOthers.length < others.length ? { onShowAll: () => setShowAll(true) } : {})}
        >
          <ShelfGrid>{shownOthers.map(card)}</ShelfGrid>
        </Shelf>
      )}
    </>
  );
}

function PopularShelf({ page }: { readonly page: OpenPage }) {
  const { context } = cardsOf(page);
  const { others } = page.apps;
  if (page.tab === "skills" || others.length === 0) return null;
  return (
    <Shelf
      title={<T>Popular apps</T>}
      {...(others.length > FIRST ? { onShowAll: () => page.open("popular") } : {})}
    >
      <AppRows {...context} apps={others.slice(0, FIRST)} />
    </Shelf>
  );
}

/** The first page: popular apps, the most used skills, then a shelf per category. */
function Discover({ page }: { readonly page: OpenPage }) {
  const label = useShelfCategoryLabels();
  const { context, skillCards } = cardsOf(page);
  const { categories, whole } = atelierShelves(page);
  const used = page.tab === "apps" ? [] : mostUsed(page.skills);
  const nothing = page.tab === "skills" && page.all.length === 0;
  return (
    <>
      <PopularShelf page={page} />
      {used.length === 0 ? null : (
        <Shelf
          title={<T>Most used skills</T>}
          {...(used.length > FIRST ? { onShowAll: () => page.open("used") } : {})}
        >
          <ShelfGrid>{skillCards(used.slice(0, FIRST))}</ShelfGrid>
        </Shelf>
      )}
      {whole ? (
        // A category of one is found in the list; a shelf for it alone would be mostly empty.
        categories
          .filter((shelf) => shelf.apps.length + shelf.skills.length > 1)
          .map((shelf) => {
            const first = firstOf(shelf, FIRST_OF_CATEGORY);
            const more = shelf.apps.length + shelf.skills.length > FIRST_OF_CATEGORY;
            return (
              <Shelf
                key={shelf.id}
                title={label(shelf.id)}
                {...(more ? { onShowAll: () => page.open(shelf.id) } : {})}
              >
                <AppRows {...context} apps={first.apps} after={skillCards(first.skills)} />
              </Shelf>
            );
          })
      ) : (
        <ReadingCatalog />
      )}
      {nothing ? (
        <AtelierNote>
          <T>No skill on this machine yet.</T>
        </AtelierNote>
      ) : null}
    </>
  );
}

/** One place of the list: what is connected or given, a category, or the whole of a shelf. */
function Place({ page }: { readonly page: OpenPage }) {
  const gt = useGT();
  const { context, skillCards } = cardsOf(page);
  const { apps, byHand, mine, tab, view } = page;
  const count = useCatalogCount(apps);
  const { categories, whole } = atelierShelves(page);
  const skills = tab === "apps" ? [] : page.skills;
  if (view === "popular") {
    return (
      <>
        <Shelf title={<T>Popular apps</T>} count={count}>
          <AppRows key="popular" {...context} apps={apps.others} />
        </Shelf>
        {whole ? null : <ReadingCatalog />}
      </>
    );
  }
  const shelf = categories.find((each) => each.id === view);
  const shownApps = mine ? (tab === "skills" ? [] : apps.own) : (shelf?.apps ?? []);
  const servers = mine && tab !== "skills" ? byHand.servers : [];
  const shownSkills = mine
    ? sortedByName(skills.filter((skill) => skill.botIds.length > 0))
    : view === "used"
      ? mostUsed(skills)
      : view === "unused"
        ? givenToNone(skills)
        : sortedByName(shelf?.skills ?? []);
  const appCount = shownApps.length + servers.length;
  return (
    <>
      {mine && pausedApps(apps.own).length > 0 ? <AppsPausedLine apps={apps.own} /> : null}
      {appCount === 0 ? null : (
        <Shelf title={<T>Apps</T>} count={appCount}>
          <AppRows key={view ?? "mine"} {...context} apps={shownApps} servers={servers} />
        </Shelf>
      )}
      {shownSkills.length === 0 ? null : (
        <Shelf
          title={
            view === "used" ? (
              <T>Most used skills</T>
            ) : view === "unused" ? (
              gt`Given to no bot`
            ) : (
              <T>Skills</T>
            )
          }
          count={shownSkills.length}
        >
          <ShelfGrid>{skillCards(shownSkills)}</ShelfGrid>
        </Shelf>
      )}
      {mine || whole || tab === "skills" ? null : <ReadingCatalog />}
      {appCount + shownSkills.length > 0 || !(mine || whole) ? null : (
        <AtelierNote>
          {mine ? (
            <T>Nothing is connected, and no bot has a skill yet.</T>
          ) : (
            <T>Nothing in this category.</T>
          )}
        </AtelierNote>
      )}
    </>
  );
}

function Body({ page }: { readonly page: OpenPage }) {
  const { apps, appsFiltered, filter, forBot, library, mine, query, setAdding, tab, view } = page;
  const { loaded } = atelierShelves(page);
  // Read before the rest shows: skills in progress go above it.
  const draftsRead = tab === "apps" || page.drafts.data !== null || !page.drafts.isPending;
  if (!loaded || !draftsRead) {
    return (
      <AtelierNote>
        {tab === "skills" ? <T>Reading the skills…</T> : <T>Reading your apps…</T>}
      </AtelierNote>
    );
  }
  const filtered = appsFiltered || filter.sources.length > 0;
  return (
    <>
      {tab === "apps" ? null : (
        <DraftsInProgress
          environmentId={page.environmentId}
          // A version a bot proposed for a skill is seen on that skill's page.
          drafts={(page.drafts.data ?? []).filter((draft) => draft.merge === undefined)}
          bots={page.botsById}
          onResume={(botDraft) => setAdding({ botDraft })}
        />
      )}
      {tab === "skills" ? null : <AppsNotice view={apps} />}
      {tab === "apps" || library.data !== null ? null : (
        <p className="text-destructive-foreground">{library.error}</p>
      )}
      {forBot !== null ? (
        <BotSheet key={forBot.id} page={page} bot={forBot} />
      ) : query.trim() !== "" || filtered ? (
        <Results page={page} />
      ) : mine || view !== undefined ? (
        <Place page={page} />
      ) : (
        <Discover page={page} />
      )}
    </>
  );
}

/** The Atelier in the new design: apps and skills on shelves, by category. */
export function NewAtelierPage({ search }: { readonly search: AtelierSearch }) {
  const page = useAtelierPage(search);
  const { appsShown, answered, environmentId, forBot, query, setSearch, view } = page;
  const searching = query.trim() !== "" || forBot !== null;
  return (
    <AtelierFrame
      page={page}
      atHome
      category={searching ? undefined : SHELF_CATEGORIES.find((id) => id === view)}
      onEnvironment={(env) => setSearch({ env })}
    >
      {environmentId === null ? (
        <AtelierNote>
          <T>No computer is connected.</T>
        </AtelierNote>
      ) : !answered ? null : (
        <>
          <h1 className="sr-only">
            <T>Atelier</T>
          </h1>
          <SearchField page={page} />
          <AppEntryPoints
            environmentId={appsShown ? environmentId : null}
            accounts={page.apps.accounts}
            refreshAccounts={page.apps.refreshAccounts}
          >
            <Body page={{ ...page, environmentId }} />
          </AppEntryPoints>
        </>
      )}
    </AtelierFrame>
  );
}
