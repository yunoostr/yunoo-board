import { useNavigate } from "@tanstack/react-router";
import type { SkillDraft as BotSkillDraft } from "@yunoo/contracts";
import { useGT } from "gt-react";
import {
  BotIcon,
  FolderInputIcon,
  LayoutGridIcon,
  LinkIcon,
  MessagesSquareIcon,
  PencilLineIcon,
} from "lucide-react";
import { useState } from "react";

import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useBotsOf, useSkillDrafts, useSkillLibrary } from "~/state/bots";
import { useEnvironmentSessionAnswered } from "~/state/session";
import type { CatalogAddItem } from "../catalog/CatalogAddMenu";
import { GitIcon } from "../Icons";
import { useAtelierEnvironment } from "./AtelierEnvironment";
import {
  type AtelierSearch,
  type AtelierTab,
  type AtelierView,
  filterOf,
  filterSearch,
  isSkillCategory,
  kept,
  viewIn,
} from "./atelierSearch";
import { filterSkills, type SkillFilter } from "./atelierSkills.logic";
import { useAppCategoryLabels } from "./apps/appCategories";
import { filterOwnApps, searchApps } from "./apps/atelierApps.logic";
import { useAppsShown, useAtelierApps } from "./apps/useAtelierApps";
import { useKeepsAppHistory } from "./apps/useAppsCut";
import { filterServers, searchServers } from "./servers/atelierServers.logic";
import { useAtelierServers } from "./servers/useAtelierServers";
import type { SkillDraft } from "./SkillEditor";
import { SOURCES, useCategoryLabels } from "./skillPresentation";

/** What the "Add" menu opened, if anything. */
export type AtelierAdding =
  | "import"
  | "with-bot"
  | "github"
  | "server"
  | SkillDraft
  | { readonly botDraft: BotSkillDraft }
  | null;

/**
 * What the Atelier holds on the open computer, what the address asks of it, and the way around.
 * With `atHome` false, the open page is one of its items: a choice leaves that page behind it.
 */
export function useAtelierPage(search: AtelierSearch, atHome = true) {
  const gt = useGT();
  const navigate = useNavigate();
  const categoryLabels = useCategoryLabels();
  const appCategoryLabels = useAppCategoryLabels();
  const { environmentId, connected } = useAtelierEnvironment(search.env);
  const appsShown = useAppsShown(environmentId);
  const keepsHistory = useKeepsAppHistory(environmentId);
  const tab: AtelierTab = appsShown ? (search.tab ?? "all") : "skills";
  const apps = useAtelierApps(tab === "skills" ? null : environmentId);
  // Without it, the page would first show as if it had no apps, then move to make room for them.
  const answered = useEnvironmentSessionAnswered(environmentId);
  const byHand = useAtelierServers(appsShown ? environmentId : null, tab !== "skills");
  const library = useSkillLibrary(environmentId);
  // A skill added on disk shows when the window comes back, not only on the next visit.
  useLiveRefresh(environmentId === null ? null : library.refresh, { intervalMs: null });
  const { bots, loaded: botsLoaded } = useBotsOf(environmentId);
  const filter = filterOf(search);
  const [adding, setAdding] = useState<AtelierAdding>(null);
  const drafts = useSkillDrafts(environmentId);
  const query = search.q ?? "";
  const view = viewIn(tab, search.view);
  const mine = search.view === "mine";
  const reconnect = tab !== "skills" && search.reconnect === true;
  const forBot = bots.find((bot) => bot.id === search.bot) ?? null;

  const botsById = new Map(bots.map((bot) => [bot.id, bot]));
  const all = library.data ?? [];
  const skills = filterSkills(all, filter, query);
  const sources = SOURCES.filter((source) =>
    all.some((skill) => skill.versions.some((version) => version.origin === source)),
  );
  const setSearch = (next: AtelierSearch) =>
    void navigate({ to: "/atelier", search: { ...kept(search), ...next }, replace: atHome });
  const open = (next: AtelierView | "mine" | undefined) =>
    void navigate({ to: "/atelier", search: { ...kept(search), view: next } });
  const here = {
    ...(mine ? { view: "mine" as const } : view === undefined ? {} : { view }),
    ...(forBot === null ? {} : { bot: forBot.id }),
    ...(query === "" ? {} : { q: query }),
  };
  /** The search, the bot and, where the tab has it, the open view stay. */
  const openTab = (next: AtelierTab) => {
    const nextView = mine ? "mine" : viewIn(next, view);
    void navigate({
      to: "/atelier",
      search: {
        ...kept(search),
        ...here,
        view: nextView,
        tab: next === "all" ? undefined : next,
      },
      replace: atHome,
    });
  };
  const setFilter = (next: SkillFilter) =>
    void navigate({
      to: "/atelier",
      search: {
        ...(search.env === undefined ? {} : { env: search.env }),
        ...here,
        ...(search.tab === undefined ? {} : { tab: search.tab }),
        ...(search.reconnect === undefined ? {} : { reconnect: search.reconnect }),
        ...filterSearch(next),
      },
      replace: atHome,
    });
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

  const ownApps = filterOwnApps(searchApps(apps.own, query), { ...filter, reconnect });
  const servers = filterServers(searchServers(byHand.servers, query), botsById, {
    ...filter,
    reconnect,
  });
  const appsFiltered = reconnect || filter.given !== filter.unused;
  const addGroups: ReadonlyArray<ReadonlyArray<CatalogAddItem>> =
    environmentId === null
      ? []
      : [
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
        ];
  return {
    environmentId,
    connected,
    /** False until the computer said what it can do: apps would show late. */
    answered,
    appsShown,
    keepsHistory,
    tab,
    apps,
    byHand,
    library,
    bots,
    botsLoaded,
    botsById,
    drafts,
    query,
    view,
    /** The new design's list of what is connected or given to a bot. */
    mine,
    viewTitle,
    forBot,
    all,
    /** After the search and the filter. */
    skills,
    ownApps,
    servers,
    sources,
    filter,
    reconnect,
    appsFiltered,
    adding,
    setAdding,
    addGroups,
    setSearch,
    /** What stays in the address when a filter changes. */
    here,
    open,
    openTab,
    setFilter,
  };
}

export type AtelierPageState = ReturnType<typeof useAtelierPage>;
