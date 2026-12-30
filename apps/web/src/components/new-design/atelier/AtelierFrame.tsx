import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ChevronLeftIcon,
  CompassIcon,
  HistoryIcon,
  LayersIcon,
  PlusIcon,
  UserIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { AtelierDialogs } from "../../atelier/AtelierDialogs";
import { AtelierEnvironmentPicker } from "../../atelier/AtelierEnvironment";
import { SkillFilterMenu } from "../../atelier/AtelierPage";
import type { AtelierSearch, AtelierTab } from "../../atelier/atelierSearch";
import { APP_CATEGORY_ICONS, useAppCategoryLabels } from "../../atelier/apps/appCategories";
import { CATEGORY_ICONS } from "../../atelier/skillCategories";
import { useCategoryLabels } from "../../atelier/skillPresentation";
import type { AtelierPageState } from "../../atelier/useAtelierPage";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { CatalogAddMenu } from "../../catalog/CatalogAddMenu";
import { Button } from "../../ui/button";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../ui/menu";
import { SidebarInset } from "../../ui/sidebar";
import { FrameList, FrameTools, FrameTopRow } from "../appFrameSlots";
import { PageListHeading, PageListItem } from "../PageList";
import { RowTab, TabRow } from "../TabRow";
import { ShelvesContext } from "./Shelf";
import { categoryShelves, type ShelfCategory } from "./shelfCategories";

const ALL_BOTS = "";

/** The name and the icon of a category, whether apps or skills use it. */
export function useShelfCategoryLabels() {
  const labels = { ...useAppCategoryLabels(), ...useCategoryLabels() };
  return (id: ShelfCategory) => labels[id];
}
const icons = { ...CATEGORY_ICONS, ...APP_CATEGORY_ICONS };

/** What the open tab holds, before the search and the filter. */
export function atelierShelves(page: AtelierPageState) {
  const { all, apps, byHand, library, tab } = page;
  const skills = tab === "apps" ? [] : all;
  const every = tab === "skills" ? [] : [...apps.own, ...apps.others];
  const servers = tab === "skills" ? [] : byHand.servers;
  const given = skills.filter((skill) => skill.botIds.length > 0);
  // Each of these goes above what is there already, so the lists show once all of them are in.
  const loaded =
    (tab === "skills" || apps.ownLoaded) &&
    (tab === "apps" || library.data !== null || library.error !== null);
  return {
    loaded,
    /** Composio's own catalog may still bring apps, and categories with them. */
    whole: loaded && (tab === "skills" || !apps.catalogLoading),
    categories: categoryShelves(every, skills),
    mine: (tab === "skills" ? 0 : apps.own.length) + servers.length + given.length,
  };
}

/** The places of the Atelier, in the bar's panel. */
function AtelierPlaces({
  page,
  category,
  atHome,
}: {
  readonly page: AtelierPageState;
  readonly category: ShelfCategory | undefined;
  readonly atHome: boolean;
}) {
  const gt = useGT();
  const label = useShelfCategoryLabels();
  const { categories, loaded, mine, whole } = atelierShelves(page);
  // A search and one bot's sheet look everywhere: no place is the open one.
  const somewhere = atHome && page.query.trim() === "" && page.forBot === null;
  return (
    <nav
      aria-label={gt`Places of the Atelier`}
      className="min-h-0 flex-1 overflow-y-auto"
      data-slot="nd-atelier-places"
    >
      <PageListItem
        mark={<CompassIcon />}
        selected={
          somewhere &&
          !page.mine &&
          (page.view === undefined ||
            page.view === "popular" ||
            page.view === "used" ||
            page.view === "unused")
        }
        onSelect={() => page.open(undefined)}
      >
        <T context="the first page of the Atelier">Discover</T>
      </PageListItem>
      <PageListItem
        mark={<LayersIcon />}
        count={loaded ? mine : undefined}
        selected={somewhere && page.mine}
        onSelect={() => page.open("mine")}
      >
        <T>In your Atelier</T>
      </PageListItem>
      {/* Listed once whole: a category that came late would push those under it. */}
      {whole && categories.length > 0 ? (
        <>
          <PageListHeading>
            <T>Categories</T>
          </PageListHeading>
          {categories.map((shelf) => (
            <PageListItem
              key={shelf.id}
              mark={icons[shelf.id]}
              count={shelf.apps.length + shelf.skills.length}
              selected={category === shelf.id}
              onSelect={() => page.open(shelf.id)}
            >
              {label(shelf.id)}
            </PageListItem>
          ))}
        </>
      ) : null}
    </nav>
  );
}

function BotsMenu({ page }: { readonly page: AtelierPageState }) {
  const gt = useGT();
  const { bots, environmentId, forBot, query, setSearch } = page;
  if (bots.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger render={<Button size="compact" variant="outline" />}>
        {forBot === null ? (
          <UserIcon aria-hidden />
        ) : (
          <StillBotAvatar environmentId={environmentId} bot={forBot} size={16} />
        )}
        {forBot === null ? gt`All bots` : gt`What ${{ name: forBot.name }} has`}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={forBot?.id ?? ALL_BOTS}
          onValueChange={(value) => {
            const bot = bots.find((each) => each.id === value);
            setSearch({
              ...(query === "" ? {} : { q: query }),
              ...(bot === undefined ? {} : { bot: bot.id }),
            });
          }}
        >
          <MenuRadioItem value={ALL_BOTS} closeOnClick>
            {gt`All bots`}
          </MenuRadioItem>
          <MenuSeparator />
          {bots.map((bot) => (
            <MenuRadioItem key={bot.id} value={bot.id} closeOnClick>
              <span className="flex items-center gap-2">
                <StillBotAvatar environmentId={environmentId} bot={bot} size={20} />
                <span className="truncate">{bot.name}</span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function AtelierTabs({ page }: { readonly page: AtelierPageState }) {
  const gt = useGT();
  // A computer without apps has skills only, and nothing to choose.
  if (!page.answered || !page.appsShown) return null;
  return (
    <TabRow<AtelierTab>
      label={gt`What the Atelier shows`}
      value={page.tab}
      onValueChange={page.openTab}
    >
      <RowTab value="all">{gt({ context: "apps and skills" })`All`}</RowTab>
      <RowTab value="apps">{gt`Apps`}</RowTab>
      <RowTab value="skills">{gt`Skills`}</RowTab>
    </TabRow>
  );
}

function AtelierTools({
  page,
  atHome,
  onEnvironment,
}: {
  readonly page: AtelierPageState;
  readonly atHome: boolean;
  readonly onEnvironment: (env: string) => void;
}) {
  const gt = useGT();
  const { environmentId, here, reconnect, setSearch, tab } = page;
  return (
    <div
      data-nd-atelier-tools
      data-workspace-titlebar-controls
      className="flex h-full items-center gap-1.5"
    >
      <AtelierEnvironmentPicker
        environmentId={environmentId}
        connected={page.connected}
        onChange={onEnvironment}
      />
      {environmentId === null || !page.answered ? null : (
        <>
          <BotsMenu page={page} />
          {atHome ? (
            <SkillFilterMenu
              filter={page.filter}
              onChange={page.setFilter}
              sources={tab === "apps" ? [] : page.sources}
              {...(tab === "skills"
                ? {}
                : {
                    reconnect: {
                      checked: reconnect,
                      onChange: (checked: boolean) =>
                        setSearch({ ...here, reconnect: checked ? true : undefined }),
                    },
                  })}
              bots={page.bots}
              environmentId={environmentId}
              botId={null}
              size="icon-xs"
            />
          ) : null}
          {page.appsShown && page.keepsHistory ? (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Apps history`}
              title={gt`Apps history`}
              render={<Link to="/atelier/history" search={{ env: environmentId }} />}
            >
              <HistoryIcon />
            </Button>
          ) : null}
          <CatalogAddMenu
            label={gt`Add`}
            groups={page.addGroups}
            trigger={
              <Button size="compact" variant="outline">
                <PlusIcon aria-hidden />
                {gt`Add`}
              </Button>
            }
          />
        </>
      )}
    </div>
  );
}

/** Any page of the Atelier in the new design: its places, its tabs, its tools, then its column. */
export function AtelierFrame({
  page,
  atHome = false,
  category,
  onEnvironment,
  children,
}: {
  readonly page: AtelierPageState;
  /** The Atelier's own page, not one of its items. */
  readonly atHome?: boolean;
  /** The open category, or the one the open item is in. */
  readonly category?: ShelfCategory | undefined;
  readonly onEnvironment: (env: string) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <SidebarInset {...workspaceAreaProps("atelier", 1)}>
      <FrameList title={gt`Atelier`}>
        <AtelierPlaces page={page} category={category} atHome={atHome} />
      </FrameList>
      <FrameTopRow>
        <AtelierTabs page={page} />
      </FrameTopRow>
      <FrameTools>
        <AtelierTools page={page} atHome={atHome} onEnvironment={onEnvironment} />
      </FrameTools>
      <div className="scrollbar-gutter-both min-h-0 min-w-0 flex-1 overflow-y-auto text-nd-body text-nd-text">
        <div
          data-nd-atelier
          className="@container mx-auto flex w-full max-w-(--nd-page-width) flex-col gap-7 px-8 pt-6 pb-16"
        >
          <ShelvesContext value={true}>{children}</ShelvesContext>
        </div>
      </div>
      <AtelierDialogs page={page} />
    </SidebarInset>
  );
}

/** Back to the Atelier, from one of its items. */
export function BackToAtelier({ search }: { readonly search: AtelierSearch }) {
  return (
    <Link
      to="/atelier"
      search={search}
      className="-ms-1 -mb-2 flex w-fit items-center gap-1 rounded-md pe-1 text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <ChevronLeftIcon aria-hidden className="size-3.5" />
      <T>Atelier</T>
    </Link>
  );
}

/** One line in place of a list: nothing there, or still being read. */
export function AtelierNote({ children }: { readonly children: ReactNode }) {
  return <p className="text-nd-text-muted">{children}</p>;
}
