import { moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import { type ListedSpace, spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import { settlePromise } from "@yunoo/client-runtime/state/runtime";
import {
  type BotGroup,
  BotGroupId,
  type BotId,
  type BotLayout,
  type ContextMenuSource,
  type EnvironmentId,
} from "@yunoo/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT, useLocale } from "gt-react";
import { ListFilterIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStartBotThread } from "~/hooks/useStartBotThread";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { readLocalApi } from "~/localApi";
import {
  useBotLayouts,
  useCanCreateBot,
  useDisconnectedEnvironments,
  useEnvironmentBots,
  useSaveBotLayout,
} from "~/state/bots";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEditableSpaceServers, useSpaceView } from "~/state/spaces";
import { BotEnvironmentBadge, DisconnectedEnvironmentNotes } from "../../bots/BotEnvironment";
import { BotDropList, BotLayoutDnd, UNGROUPED } from "../../bots/BotLayoutDnd";
import { BotsEmptyState } from "../../bots/BotsEmptyState";
import { Button } from "../../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../../ui/menu";
import { SidebarInset } from "../../ui/sidebar";
import { FrameList, FrameTools, FrameTopRow } from "../appFrameSlots";
import { PageButton } from "../PageButton";
import { EmptyState } from "../EmptyState";
import { Panel } from "../Panel";
import { SpaceHeading } from "../spaces/SpaceIcon";
import { useChangeSpaceItem } from "../spaces/useSpaceActions";
import { RowTab, TabRow } from "../TabRow";
import { useTabPanel } from "../useTabPanel";
import {
  type TeamBot,
  type TeamLayout,
  type TeamPlace,
  type TeamSort,
  type TeamTab,
  isInTab,
  sortTeamBots,
  teamBot,
  teamLayouts,
  teamSections,
} from "./team.logic";
import { type GroupNaming, TeamGroupDialog, TeamGroups } from "./TeamGroups";
import { TeamRow } from "./TeamRow";

const SORT_KEY = "yunoo:team-sort";
const Sort = Schema.Literals(["order", "activity", "name"]);
const GROUP_ITEM = "group:";

function SortMenu(props: { readonly sort: TeamSort; readonly onSort: (sort: TeamSort) => void }) {
  const gt = useGT();
  const label = gt({ context: "verb, button that sorts a list" })`Sort`;
  return (
    <Menu>
      <MenuTrigger render={<Button size="icon-sm" variant="ghost-muted" aria-label={label} />}>
        <ListFilterIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          aria-label={label}
          value={props.sort}
          onValueChange={(next: TeamSort) => props.onSort(next)}
        >
          <MenuRadioItem value="order" closeOnClick>{gt`Your order`}</MenuRadioItem>
          <MenuRadioItem value="activity" closeOnClick>
            {gt({ context: "sorts a list by its latest activity" })`Latest activity`}
          </MenuRadioItem>
          <MenuRadioItem value="name" closeOnClick>
            {gt({ context: "sorts a list by name" })`Name`}
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** The right-click menu of a bot: write to it, and its place in the team. */
function useRowMenu(onNaming: (naming: GroupNaming) => void) {
  const gt = useGT();
  const navigate = useNavigate();
  const { start } = useStartBotThread();
  const changeSpace = useChangeSpaceItem();
  return async (input: {
    readonly team: TeamLayout;
    readonly entry: TeamBot;
    /** The list shows the owner's own order, so a step in it can be seen. */
    readonly canStep: boolean;
    /** This device may change the spaces of the bot's machine. */
    readonly canChangeSpace: boolean;
    readonly position: { readonly x: number; readonly y: number };
    readonly source: ContextMenuSource;
    readonly onChange: (layout: BotLayout) => void;
  }) => {
    const { bot } = input.entry;
    const { environmentId, layout, loaded } = input.team;
    const group = layout.groups.find((entry) => entry.botIds.includes(bot.id));
    const siblings: ReadonlyArray<BotId> = group?.botIds ?? layout.ungrouped;
    const index = siblings.indexOf(bot.id);
    const clicked = await settlePromise(
      async () =>
        (await readLocalApi()?.contextMenu.show(
          [
            { id: "message", label: gt`Message ${{ name: bot.name }}`, icon: "message" },
            { id: "new-thread", label: gt`New thread with ${{ name: bot.name }}`, icon: "plus" },
            // Before the saved order arrives, a change would start from an older one.
            ...(loaded
              ? [
                  {
                    id: "move-to-group",
                    label: gt`Move to group`,
                    icon: "layers",
                    separatorBefore: true,
                    children: [
                      ...layout.groups.map((entry) => ({
                        id: `${GROUP_ITEM}${entry.id}`,
                        label: entry.name,
                        checked: entry.id === group?.id,
                      })),
                      { id: "no-group", label: gt`No group`, checked: group === undefined },
                      { id: "new-group", label: gt`New group…`, separatorBefore: true },
                    ],
                  },
                ]
              : []),
            ...(loaded && input.canStep
              ? [
                  {
                    id: "up",
                    label: gt({ context: "moves a row one place up in a list" })`Move up`,
                    disabled: index <= 0,
                  },
                  {
                    id: "down",
                    label: gt({ context: "moves a row one place down in a list" })`Move down`,
                    disabled: index === siblings.length - 1,
                  },
                ]
              : []),
            ...(input.canChangeSpace ? [changeSpace.item(environmentId, bot.id)] : []),
          ],
          input.position,
          input.source,
        )) ?? null,
    );
    if (clicked._tag === "Failure" || clicked.value === null) return;
    const choice = clicked.value;
    if (changeSpace.choose(environmentId, bot, choice)) return;
    const move = (groupId: BotGroupId | null, at: number) =>
      input.onChange(moveBotInLayout(layout, bot.id, groupId, at));
    if (choice === "message") {
      void navigate({
        to: "/bots/$environmentId/$botId",
        params: { environmentId, botId: bot.id },
      });
    } else if (choice === "new-thread") {
      void start({ environmentId, bot });
    } else if (choice === "new-group") {
      onNaming({ kind: "new", team: input.team.key, botId: bot.id });
    } else if (choice === "up" || choice === "down") {
      move(group?.id ?? null, index + (choice === "up" ? -1 : 1));
    } else if (choice === "no-group") {
      if (group !== undefined) move(null, Number.POSITIVE_INFINITY);
    } else if (choice.startsWith(GROUP_ITEM)) {
      const target = BotGroupId.make(choice.slice(GROUP_ITEM.length));
      if (target !== group?.id) move(target, Number.POSITIVE_INFINITY);
    }
  };
}

function SectionHeading(props: {
  readonly group: BotGroup | null;
  readonly count: number;
  /** The machine to name, when several have bots. */
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  return (
    <h2 className="flex h-9 items-center gap-2 border-b border-nd-line bg-nd-hover px-5 text-nd-control font-medium text-nd-text max-md:px-3">
      <span className="min-w-0 truncate">{props.group?.name ?? gt`No group`}</span>
      <span className="font-normal text-nd-text-faint tabular-nums">{props.count}</span>
      {props.environmentId === null ? null : (
        <span className="ms-auto flex font-normal">
          <BotEnvironmentBadge environmentId={props.environmentId} />
        </span>
      )}
    </h2>
  );
}

/** Under "All", the space of the bots that follow. */
function SpaceTitle({ space }: { readonly space: ListedSpace }) {
  const label = useEnvironment(space.environmentId)?.label;
  return (
    <div className="flex items-center border-b border-nd-line pe-5 max-md:pe-3">
      <SpaceHeading space={space} className="h-11 min-w-0 flex-1 px-5 text-nd-text max-md:px-3" />
      {/* The first space of a machine has its name: once is enough. Several name theirs below. */}
      {label === undefined || label === space.name || space.parts.length > 1 ? null : (
        <BotEnvironmentBadge environmentId={space.environmentId} />
      )}
    </div>
  );
}

/** The team in the new design: one row per bot, by space, then by group. */
export function TeamPage() {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const { entries, loaded } = useEnvironmentBots();
  const machines = useBotLayouts();
  const view = useSpaceView();
  const layouts = teamLayouts(view, machines);
  const spaceServers = useEditableSpaceServers();
  const shells = useVisibleThreadShells();
  const projects = useProjects();
  const canCreate = useCanCreateBot();
  const disconnected = useDisconnectedEnvironments().length > 0;
  const save = useSaveBotLayout();
  const [tab, setTab] = useState<TeamTab>("all");
  const [chosen, setPlace] = useState<TeamPlace | null>(null);
  const [sort, setSort] = useLocalStorage(SORT_KEY, "order", Sort);
  const [naming, setNaming] = useState<GroupNaming | null>(null);
  const openRowMenu = useRowMenu(setNaming);
  const tabPanel = useTabPanel(tab);

  // The rows wait for the saved order too, so that they do not move once shown.
  const ready = loaded && layouts.every((entry) => entry.status !== "loading");
  // A group deleted from another device has nothing left to show.
  const place =
    chosen !== null &&
    layouts.some(
      (entry) =>
        entry.environmentId === chosen.environmentId &&
        entry.layout.groups.some((group) => group.id === chosen.groupId),
    )
      ? chosen
      : null;
  // Several spaces have their title, which says their machine.
  const spaceOf = ({ space }: TeamLayout) => space && spaceKey(spaceRefOf(space));
  const titled = new Set(layouts.map(spaceOf)).size > 1;
  const teams = layouts.map((team) => {
    const bots = new Map(
      entries.flatMap((entry) =>
        entry.environmentId === team.environmentId
          ? [[entry.bot.id as string, teamBot(shells, entry.environmentId, entry.bot)] as const]
          : [],
      ),
    );
    const everySection = teamSections(team.layout, bots);
    return {
      team,
      total: everySection.reduce((sum, section) => sum + section.bots.length, 0),
      sections: everySection.filter(
        ({ group }) =>
          place === null ||
          (place.environmentId === team.environmentId && place.groupId === group?.id),
      ),
    };
  });
  const shownTeams = teams.flatMap(({ team, sections }) => {
    const shownSections = sections.flatMap(({ group, bots }) => {
      const shown = sortTeamBots(
        bots.filter((entry) => isInTab(entry, tab)),
        sort,
        locale,
      );
      // An empty group stays in sight where a bot can be put in it.
      return shown.length === 0 && (group === null || tab !== "all") ? [] : [{ group, shown }];
    });
    // A title over nothing says nothing: the list of spaces names the empty ones.
    return shownSections.length === 0 ? [] : [{ team, shownSections }];
  });
  const total = teams.reduce((sum, team) => sum + team.total, 0);
  const inPlace = teams.flatMap(({ sections }) => sections.flatMap(({ bots }) => bots));
  const count = (of: TeamTab) =>
    ready ? inPlace.filter((entry) => isInTab(entry, of)).length : undefined;
  const change = (team: TeamLayout, layout: BotLayout) => {
    if (team.loaded) void save(team.environmentId, team.whole(layout));
  };
  const inOrder = sort === "order" && tab === "all";
  const newBot = (
    <>
      <PlusIcon aria-hidden />
      <span className="max-md:sr-only">{gt`New bot`}</span>
    </>
  );

  return (
    <SidebarInset {...workspaceAreaProps("bots", 1)} panels>
      <FrameList title={gt`The team`}>
        <TeamGroups
          layouts={layouts}
          total={ready ? total : null}
          place={place}
          onPlace={setPlace}
          onChange={change}
          onNaming={setNaming}
        />
      </FrameList>
      <FrameTopRow>
        <TabRow label={gt`Bots to show`} value={tab} onValueChange={setTab}>
          <RowTab value="all" count={count("all")} {...tabPanel.tab("all")}>
            {gt({ context: "every bot of the team" })`All`}
          </RowTab>
          <RowTab value="working" count={count("working")} {...tabPanel.tab("working")}>
            {gt({ context: "a bot's status, leads its last message" })`Working`}
          </RowTab>
          <RowTab value="waiting" count={count("waiting")} {...tabPanel.tab("waiting")}>
            {gt({ context: "a bot's status, leads its last message" })`Your turn`}
          </RowTab>
        </TabRow>
      </FrameTopRow>
      <FrameTools>
        <div className="flex h-full items-center gap-1" data-workspace-titlebar-controls>
          <SortMenu sort={sort} onSort={setSort} />
          {canCreate ? (
            <PageButton render={<Link to="/bots/new" />}>{newBot}</PageButton>
          ) : (
            <PageButton disabled>{newBot}</PageButton>
          )}
        </div>
      </FrameTools>
      <Panel className="flex-1">
        <div {...tabPanel.panel} className="min-h-0 flex-1 overflow-y-auto">
          {disconnected ? (
            <div className="flex flex-col gap-1 border-b border-nd-line px-5 py-2.5 max-md:px-3">
              <DisconnectedEnvironmentNotes className="text-nd-control text-nd-text-muted" />
            </div>
          ) : null}
          {!ready ? null : total === 0 ? (
            view.open === null || entries.length === 0 ? (
              <BotsEmptyState />
            ) : // Its machine away, it may have some.
            layouts.length === 0 ? null : (
              <EmptyState title={gt`No bot in ${{ space: view.open.name }} yet.`} />
            )
          ) : (
            shownTeams.map(({ team, shownSections }, index) => {
              const before = shownTeams[index - 1]?.team;
              const isNamed = team.isPart || (layouts.length > 1 && team.space === null);
              return (
                <BotLayoutDnd
                  key={team.key}
                  layout={team.layout}
                  disabled={!team.loaded || !inOrder}
                  onChange={(layout) => change(team, layout)}
                >
                  {/* One title for the bots of every machine in it. */}
                  {titled &&
                  team.space !== null &&
                  (before === undefined || spaceOf(before) !== spaceOf(team)) ? (
                    <SpaceTitle space={team.space} />
                  ) : null}
                  {shownSections.map(({ group, shown }) => (
                    <section
                      key={group?.id ?? UNGROUPED}
                      aria-label={group?.name ?? gt`No group`}
                      data-testid={`team-section-${group?.id ?? UNGROUPED}`}
                    >
                      {/* A team without groups is one plain list. */}
                      {group === null && team.layout.groups.length === 0 && !isNamed ? null : (
                        <SectionHeading
                          group={group}
                          count={shown.length}
                          environmentId={isNamed ? team.environmentId : null}
                        />
                      )}
                      <BotDropList
                        container={group?.id ?? UNGROUPED}
                        items={shown.map((entry) => entry.bot.id)}
                        as="ul"
                      >
                        {shown.length === 0 ? (
                          <li className="flex h-10.5 list-none items-center border-b border-nd-line px-5 text-nd-control text-nd-text-muted max-md:px-3">
                            {gt`No bot in this group yet. Drag one here, or right-click a bot.`}
                          </li>
                        ) : (
                          shown.map((entry) => (
                            <TeamRow
                              key={entry.bot.id}
                              environmentId={team.environmentId}
                              entry={entry}
                              projects={entry.bot.projects.flatMap(
                                (id) =>
                                  projects.find(
                                    (project) =>
                                      project.environmentId === team.environmentId &&
                                      project.id === id,
                                  ) ?? [],
                              )}

                              canDrag={team.loaded && inOrder}
                              onOpen={() =>
                                void navigate({
                                  to: "/bots/$environmentId/$botId/profile",
                                  params: {
                                    environmentId: team.environmentId,
                                    botId: entry.bot.id,
                                  },
                                })
                              }
                              onMenu={(position, source) =>
                                void openRowMenu({
                                  team,
                                  entry,
                                  canStep: inOrder,
                                  position,
                                  source,
                                  onChange: (layout) => change(team, layout),
                                  canChangeSpace: spaceServers.includes(team.environmentId),
                                })
                              }
                            />
                          ))
                        )}
                      </BotDropList>
                    </section>
                  ))}
                </BotLayoutDnd>
              );
            })
          )}
          {ready && inPlace.length > 0 && count(tab) === 0 ? (
            <p className="px-5 py-10 text-center text-nd-text-muted">
              {tab === "working"
                ? gt`No bot is working right now.`
                : gt`No bot is waiting for you.`}
            </p>
          ) : null}
        </div>
      </Panel>
      <TeamGroupDialog
        naming={naming}
        layouts={layouts}
        onChange={change}
        onClose={() => setNaming(null)}
      />
    </SidebarInset>
  );
}
