import {
  type BotThread,
  botRoster,
  botsWaitedOn,
  isWaiting,
  summarizeBotThreads,
  taskStatusThread,
} from "@yunoo/client-runtime/state/botStatus";
import { addBotGroup, moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import { scopeThreadRef, scopedThreadKey } from "@yunoo/client-runtime/environment";
import { settlePromise } from "@yunoo/client-runtime/state/runtime";
import { spaceKey, spaceRefOf, wholeBotLayout } from "@yunoo/client-runtime/state/open-space";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { hasUnseenCompletion } from "@yunoo/client-runtime/state/thread-status";
import {
  BotGroupId,
  type BotId,
  type BotLayout,
  type ContextMenuSource,
  type EnvironmentId,
  ProjectId,
  type ScopedThreadRef,
} from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { cloneElement, type KeyboardEvent, useRef, useState } from "react";

import { botGroupKey, useBotListStore } from "~/botListStore";
import { useDelayedStatus } from "~/hooks/useDelayedStatus";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useStartBotThread } from "~/hooks/useStartBotThread";
import { cn, randomUUID } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import {
  botEnvironment,
  useBotCreation,
  useBotMail,
  useCanCreateBot,
  useSaveBotLayout,
} from "~/state/bots";
import { useBotDraftStore } from "~/state/botDraft";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { type SpaceBots, useEditableSpaceServers, useIsSpaceAway } from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { useUiStateStore } from "~/uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { BotEnvironmentBadge } from "../bots/BotEnvironment";
import { BotGroupNameDialog } from "../bots/BotGroupNameDialog";
import { BotDropList, BotLayoutDnd, UNGROUPED } from "../bots/BotLayoutDnd";
import { FreeSpot } from "../bots/BotsEmptyState";
import { hasSeveralEnvironments } from "../bots/botAddress.logic";
import {
  BotThreadActionsContext,
  type BotThreadActions,
  BotThreadButton,
} from "../sidebar/SidebarBotsSection";
import {
  SidebarRowsSkeleton,
  SLOW_ANSWER_MS,
  UnansweredLines,
} from "../sidebar/SidebarRowsSkeleton";
import { SidebarThreadBotFace } from "../sidebar/SidebarThreadBot";
import { sidebarBotRowKey } from "../sidebar/botProjectScope.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar, useSidebarMobile } from "../ui/sidebar";
import { BotBarRow } from "./BotBarRow";
import { stepBotInLayout } from "./botBar.logic";
import { FlatDraftFace } from "./FlatFace";
import { SpaceIcon } from "./spaces/SpaceIcon";
import { useChangeSpaceItem } from "./spaces/useSpaceActions";

const PROJECT_ITEM = "project:";
const GROUP_ITEM = "group:";

/** What the bar shows and does, from the sidebar that owns the shortcuts and the threads. */
export interface BotBarListProps {
  /** The bots of the open space. The shortcuts that open them count the same ones. */
  readonly bots: SpaceBots;
  /** The pinned threads, a bot's or not, listed above the bots in pin order. */
  readonly pinned: ReadonlyArray<BotThread>;
  readonly threadActions: BotThreadActions;
  /** The row key of the bot whose chat or page is open. */
  readonly selectedBotKey: string | null;
  /** The thread that is open: its bot is marked too. */
  readonly routeThreadRef: ScopedThreadRef | null;
  /** The shortcuts that open the bots, by row key, while their modifier is held. */
  readonly jumpLabelByBotKey: ReadonlyMap<string, string> | null;
  readonly onOpenBot: (environmentId: EnvironmentId, botId: BotId) => void;
  readonly onOpenThread: (threadRef: ScopedThreadRef) => void;
}

/** Whether the bar is folded to its faces. A small window opens it whole. */
function useCompactBar() {
  const { state, isMobile } = useSidebar();
  return state === "collapsed" && !isMobile;
}

/** Up, Down, Home and End walk the rows; Tab does too. */
function moveFocusAmongRows(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return;
  }
  const rows = [
    ...event.currentTarget.querySelectorAll<HTMLElement>("button[data-bot-row]:not(:disabled)"),
  ];
  const from = rows.findIndex((row) => row === event.target);
  if (from === -1) return;
  const to =
    event.key === "ArrowUp"
      ? from - 1
      : event.key === "ArrowDown"
        ? from + 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? rows.length - 1
            : null;
  if (to === null) return;
  event.preventDefault();
  rows[to]?.focus();
}

/** The right-click menu of a bot: its page, a new thread, its projects, its group, its space, its settings. */
function useBotMenu(input: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<ShownBot>;
  readonly layout: BotLayout;
  readonly live: boolean;
  /** This device may change the spaces of the environment. */
  readonly canChangeSpace: boolean;
  readonly onChange: (layout: BotLayout) => void;
  readonly onNewGroup: (botId: BotId) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const projects = useProjects();
  const updateBot = useAtomCommand(botEnvironment.update);
  const { start } = useStartBotThread();
  const changeSpace = useChangeSpaceItem();
  const { environmentId, layout } = input;
  // Reads the layout when called: it may have changed while the menu was open.
  const moveTo = useStableCallback((botId: BotId, groupId: BotGroupId | null) =>
    input.onChange(moveBotInLayout(layout, botId, groupId, Number.POSITIVE_INFINITY)),
  );
  return useStableCallback(
    async (
      _environmentId: EnvironmentId,
      botId: BotId,
      position: { readonly x: number; readonly y: number },
      source: ContextMenuSource,
    ) => {
      const api = readLocalApi();
      const bot = input.bots.find((entry) => entry.id === botId);
      if (!api || bot === undefined) return;
      const groupId = layout.groups.find((group) => group.botIds.includes(botId))?.id ?? null;
      const choices = projects.filter(
        (project) =>
          project.environmentId === environmentId &&
          project.archivedAt == null &&
          !project.isScratch,
      );
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          [
            { id: "page", label: gt`${{ name: bot.name }}'s page`, icon: "user" },
            { id: "new-thread", label: gt`New thread with ${{ name: bot.name }}`, icon: "plus" },
            // Without the server's own list, a change would start from an older one.
            ...(input.live && choices.length > 0
              ? [
                  {
                    id: "projects",
                    label: gt`Projects`,
                    icon: "folder",
                    children: choices.map((project) => ({
                      id: `${PROJECT_ITEM}${project.id}`,
                      label: project.title,
                      checked: bot.projects.includes(project.id),
                    })),
                  },
                ]
              : []),
            ...(input.live
              ? [
                  {
                    id: "move-to-group",
                    label: gt`Move to group`,
                    icon: "layers",
                    children: [
                      ...layout.groups.map((group) => ({
                        id: `${GROUP_ITEM}${group.id}`,
                        label: group.name,
                        checked: group.id === groupId,
                      })),
                      { id: "no-group", label: gt`No group`, checked: groupId === null },
                      { id: "new-group", label: gt`New group…`, separatorBefore: true },
                    ],
                  },
                ]
              : []),
            ...(input.canChangeSpace ? [changeSpace.item(environmentId, botId)] : []),
            {
              id: "settings",
              label: gt({ context: "opens the settings of one bot" })`Bot settings`,
              icon: "sliders",
            },
          ],
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      const choice = clicked.value;
      if (changeSpace.choose(environmentId, bot, choice)) return;
      const params = { environmentId, botId };
      const goTo = (move: Promise<void>) => {
        if (isMobile) setOpenMobile(false);
        void move;
      };
      if (choice === "page") {
        goTo(navigate({ to: "/bots/$environmentId/$botId/profile", params }));
      } else if (choice === "settings") {
        goTo(navigate({ to: "/settings/bots/$environmentId/$botId", params }));
      } else if (choice === "new-thread") {
        goTo(start({ environmentId, bot }));
      } else if (choice === "new-group") {
        input.onNewGroup(botId);
      } else if (choice === "no-group") {
        moveTo(botId, null);
      } else if (choice.startsWith(GROUP_ITEM)) {
        const target = BotGroupId.make(choice.slice(GROUP_ITEM.length));
        if (target !== groupId) moveTo(botId, target);
      } else if (choice.startsWith(PROJECT_ITEM)) {
        const projectId = ProjectId.make(choice.slice(PROJECT_ITEM.length));
        void updateBot({
          environmentId,
          input: {
            id: botId,
            ...(bot.projects.includes(projectId)
              ? { removeProjects: [projectId] }
              : { addProjects: [projectId] }),
          },
        });
      }
    },
  );
}

/** The bots of one space: the ungrouped first, then each group, which folds away. */
function SpaceBotList(props: {
  readonly list: SpaceBots["lists"][number];
  readonly bots: ReadonlyArray<ShownBot>;
  /** Under "All", the name of the space over its bots. */
  readonly titled: boolean;
  /** No server that holds the space is connected. */
  readonly away: boolean;
  readonly canChangeSpace: boolean;
  readonly showEnvironment: boolean;
  readonly compact: boolean;
  readonly selectedBotKey: string | null;
  readonly routeThreadRef: ScopedThreadRef | null;
  readonly jumpLabelByBotKey: ReadonlyMap<string, string> | null;
  readonly onOpenBot: BotBarListProps["onOpenBot"];
}) {
  const gt = useGT();
  const { environmentId, layout, live, away } = props.list;
  const { compact, routeThreadRef } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const roster = botRoster(useVisibleThreadShells(), environmentId);
  const mail = useBotMail(environmentId);
  const visitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);
  const collapsedGroups = useBotListStore((state) => state.collapsedGroups);
  const toggleGroup = useBotListStore((state) => state.toggleGroup);
  const save = useSaveBotLayout();
  const [naming, setNaming] = useState<BotId | null>(null);
  const [moved, setMoved] = useState("");
  const byId = new Map(props.bots.map((bot) => [bot.id, bot]));
  const isFolded = (groupId: BotGroupId) =>
    collapsedGroups.includes(botGroupKey(environmentId, groupId));
  const change = (next: BotLayout) => {
    if (live) void save(environmentId, wholeBotLayout(props.list, next));
  };
  const openMenu = useBotMenu({
    environmentId,
    bots: props.bots,
    layout,
    live,
    canChangeSpace: props.canChangeSpace,
    onChange: change,
    onNewGroup: setNaming,
  });
  const openBot = useStableCallback(props.onOpenBot);
  const step = useStableCallback((_environmentId: EnvironmentId, botId: BotId, by: -1 | 1) => {
    const next = stepBotInLayout(layout, botId, by, isFolded);
    const bot = byId.get(botId);
    if (next === null || bot === undefined) return;
    change(next);
    const group = next.groups.find((entry) => entry.botIds.includes(botId));
    const ids = group?.botIds ?? next.ungrouped;
    const place = { name: bot.name, position: ids.indexOf(botId) + 1, count: ids.length };
    setMoved(
      group === undefined
        ? gt`${{ name: place.name }}: ${{ position: place.position }} of ${{ count: place.count }}`
        : gt`${{ name: place.name }}: ${{ position: place.position }} of ${{ count: place.count }} in ${{ group: group.name }}`,
    );
    // The row moved in the page, or to another list: the focus follows it.
    requestAnimationFrame(() => {
      rootRef.current
        ?.querySelector<HTMLElement>(`[data-bot-row="${CSS.escape(`${environmentId}:${botId}`)}"]`)
        ?.focus();
    });
  });
  const isUnread = (thread: BotThread) =>
    hasUnseenCompletion({
      latestRun: thread.latestRun,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        visitedAt[scopedThreadKey(scopeThreadRef(environmentId, thread.id))],
      ),
    });
  const waitsOnBot = (thread: BotThread) =>
    isWaiting(thread, botsWaitedOn(mail, props.bots, thread.id));
  const rows = (ids: ReadonlyArray<BotId>) =>
    ids.map((id) => {
      const bot = byId.get(id);
      if (bot === undefined) return null;
      const threads = roster.threadsOf(id);
      const main = threads.filter((thread) => thread.id === bot.mainThreadId);
      const tasks = roster.tasksOf(id, bot.mainThreadId);
      const { running, needsDecision } = summarizeBotThreads([
        ...main,
        ...tasks.map(taskStatusThread),
      ]);
      const open = [...main, ...tasks.flatMap((task) => (task.dimmed ? [] : [task.thread]))];
      const key = sidebarBotRowKey(environmentId, id);
      return (
        <BotBarRow
          key={id}
          environmentId={environmentId}
          bot={bot}
          threads={threads}
          decisions={needsDecision}
          running={running > 0}
          waits={
            mail.length > 0 && [...open, ...tasks.flatMap((task) => task.children)].some(waitsOnBot)
          }
          unread={open.some(isUnread)}
          selected={
            props.selectedBotKey === null
              ? routeThreadRef?.environmentId === environmentId &&
                threads.some((thread) => thread.id === routeThreadRef.threadId)
              : props.selectedBotKey === key
          }
          jumpLabel={props.jumpLabelByBotKey?.get(key) ?? null}
          showEnvironment={props.showEnvironment}
          away={away}
          canMove={live}
          compact={compact}
          onOpen={openBot}
          onMenu={openMenu}
          onStep={step}
        />
      );
    });
  return (
    <div ref={rootRef} className="flex flex-col">
      {!props.titled ? null : compact ? (
        <div aria-hidden className="mx-2 my-2 h-px bg-nd-line first:hidden" />
      ) : (
        <h2
          data-testid={`bot-bar-space-${props.list.space.id}`}
          className={cn(
            "flex items-center gap-2 px-2.5 pt-3.5 pb-1.5 text-xs font-medium text-nd-text-muted",
            props.away && "opacity-50 grayscale",
          )}
        >
          <SpaceIcon space={props.list.space} size={16} />
          <span className="min-w-0 truncate">{props.list.space.name}</span>
        </h2>
      )}
      <BotLayoutDnd layout={layout} disabled={!live} onChange={change}>
        <BotDropList
          container={UNGROUPED}
          items={layout.ungrouped}
          as="ul"
          className="flex flex-col gap-0.5"
        >
          {rows(layout.ungrouped)}
        </BotDropList>
        {layout.groups.map((group) => {
          const folded = isFolded(group.id);
          return (
            <div key={group.id} data-testid={`bot-bar-group-${group.id}`}>
              {compact ? (
                // No room for the title: a line sets the group apart, and its faces stay in reach.
                <div aria-hidden className="mx-2 my-2 h-px bg-nd-line" />
              ) : (
                <button
                  type="button"
                  aria-expanded={!folded}
                  onClick={() => toggleGroup(botGroupKey(environmentId, group.id))}
                  className="group/title flex w-full cursor-pointer items-center gap-1.5 rounded-nd-control px-2.5 pt-3.5 pb-1.5 text-left text-xs text-nd-text-faint outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span className="min-w-0 truncate">{group.name}</span>
                  {props.showEnvironment ? (
                    <BotEnvironmentBadge environmentId={environmentId} />
                  ) : null}
                  <ChevronDownIcon
                    aria-hidden
                    className={cn(
                      "size-3 shrink-0",
                      folded
                        ? "-rotate-90"
                        : "opacity-0 group-hover/title:opacity-100 group-focus-visible/title:opacity-100",
                    )}
                  />
                  {folded ? (
                    <span className="ms-auto tabular-nums">{group.botIds.length}</span>
                  ) : null}
                </button>
              )}
              {folded && !compact ? null : (
                <BotDropList
                  container={group.id}
                  items={group.botIds}
                  as="ul"
                  className="flex min-h-1 flex-col gap-0.5"
                >
                  {rows(group.botIds)}
                </BotDropList>
              )}
            </div>
          );
        })}
      </BotLayoutDnd>
      <span role="status" className="sr-only">
        {moved}
      </span>
      <BotGroupNameDialog
        open={naming === null ? null : { title: gt`New group`, name: "" }}
        onClose={() => setNaming(null)}
        onSubmit={(name) => {
          if (naming === null) return;
          const id = BotGroupId.make(randomUUID());
          change(
            moveBotInLayout(addBotGroup(layout, id, name), naming, id, Number.POSITIVE_INFINITY),
          );
        }}
      />
    </div>
  );
}

const waitsOnNobody = (): ReadonlyArray<ShownBot> => [];

/** The bot bar: one row per bot, in the owner's order and groups, for every connected machine. */
export function BotBarList(props: BotBarListProps) {
  const gt = useGT();
  const compact = useCompactBar();
  const { entries, lists, waiting, unanswered, notes, nobody } = props.bots;
  const draft = useBotDraftStore((state) => state.draft);
  const creation = useBotCreation(draft?.environmentId ?? null);
  const slow =
    useDelayedStatus("sidebar-bots", unanswered.length > 0 || null, SLOW_ANSWER_MS) !== null;
  const showEnvironment = hasSeveralEnvironments(entries);
  const spaceServers = useEditableSpaceServers();
  const isSpaceAway = useIsSpaceAway();
  const keyOf = (list: (typeof lists)[number]) => spaceKey(spaceRefOf(list.space));
  const titled = new Set(lists.map(keyOf)).size > 1;
  // A title over nothing says nothing: the list of spaces names the empty ones.
  const shownLists =
    lists.length > 1
      ? lists.filter(({ layout }) => layout.ungrouped.length > 0 || layout.groups.length > 0)
      : lists;
  return (
    <section
      aria-label={gt`Bots`}
      data-testid="bot-bar"
      data-compact={compact ? "" : undefined}
      className="flex flex-col"
      onKeyDown={moveFocusAmongRows}
    >
      {props.pinned.length === 0 || compact ? null : (
        <BotThreadActionsContext value={props.threadActions}>
          <h2 className="px-2.5 pt-1.5 pb-1.5 text-xs text-nd-text-faint">{gt`Pinned`}</h2>
          <ul data-testid="bot-bar-pinned" className="mb-2 flex flex-col gap-0.5">
            {props.pinned.map((thread) => (
              <li key={`${thread.environmentId}:${thread.id}`} className="list-none">
                <BotThreadButton
                  thread={thread}
                  status={thread}
                  waitedOn={waitsOnNobody}
                  testId={`bot-bar-pinned-${thread.id}`}
                  trailing={
                    thread.source.botId === undefined ? undefined : (
                      <SidebarThreadBotFace
                        environmentId={thread.environmentId}
                        botId={thread.source.botId}
                      />
                    )
                  }
                  onOpenThread={props.onOpenThread}
                />
              </li>
            ))}
          </ul>
        </BotThreadActionsContext>
      )}
      {draft === null ? null : (
        <div
          data-testid="bot-bar-draft"
          className={cn(
            "flex items-center gap-2.5",
            compact ? "h-12.5 justify-center" : "h-14.5 ps-3 pe-2.5",
          )}
        >
          <FlatDraftFace draft={draft} mood="idle" size={36} />
          <span className={cn("flex min-w-0 flex-col gap-px", compact && "sr-only")}>
            <span className="truncate text-sm leading-5 font-semibold">
              {draft.name.trim() === "" ? gt`New bot` : draft.name.trim()}
            </span>
            <span className="truncate text-xs text-nd-text-muted">
              {creation.showEnvironment && creation.environmentLabel !== null
                ? creation.environmentLabel
                : gt`draft`}
            </span>
          </span>
        </div>
      )}
      {nobody && draft === null ? (
        <div className={cn("flex items-center gap-2.5 px-2.5 py-2", compact && "justify-center")}>
          <FreeSpot size={24} className="shrink-0 text-nd-text-muted" />
          <span className={cn("text-xs text-nd-text-muted", compact && "sr-only")}>
            {gt`Nobody here`}
          </span>
        </div>
      ) : null}
      {shownLists.map((list, index) => (
        <SpaceBotList
          key={`${keyOf(list)}:${list.environmentId}`}
          list={list}
          // One title for the bots of every server in it.
          titled={titled && (index === 0 || keyOf(shownLists[index - 1]!) !== keyOf(list))}
          away={isSpaceAway(list.space)}
          canChangeSpace={spaceServers.includes(list.environmentId)}
          bots={entries
            .filter((entry) => entry.environmentId === list.environmentId)
            .map((entry) => entry.bot)}
          showEnvironment={showEnvironment}
          compact={compact}
          selectedBotKey={props.selectedBotKey}
          routeThreadRef={props.routeThreadRef}
          jumpLabelByBotKey={props.jumpLabelByBotKey}
          onOpenBot={props.onOpenBot}
        />
      ))}
      {waiting.length === 0 || slow ? null : (
        <SidebarRowsSkeleton
          testId="bot-bar-loading"
          rowClassName={compact ? "h-12.5" : "h-14.5"}
          count={entries.length === 0 ? 4 : 1}
          faces
        />
      )}
      {compact || (notes.length === 0 && !(slow && unanswered.length > 0)) ? null : (
        <div
          role="status"
          data-testid="bot-bar-notes"
          className="flex flex-col gap-1 px-2.5 py-2 text-xs text-nd-text-muted"
        >
          {notes.map(({ key, label, kind }) => (
            <p key={key}>
              {kind === "failed"
                ? gt`Could not load the bots of ${{ label }}.`
                : kind === "away"
                  ? gt`${{ label }} is disconnected. These are its last known bots.`
                  : gt`${{ label }} is disconnected. Its bots are hidden until it reconnects.`}
            </p>
          ))}
          {slow ? <UnansweredLines environments={unanswered} /> : null}
        </div>
      )}
    </section>
  );
}

/** The bar's last row, under the machine's alerts: starts a bot. */
export function NewBotRow() {
  const gt = useGT();
  const navigate = useNavigate();
  const canCreate = useCanCreateBot();
  const compact = useCompactBar();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const button = (
    <button
      type="button"
      data-testid="bot-bar-new-bot"
      disabled={!canCreate}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        void navigate({ to: "/bots/new" });
      }}
      className={cn(
        "flex h-8.5 w-full cursor-pointer items-center gap-2.5 rounded-nd-row border border-transparent px-2.5 text-nd-body text-nd-text-muted outline-none hover:bg-nd-hover hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-50",
        compact && "justify-center px-0",
      )}
    />
  );
  const content = (
    <>
      <PlusIcon aria-hidden className="size-4 shrink-0" />
      <span className={compact ? "sr-only" : undefined}>{gt`New bot`}</span>
    </>
  );
  return (
    <div
      className={cn(
        "shrink-0 px-(--sidebar-content-inset) pb-(--sidebar-content-inset)",
        compact && "px-1.5 pt-1",
      )}
    >
      {compact ? (
        <SharedTooltipTrigger render={button} label={gt`New bot`} side="right">
          {content}
        </SharedTooltipTrigger>
      ) : (
        cloneElement(button, undefined, content)
      )}
    </div>
  );
}
