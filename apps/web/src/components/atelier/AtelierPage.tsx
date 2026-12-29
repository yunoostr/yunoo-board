import { Link, useNavigate } from "@tanstack/react-router";
import {
  APP_CATEGORIES,
  type AppCategory,
  type Bot,
  type BotId,
  type EnvironmentId,
  SKILL_CATEGORIES,
  type SkillCategory,
  type SkillDraft as BotSkillDraft,
  type SkillLibraryEntry,
} from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  FolderInputIcon,
  HistoryIcon,
  LayoutGridIcon,
  LinkIcon,
  ListFilterIcon,
  LockIcon,
  PencilLineIcon,
  ShapesIcon,
  MessagesSquareIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useBotsOf, useSkillDrafts, useSkillLibrary } from "~/state/bots";
import { useEnvironmentSessionAnswered } from "~/state/session";
import { StillBotAvatar } from "../bots/BotAvatar";
import {
  CatalogCategories,
  CatalogColumns,
  CatalogHeader,
  CatalogPage,
  CatalogSection,
} from "../catalog/Catalog";
import { CatalogAddMenu } from "../catalog/CatalogAddMenu";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { WorkspaceBreadcrumbItem, WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import {
  filterSkills,
  givenToNone,
  isFiltered,
  mostUsed,
  NO_FILTER,
  type SkillFilter,
  sortedByName,
} from "./atelierSkills.logic";
import {
  CATEGORY_ICONS,
  SkillRow,
  type SkillSource,
  SOURCES,
  useCategoryLabels,
  useSourceLabels,
} from "./skillPresentation";
import { AtelierEnvironmentPicker, useAtelierEnvironment } from "./AtelierEnvironment";
import { ImportSkillFolder } from "./ImportSkillFolder";
import { type SkillDraft, SkillEditor } from "./SkillEditor";
import { GitIcon } from "../Icons";
import { SkillFromGithub } from "./SkillFromGithub";
import { SkillWithBot } from "./SkillWithBot";
import { AppEntryPoints } from "./apps/appEntryPoints";
import { AppsBody } from "./apps/AppsBody";
import { AppsNotice, OwnApps, PopularApps } from "./apps/AtelierApps";
import { filterOwnApps, searchApps, usedBy } from "./apps/atelierApps.logic";
import { useAppCategoryLabels } from "./apps/appCategories";
import { useAppsShown, useAtelierApps } from "./apps/useAtelierApps";
import { useKeepsAppHistory } from "./apps/useAppsCut";
import { filterServers, searchServers, serverUsedBy } from "./servers/atelierServers.logic";
import { useAtelierServers } from "./servers/useAtelierServers";
import { AddMcpServerDialog } from "../settings/McpServerDialog";
import { useGiveSkill } from "./useGiveSkill";

export type AtelierView = "used" | "unused" | "popular" | SkillCategory | AppCategory;

/** What the Atelier shows, once it has apps; both when the address names none. */
export type AtelierTab = "all" | "apps" | "skills";

const isSkillCategory = (value: AtelierView): value is SkillCategory =>
  SKILL_CATEGORIES.some((id) => id === value);
const isAppCategory = (value: AtelierView): value is AppCategory =>
  APP_CATEGORIES.some((id) => id === value);

/** The view the address asks for, when the open tab has it. */
const viewIn = (tab: AtelierTab, view: AtelierView | undefined): AtelierView | undefined =>
  view !== undefined &&
  ((tab !== "apps" && (view === "used" || view === "unused" || isSkillCategory(view))) ||
    (tab !== "skills" && (view === "popular" || isAppCategory(view))))
    ? view
    : undefined;

export interface AtelierSearch {
  readonly q?: string | undefined;
  readonly view?: AtelierView | undefined;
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
const kept = (search: AtelierSearch): AtelierSearch => ({
  ...(search.env === undefined ? {} : { env: search.env }),
  ...(search.show === undefined ? {} : { show: search.show }),
  ...(search.source === undefined ? {} : { source: search.source }),
  ...(search.tab === undefined ? {} : { tab: search.tab }),
  ...(search.reconnect === undefined ? {} : { reconnect: search.reconnect }),
});

const filterOf = (search: AtelierSearch): SkillFilter => ({
  ...NO_FILTER,
  given: search.show === "given",
  unused: search.show === "unused",
  sources: search.source?.split(",").filter((source) => source !== "") ?? [],
});

const filterSearch = (filter: SkillFilter): AtelierSearch => ({
  ...(filter.given === filter.unused ? {} : { show: filter.given ? "given" : "unused" }),
  ...(filter.sources.length === 0 ? {} : { source: filter.sources.join(",") }),
});

const HOME_USED = 12;
const HOME_UNUSED = 8;
const OTHERS_SHOWN = 10;

function SkillFilterMenu(props: {
  readonly filter: SkillFilter;
  readonly onChange: (filter: SkillFilter) => void;
  readonly sources: ReadonlyArray<SkillSource>;
  readonly bots: ReadonlyArray<Bot>;
  readonly environmentId: EnvironmentId | null;
  readonly botId: BotId | null;
  readonly onBot: (botId: BotId | null) => void;
  /** Where the Atelier has apps: whether only those to reconnect show. */
  readonly reconnect?: {
    readonly checked: boolean;
    readonly onChange: (checked: boolean) => void;
  };
}) {
  const gt = useGT();
  const sourceLabels = useSourceLabels();
  const { filter } = props;
  const option = (label: string, checked: boolean, onChange: (checked: boolean) => void) => (
    <label key={label} className="flex cursor-pointer items-center gap-2.5 py-1.5 text-sm">
      <Checkbox checked={checked} onCheckedChange={onChange} />
      {label}
    </label>
  );
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant={
              isFiltered(filter) || props.botId !== null || props.reconnect?.checked === true
                ? "secondary"
                : "ghost"
            }
            size="icon-lg"
            aria-label={gt`Filters`}
          />
        }
      >
        <ListFilterIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" aria-label={gt`Filters`}>
        <div className="grid w-[26rem] max-w-[calc(100vw-2rem)] grid-cols-2 gap-6">
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              <T>Show</T>
            </div>
            {option(gt`Given to a bot`, filter.given, (given) =>
              props.onChange({ ...filter, given }),
            )}
            {option(gt`Given to no bot`, filter.unused, (unused) =>
              props.onChange({ ...filter, unused }),
            )}
            {props.reconnect === undefined
              ? null
              : option(gt`To reconnect`, props.reconnect.checked, props.reconnect.onChange)}
            {props.reconnect !== undefined && props.sources.length === 0 ? null : (
              <div className="mt-3 mb-1 text-xs font-medium text-muted-foreground">
                {props.reconnect === undefined ? <T>Source</T> : <T>Source of the skills</T>}
              </div>
            )}
            {props.sources.map((source) =>
              option(sourceLabels[source], filter.sources.includes(source), (checked) =>
                props.onChange({
                  ...filter,
                  sources: checked
                    ? [...filter.sources, source]
                    : filter.sources.filter((other) => other !== source),
                }),
              ),
            )}
          </div>
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              <T>What a bot has</T>
            </div>
            {/* Eight and a half rows: the cut one says the list scrolls. */}
            <div className="flex max-h-[17rem] flex-col overflow-y-auto">
              {props.bots.map((bot) => (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={props.botId === bot.id}
                  onClick={() => props.onBot(props.botId === bot.id ? null : bot.id)}
                  className="flex items-center gap-2.5 rounded-lg px-1 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-accent aria-pressed:font-medium"
                >
                  <StillBotAvatar environmentId={props.environmentId} bot={bot} size={20} />
                  <span className="truncate">{bot.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** One bot's skills with a switch each; a skill written for it stays on, with a lock. */
function BotSkills(props: {
  readonly bot: Bot;
  readonly skills: ReadonlyArray<SkillLibraryEntry>;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyMap<string, Bot>;
  /** The apps the bot has, above its skills; absent where the Atelier has no apps. */
  readonly apps?: ReactNode;
  /** The Apps tab leaves the skills out. */
  readonly appsOnly?: boolean;
  readonly showAllOthers: boolean;
  readonly onShowAllOthers: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { give, error } = useGiveSkill(props.environmentId);
  // A switch shows the choice at once and keeps it until the bot's own list moves, so it never
  // flips back between the answer and the bot's event.
  const [pending, setPending] = useState<
    ReadonlyMap<string, { readonly on: boolean; readonly list: string }>
  >(new Map());
  const { bot } = props;
  const list = bot.skills.join("\n");
  const own = (skill: SkillLibraryEntry) =>
    skill.versions.some((version) => version.botId === bot.id);
  const on = (skill: SkillLibraryEntry) => {
    const kept = pending.get(skill.name);
    return kept !== undefined && kept.list === list
      ? kept.on
      : own(skill) || bot.skills.includes(skill.name);
  };
  const toggle = async (name: string, next: boolean) => {
    setPending((current) => new Map(current).set(name, { on: next, list }));
    if (!(await give(bot.id, name, next))) {
      setPending((current) => {
        const rest = new Map(current);
        rest.delete(name);
        return rest;
      });
    }
  };
  const has = sortedByName(
    props.skills.filter((skill) => own(skill) || bot.skills.includes(skill.name)),
  );
  // Another bot's own skill cannot be turned on here: it is shared from its page first.
  const others = sortedByName(
    props.skills.filter(
      (skill) =>
        !(own(skill) || bot.skills.includes(skill.name)) &&
        skill.versions.length > 0 &&
        skill.versions.every((version) => version.botId === undefined),
    ),
  );
  const shownOthers = props.showAllOthers ? others : others.slice(0, OTHERS_SHOWN);
  const row = (skill: SkillLibraryEntry) => {
    const written = own(skill);
    return (
      <SkillRow
        key={skill.name}
        skill={skill}
        environmentId={props.environmentId}
        bots={props.bots}
        trailing={
          <span className="flex items-center gap-2">
            {written ? (
              <LockIcon
                aria-label={gt`Written for ${{ name: bot.name }}`}
                className="size-4 text-muted-foreground"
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
  return (
    <>
      <div className="flex items-center gap-3 px-2">
        <StillBotAvatar environmentId={props.environmentId} bot={bot} size={32} />
        <h2 className="flex-1 text-xl font-semibold">{bot.name}</h2>
        <Button variant="ghost" onClick={props.onClose}>
          <XIcon />
          <T>All bots</T>
        </Button>
      </div>
      {error === null ? null : (
        <p role="alert" className="px-2 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      {props.apps}
      {props.appsOnly === true ? null : (
        <CatalogSection title={<T>Their skills</T>} count={has.length}>
          <CatalogColumns>{has.map(row)}</CatalogColumns>
        </CatalogSection>
      )}
      {others.length > 0 && props.appsOnly !== true ? (
        <CatalogSection
          title={<T>The other skills</T>}
          count={others.length}
          {...(shownOthers.length < others.length ? { onShowAll: props.onShowAllOthers } : {})}
        >
          <CatalogColumns>{shownOthers.map(row)}</CatalogColumns>
        </CatalogSection>
      ) : null}
    </>
  );
}

export function AtelierPage(props: { readonly search: AtelierSearch }) {
  const gt = useGT();
  const navigate = useNavigate();
  const categoryLabels = useCategoryLabels();
  const appCategoryLabels = useAppCategoryLabels();
  const { environmentId, connected } = useAtelierEnvironment(props.search.env);
  const appsShown = useAppsShown(environmentId);
  const keepsHistory = useKeepsAppHistory(environmentId);
  const tab: AtelierTab = appsShown ? (props.search.tab ?? "all") : "skills";
  const apps = useAtelierApps(tab === "skills" ? null : environmentId);
  // Without it, the page would first show as if it had no apps, then move to make room for them.
  const answered = useEnvironmentSessionAnswered(environmentId);
  const byHand = useAtelierServers(appsShown ? environmentId : null, tab !== "skills");
  const library = useSkillLibrary(environmentId);
  // A skill added on disk shows when the window comes back, not only on the next visit.
  useLiveRefresh(environmentId === null ? null : library.refresh, { intervalMs: null });
  const { bots } = useBotsOf(environmentId);
  const filter = filterOf(props.search);
  const [showAllOthers, setShowAllOthers] = useState(false);
  const [adding, setAdding] = useState<
    | "import"
    | "with-bot"
    | "github"
    | "server"
    | SkillDraft
    | { readonly botDraft: BotSkillDraft }
    | null
  >(null);
  const drafts = useSkillDrafts(environmentId);
  const query = props.search.q ?? "";
  const view = viewIn(tab, props.search.view);
  const reconnect = tab !== "skills" && props.search.reconnect === true;
  const forBot = bots.find((bot) => bot.id === props.search.bot) ?? null;

  const botsById = new Map(bots.map((bot) => [bot.id, bot]));
  const all = library.data ?? [];
  const skills = filterSkills(all, filter, query);
  const sources = SOURCES.filter((source) =>
    all.some((skill) => skill.versions.some((version) => version.origin === source)),
  );
  const setSearch = (next: AtelierSearch) =>
    void navigate({ to: "/atelier", search: { ...kept(props.search), ...next }, replace: true });
  const open = (next: AtelierView) =>
    void navigate({ to: "/atelier", search: { ...kept(props.search), view: next } });
  const here = {
    ...(view === undefined ? {} : { view }),
    ...(forBot === null ? {} : { bot: forBot.id }),
    ...(query === "" ? {} : { q: query }),
  };
  /** The search, the bot and, where the tab has it, the open view stay. */
  const openTab = (next: AtelierTab) => {
    const nextView = viewIn(next, view);
    void navigate({
      to: "/atelier",
      search: {
        ...kept(props.search),
        ...here,
        view: nextView,
        tab: next === "all" ? undefined : next,
      },
      replace: true,
    });
  };
  const setFilter = (next: SkillFilter) =>
    void navigate({
      to: "/atelier",
      search: {
        ...(props.search.env === undefined ? {} : { env: props.search.env }),
        ...here,
        ...(props.search.tab === undefined ? {} : { tab: props.search.tab }),
        ...(props.search.reconnect === undefined ? {} : { reconnect: props.search.reconnect }),
        ...filterSearch(next),
      },
      replace: true,
    });
  const rows = (list: ReadonlyArray<SkillLibraryEntry>) =>
    list.map((skill) => (
      <SkillRow key={skill.name} skill={skill} environmentId={environmentId} bots={botsById} />
    ));

  const used = mostUsed(skills);
  const unused = givenToNone(skills);
  const viewTitle =
    view === "used"
      ? gt`Most used`
      : view === "unused"
        ? gt`Given to no bot`
        : view === "popular"
          ? gt`Popular apps`
          : view === undefined
            ? undefined
            : isSkillCategory(view)
              ? categoryLabels[view]
              : appCategoryLabels[view];
  const viewSkills =
    view === "used"
      ? used
      : view === "unused"
        ? unused
        : view === undefined
          ? []
          : sortedByName(skills.filter((skill) => skill.category === view));

  const ownApps = filterOwnApps(searchApps(apps.own, query), { ...filter, reconnect });
  const servers = filterServers(searchServers(byHand.servers, query), botsById, {
    ...filter,
    reconnect,
  });
  const appsFiltered = reconnect || filter.given !== filter.unused;
  const skillsNotice =
    tab === "apps" || library.data !== null ? null : library.error !== null ? (
      <p className="px-2 text-sm text-destructive-foreground">{library.error}</p>
    ) : (
      <p className="px-2 text-sm text-muted-foreground">
        <T>Reading the skills…</T>
      </p>
    );

  // Each of these goes above what is there already, so the lists show once all of them are in.
  const reading = !apps.ownLoaded || (tab === "all" && library.data === null && !library.error);

  let body: ReactNode;
  if (environmentId !== null && tab !== "skills" && view !== "unused" && reading) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        <T>Reading your apps…</T>
      </p>
    );
  } else if (environmentId !== null && tab !== "skills" && forBot !== null) {
    const appContext = { environmentId, bots: botsById, logos: apps.logos };
    const has = ownApps.filter((app) => usedBy(app, forBot.id));
    // The bot's sheet opens the Apps tab here to give it one: from an app's page, or once connected.
    const toGive = ownApps.filter((app) => !usedBy(app, forBot.id));
    const hasServers = servers.filter((server) => serverUsedBy(server, forBot));
    const serversToGive = servers.filter((server) => !serverUsedBy(server, forBot));
    const narrowed = query.trim() !== "" || appsFiltered;
    const loaded = tab === "apps" && apps.ownLoaded;
    body = (
      <>
        <BotSkills
          bot={forBot}
          skills={skills}
          environmentId={environmentId}
          bots={botsById}
          apps={
            <>
              <OwnApps {...appContext} title={<T>Their apps</T>} apps={has} servers={hasServers} />
              {tab === "apps" ? (
                <OwnApps
                  {...appContext}
                  title={<T>The other apps</T>}
                  apps={toGive}
                  servers={serversToGive}
                />
              ) : null}
              {loaded && narrowed && ownApps.length + servers.length === 0 ? (
                <p className="px-2 text-sm text-muted-foreground">
                  <T>No app matches.</T>
                </p>
              ) : null}
              {loaded && !narrowed && toGive.length + serversToGive.length === 0 ? (
                <PopularApps {...appContext} view={apps} onShowAll={() => open("popular")} />
              ) : null}
            </>
          }
          appsOnly={tab === "apps" || reconnect || skillsNotice !== null}
          showAllOthers={showAllOthers}
          onShowAllOthers={() => setShowAllOthers(true)}
          onClose={() => setSearch(query === "" ? {} : { q: query })}
        />
        {reconnect ? null : skillsNotice}
        <AppsNotice view={apps} />
      </>
    );
  } else if (environmentId !== null && tab !== "skills" && view !== "unused") {
    body = (
      <AppsBody
        environmentId={environmentId}
        bots={botsById}
        apps={apps}
        own={ownApps}
        servers={servers}
        // Nothing to give or to reconnect in an app that is not connected.
        others={appsFiltered ? [] : searchApps(apps.others, query)}
        skills={tab === "apps" ? null : reconnect ? [] : skills}
        skillRows={rows}
        skillsNotice={reconnect ? null : skillsNotice}
        search={query.trim()}
        filtered={appsFiltered}
        view={view}
        onOpen={open}
      />
    );
  } else if (environmentId === null) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        <T>No computer is connected.</T>
      </p>
    );
  } else if (library.error !== null && library.data === null) {
    body = <p className="px-2 text-sm text-destructive-foreground">{library.error}</p>;
  } else if (library.data === null) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        <T>Reading the skills…</T>
      </p>
    );
  } else if (forBot !== null) {
    body = (
      <BotSkills
        bot={forBot}
        skills={skills}
        environmentId={environmentId}
        bots={botsById}
        showAllOthers={showAllOthers}
        onShowAllOthers={() => setShowAllOthers(true)}
        onClose={() => setSearch(query === "" ? {} : { q: query })}
      />
    );
  } else if (skills.length === 0) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        {all.length === 0 ? <T>No skill on this machine yet.</T> : <T>No skill matches.</T>}
      </p>
    );
  } else if (query.trim() !== "") {
    body = (
      <CatalogSection title={<T>Results</T>} count={skills.length}>
        <CatalogColumns>{rows(sortedByName(skills))}</CatalogColumns>
      </CatalogSection>
    );
  } else if (viewTitle !== undefined) {
    body = (
      <CatalogSection title={viewTitle} count={viewSkills.length}>
        <CatalogColumns>{rows(viewSkills)}</CatalogColumns>
      </CatalogSection>
    );
  } else {
    body = (
      <>
        {used.length > 0 ? (
          <CatalogSection
            title={<T>Most used</T>}
            count={used.length}
            {...(used.length > HOME_USED ? { onShowAll: () => open("used") } : {})}
          >
            <CatalogColumns>{rows(used.slice(0, HOME_USED))}</CatalogColumns>
          </CatalogSection>
        ) : null}
        {unused.length > 0 ? (
          <CatalogSection
            title={<T>Given to no bot</T>}
            count={unused.length}
            {...(unused.length > HOME_UNUSED ? { onShowAll: () => open("unused") } : {})}
          >
            <CatalogColumns>{rows(unused.slice(0, HOME_UNUSED))}</CatalogColumns>
          </CatalogSection>
        ) : null}
        <CatalogCategories
          title={<T>Categories</T>}
          categories={SKILL_CATEGORIES.filter((id) =>
            skills.some((skill) => skill.category === id),
          ).map((id) => ({ id, label: categoryLabels[id], icon: CATEGORY_ICONS[id] }))}
          onOpen={open}
        />
      </>
    );
  }

  return (
    <CatalogPage
      area="atelier"
      breadcrumbLabel={gt`Atelier breadcrumb`}
      breadcrumb={
        <AtelierBreadcrumb current={forBot?.name ?? viewTitle} search={kept(props.search)} />
      }
      headerEnd={
        <AtelierEnvironmentPicker
          environmentId={environmentId}
          connected={connected}
          onChange={(env) => setSearch({ env })}
        />
      }
    >
      {environmentId !== null && !answered ? null : (
        <>
          <CatalogHeader
            title={<T>Atelier</T>}
            description={
              appsShown ? (
                <T>Connect your tools and give them to your bots.</T>
              ) : (
                <T>Give your skills to your bots.</T>
              )
            }
            search={query}
            onSearchChange={(q) => setSearch({ ...here, q })}
            searchPlaceholder={appsShown ? gt`Search an app or a skill` : gt`Search a skill`}
            {...(appsShown
              ? {
                  tabs: {
                    label: gt`What the Atelier shows`,
                    value: tab,
                    options: [
                      { value: "all" as const, label: gt({ context: "apps and skills" })`All` },
                      { value: "apps" as const, label: gt`Apps` },
                      { value: "skills" as const, label: gt`Skills` },
                    ],
                    onChange: openTab,
                  },
                }
              : {})}
            controls={
              <>
                <SkillFilterMenu
                  filter={filter}
                  onChange={setFilter}
                  sources={tab === "apps" ? [] : sources}
                  {...(tab === "skills"
                    ? {}
                    : {
                        reconnect: {
                          checked: reconnect,
                          onChange: (checked: boolean) =>
                            setSearch({ ...here, reconnect: checked ? true : undefined }),
                        },
                      })}
                  bots={bots}
                  environmentId={environmentId}
                  botId={forBot?.id ?? null}
                  onBot={(botId) =>
                    setSearch({
                      ...(query === "" ? {} : { q: query }),
                      ...(botId === null ? {} : { bot: botId }),
                    })
                  }
                />
                {tab !== "skills" && keepsHistory && environmentId !== null ? (
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    aria-label={gt`Apps history`}
                    title={gt`Apps history`}
                    render={<Link to="/atelier/history" search={{ env: environmentId }} />}
                  >
                    <HistoryIcon />
                  </Button>
                ) : null}
                {environmentId === null ? null : (
                  <CatalogAddMenu
                    label={gt`Add`}
                    groups={[
                      [
                        {
                          id: "with-bot",
                          label: gt`Create with a bot`,
                          icon: <MessagesSquareIcon />,
                          onSelect: () => setAdding("with-bot"),
                        },
                        {
                          id: "write",
                          label: gt`Write a skill by hand`,
                          icon: <PencilLineIcon />,
                          onSelect: () =>
                            setAdding({
                              name: "",
                              description: "",
                              files: [{ path: "SKILL.md", content: "" }],
                            }),
                        },
                        // On one bot, as the bot sheet's old dialog did: a skill written for it alone.
                        ...(forBot === null
                          ? []
                          : [
                              {
                                id: "write-for-bot",
                                label: gt`Write a skill for ${{ name: forBot.name }}`,
                                icon: <BotIcon />,
                                onSelect: () =>
                                  setAdding({
                                    name: "",
                                    description: "",
                                    files: [{ path: "SKILL.md", content: "" }],
                                    forBot: { id: forBot.id, name: forBot.name },
                                  }),
                              },
                            ]),
                      ],
                      [
                        {
                          id: "import",
                          label: gt`Import a folder`,
                          icon: <FolderInputIcon />,
                          onSelect: () => setAdding("import"),
                        },
                        {
                          id: "github",
                          label: gt`From GitHub`,
                          icon: <GitIcon />,
                          onSelect: () => setAdding("github"),
                        },
                      ],
                      appsShown
                        ? [
                            {
                              id: "connect-app",
                              label: gt`Connect an app`,
                              icon: <LayoutGridIcon />,
                              onSelect: () =>
                                void navigate({
                                  to: "/atelier",
                                  search: { env: environmentId, tab: "apps", view: "popular" },
                                }),
                            },
                            ...(byHand.canAdd
                              ? [
                                  {
                                    id: "server",
                                    label: gt`Add a server by hand`,
                                    icon: <LinkIcon />,
                                    onSelect: () => setAdding("server"),
                                  },
                                ]
                              : []),
                          ]
                        : [],
                    ]}
                  />
                )}
              </>
            }
          />
          {environmentId === null || tab === "apps" ? null : (
            <DraftsInProgress
              environmentId={environmentId}
              // A version a bot proposed for a skill is seen on that skill's page.
              drafts={(drafts.data ?? []).filter((draft) => draft.merge === undefined)}
              bots={botsById}
              onResume={(botDraft) => setAdding({ botDraft })}
            />
          )}
          <AppEntryPoints
            environmentId={appsShown ? environmentId : null}
            accounts={apps.accounts}
            refreshAccounts={apps.refreshAccounts}
          >
            {body}
          </AppEntryPoints>
        </>
      )}
      {environmentId === null || adding === null ? null : adding === "github" ? (
        <SkillFromGithub
          environmentId={environmentId}
          bots={bots}
          onClose={() => setAdding(null)}
          onInstalled={(name) => {
            setAdding(null);
            void navigate({
              to: "/atelier/skills/$name",
              params: { name },
              search: { env: environmentId },
            });
          }}
        />
      ) : adding === "server" ? (
        <AddMcpServerDialog
          environmentId={environmentId}
          configs={byHand.configs}
          addedFor="no-one"
          onClose={() => setAdding(null)}
          onAdded={(name) =>
            void navigate({
              to: "/atelier/servers/$name",
              params: { name },
              search: { env: environmentId },
            })
          }
        />
      ) : adding === "import" ? (
        <ImportSkillFolder onClose={() => setAdding(null)} onRead={setAdding} />
      ) : adding === "with-bot" ? (
        <SkillWithBot
          environmentId={environmentId}
          bots={bots}
          botId={forBot?.id ?? null}
          onClose={() => setAdding(null)}
          onStarted={(botDraft) => setAdding({ botDraft })}
        />
      ) : (
        <SkillEditor
          environmentId={environmentId}
          initial={"botDraft" in adding ? { name: "", description: "", files: [] } : adding}
          {...("botDraft" in adding
            ? {
                withBot: {
                  draft: adding.botDraft,
                  botName: botsById.get(adding.botDraft.botId)?.name ?? "",
                },
              }
            : {})}
          onClose={() => {
            setAdding(null);
            drafts.refresh();
          }}
          onSaved={(name) => {
            setAdding(null);
            void navigate({
              to: "/atelier/skills/$name",
              params: { name },
              search: { env: environmentId },
            });
          }}
        />
      )}
    </CatalogPage>
  );
}

/** Skills a bot was writing when its window closed: each one can be resumed. */
function DraftsInProgress(props: {
  readonly environmentId: EnvironmentId;
  readonly drafts: ReadonlyArray<BotSkillDraft>;
  readonly bots: ReadonlyMap<string, Bot>;
  readonly onResume: (draft: BotSkillDraft) => void;
}) {
  const gt = useGT();
  const shown = props.drafts.filter((draft) => props.bots.has(draft.botId));
  if (shown.length === 0) return null;
  return (
    <section aria-label={gt`Skills in progress`} className="mb-8 flex flex-col">
      {shown.map((draft) => {
        const bot = props.bots.get(draft.botId)!;
        return (
          <div key={draft.id} className="flex items-center gap-3 border-b py-3">
            <StillBotAvatar environmentId={props.environmentId} bot={bot} size={30} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {draft.name === "" ? draft.request : draft.name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                <T>
                  In progress with <Var>{bot.name}</Var>
                </T>
              </span>
            </span>
            <Button size="sm" variant="outline" onClick={() => props.onResume(draft)}>
              <T>Resume</T>
            </Button>
          </div>
        );
      })}
    </section>
  );
}

/** "Atelier", then the open view or skill after a slash; "Atelier" goes back to the start. */
export function AtelierBreadcrumb(props: {
  readonly current: string | undefined;
  readonly search?: AtelierSearch;
}) {
  // The icon sits beside the text, so the text keeps its trimmed box and lines up with the next item.
  const atelier = (
    <>
      <ShapesIcon aria-hidden className="size-4 shrink-0" />
      <WorkspaceBreadcrumbText>
        <T>Atelier</T>
      </WorkspaceBreadcrumbText>
    </>
  );
  return props.current === undefined ? (
    <WorkspaceBreadcrumbItem current className="gap-1.5">
      {atelier}
    </WorkspaceBreadcrumbItem>
  ) : (
    <>
      <WorkspaceBreadcrumbItem>
        <Link
          to="/atelier"
          search={props.search ?? {}}
          className="flex min-w-0 items-center gap-1.5 rounded-md outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {atelier}
        </Link>
      </WorkspaceBreadcrumbItem>
      <li aria-hidden className="text-icon-muted">
        /
      </li>
      <WorkspaceBreadcrumbItem current>
        <WorkspaceBreadcrumbText>{props.current}</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbItem>
    </>
  );
}

export const isAtelierView = (value: unknown): value is AtelierView =>
  value === "used" ||
  value === "unused" ||
  value === "popular" ||
  SKILL_CATEGORIES.some((id) => id === value) ||
  APP_CATEGORIES.some((id) => id === value);
