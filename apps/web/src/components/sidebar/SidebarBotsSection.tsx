import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { matchAccessory } from "@yunoo/shared/botAccessory";
import { part, plural, useGT } from "gt-react";
import { ChevronDownIcon, CornerDownRightIcon, GripVerticalIcon, PlusIcon } from "lucide-react";
import {
  createContext,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  use,
  useState,
} from "react";
import { addBotGroup, moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import { settlePromise } from "@yunoo/client-runtime/state/runtime";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import {
  BotGroupId,
  type BotId,
  type BotLayout,
  type ContextMenuSource,
  type EnvironmentId,
  type ScopedThreadRef,
  type ThreadGroup,
} from "@yunoo/contracts";
import { scopeThreadRef, scopedThreadKey } from "@yunoo/client-runtime/environment";
import { hasUnseenCompletion } from "@yunoo/client-runtime/state/thread-status";

import {
  botFoldKey,
  botGroupKey,
  botTaskKey,
  botThreadGroupKey,
  useBotListStore,
} from "~/botListStore";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { cn, randomUUID } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import {
  useBotCreation,
  useBotMail,
  useCanCreateBot,
  botEnvironment,
  useSaveBotLayout,
  useSidebarBots,
} from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import { useBotDraftStore } from "~/state/botDraft";
import { useVisibleThreadShells } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";
import { useDelayedStatus } from "~/hooks/useDelayedStatus";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { ThreadDot, useThreadDot } from "../ThreadDot";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { BotAvatar } from "../bots/BotAvatar";
import { BotEnvironmentBadge } from "../bots/BotEnvironment";
import { hasSeveralEnvironments } from "../bots/botAddress.logic";
import { BotGroupNameDialog } from "../bots/BotGroupNameDialog";
import { BotDropList, BotLayoutDnd, UNGROUPED } from "../bots/BotLayoutDnd";
import { FreeSpot } from "../bots/BotsEmptyState";
import { BadgedPicture, Bouille } from "../bots/Bouille";
import {
  type BotMood,
  type BotThread,
  type BotTask,
  type BotTaskGroup,
  botLine,
  botLineMessage,
  botTasks,
  botThreads,
  botsWaitedOn,
  formatBotTime,
  groupBotTasks,
  isTaskOngoing,
  isWaiting,
  latestBotMessage,
  needsDecision as threadNeedsDecision,
  summarizeBotThreads,
  taskDotThread,
  taskStatusThread,
} from "@yunoo/client-runtime/state/botStatus";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarRowsSkeleton, SLOW_ANSWER_MS, UnansweredLines } from "./SidebarRowsSkeleton";
import { SidebarThreadBotFace } from "./SidebarThreadBot";
import { JumpHintBadge, ThreadRenameInput } from "./SidebarThreadRow";
import { useBotMood } from "./useBotMood";
import {
  type BotProjectScope,
  isBotInScope,
  scopeProjectIds,
  threadsInScope,
  sidebarBotRowKey,
  visibleBotIds,
  visibleGroups,
} from "./botProjectScope.logic";

/** What a bot thread row borrows from the thread list: its right-click menu and its rename in place. */
export interface BotThreadActions {
  onContextMenu: (
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  /** The menu of a group's heading, for the bot whose threads it holds. */
  onGroupContextMenu: (
    target: {
      readonly group: ThreadGroup;
      readonly bot: { readonly environmentId: EnvironmentId; readonly id: BotId };
      /** The threads under the heading. */
      readonly threads: ReadonlyArray<BotThread>;
    },
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
  /** The thread being renamed from a bot row, if any. */
  renamingThreadKey: string | null;
  renamingTitle: string;
  onRenameTitleChange: (title: string) => void;
  onCommitRename: (threadRef: ScopedThreadRef, title: string) => void;
  onCancelRename: () => void;
  /** The thread's project as the thread list shows it; null for a thread with no project. */
  projectOf: (thread: BotThread) => BotThreadProject | null;
}

/** A thread's project, found the way the thread list finds it: its icon and its full name. */
export interface BotThreadProject {
  readonly project: ProjectFaviconProject;
  readonly fallbacks: ReadonlyArray<ProjectFaviconProject>;
  readonly name: string;
}
const BotThreadActionsContext = createContext<BotThreadActions | null>(null);

function BotThreadButton(props: {
  thread: BotThread;
  /** The thread whose status the row shows: a folded parent shows its most urgent subagent's. */
  status: BotThread;
  waitedOn: (thread: BotThread) => ReadonlyArray<ShownBot>;
  orphanOf?: { readonly parentTitle: string | null } | null;
  dimmed?: boolean;
  /** Shown at the end of the row, such as the face of the bot a pinned thread belongs to. */
  trailing?: ReactNode;
  testId?: string;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const actions = use(BotThreadActionsContext);
  const { thread, status } = props;
  const waited = props.waitedOn(status);
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const dot = useThreadDot(status);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  const isUnread = hasUnseenCompletion({
    latestRun: thread.latestRun,
    lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt),
  });
  if (actions !== null && actions.renamingThreadKey === scopedThreadKey(threadRef)) {
    return (
      <div className="flex min-h-7 w-full items-center gap-2 rounded-md px-2 py-0.5 text-sm">
        <ThreadDot {...dot} />
        <ThreadRenameInput
          title={actions.renamingTitle}
          onTitleChange={actions.onRenameTitleChange}
          onCommit={() => actions.onCommitRename(threadRef, actions.renamingTitle)}
          onCancel={actions.onCancelRename}
          className="-mx-1"
        />
      </div>
    );
  }
  const project = actions?.projectOf(thread) ?? null;
  const waits = isWaiting(status, waited);
  // One tooltip per row, on hover and keyboard focus: the state, the project, then whom the thread
  // waits on.
  const tooltip = [
    dot.label,
    ...(project === null ? [] : [project.name]),
    ...(waits ? waited.map((bot) => gt`Waiting on ${{ names: bot.name }}`) : []),
  ].join("\n");
  const button = (
    <button
      type="button"
      data-testid={props.testId ?? `sidebar-bot-thread-${thread.id}`}
      onClick={() => props.onOpenThread(threadRef)}
      onKeyDown={openContextMenuFromKeyboard}
      onContextMenu={
        actions === null
          ? undefined
          : (event) => {
              event.preventDefault();
              actions.onContextMenu(
                threadRef,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }
      }
      className={cn(
        "flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-0.5 text-left text-sm text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        props.dimmed === true && "opacity-60",
      )}
    />
  );
  const content = (
    <>
      <ThreadDot {...dot} />{" "}
      <span className="flex min-w-0 flex-col">
        <span className={cn("truncate", isUnread && "font-semibold")}>{thread.title}</span>
        {props.orphanOf == null ? null : (
          <span
            data-testid={`sidebar-bot-thread-orphan-${thread.id}`}
            className="flex min-w-0 items-center gap-1 text-xs text-sidebar-muted-foreground"
          >
            <CornerDownRightIcon aria-hidden className="size-3 shrink-0" />
            {/* A flex row ellipsizes no bare text: the label needs its own box. */}
            <span className="truncate">
              {props.orphanOf.parentTitle === null
                ? gt`Subagent`
                : gt`Subagent of ${{ title: props.orphanOf.parentTitle }}`}
            </span>
          </span>
        )}
      </span>{" "}
      {/* The row shows the dot alone; the tooltip and this text say the rest. */}
      {isUnread ? <span className="sr-only">{gt`Unread`} </span> : null}
      {waits ? (
        <span className="sr-only">
          {waited.map((bot) => gt`Waiting on ${{ names: bot.name }}`).join(", ")}{" "}
        </span>
      ) : null}
      {project === null && props.trailing === undefined ? null : (
        <span className="ms-auto flex shrink-0 items-center gap-1">
          {project === null ? null : (
            <span data-testid={`sidebar-bot-thread-project-${thread.id}`} className="flex shrink-0">
              {/* Hidden from screen readers in each of its forms: the name below says it. */}
              <ProjectFavicon
                project={project.project}
                fallbackProjects={project.fallbacks}
                className="size-4 shrink-0"
              />
              {/* Two projects can share initials: the name tells them apart to a screen reader. */}
              <span className="sr-only">{project.name}</span>
            </span>
          )}{" "}
          {props.trailing}
        </span>
      )}
    </>
  );
  return (
    <SharedTooltipTrigger
      render={button}
      label={tooltip}
      side="right"
      className="whitespace-pre-line"
    >
      {content}
    </SharedTooltipTrigger>
  );
}

/** A task and its subagents: folded unless one of them waits for you, or the user opened it. */
function BotTaskRow(props: {
  task: BotTask;
  waitedOn: (thread: BotThread) => ReadonlyArray<ShownBot>;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { thread, children, dimmed, orphan } = props.task;
  const key = botTaskKey(thread.environmentId, thread.id);
  const chosen = useBotListStore((state) => state.openTasks[key]);
  const setTaskOpen = useBotListStore((state) => state.setTaskOpen);
  const open = chosen ?? children.some(threadNeedsDecision);
  return (
    // A bot can list hundreds of tasks: the rows off screen skip their style and layout, as the
    // thread list's do. The hint is a one-line row; "auto" keeps a taller row's height once seen.
    <li className="list-none [content-visibility:auto] [contain-intrinsic-size:auto_--spacing(7)]">
      <div className="relative flex items-center">
        <div className="min-w-0 flex-1">
          <BotThreadButton
            thread={thread}
            status={open ? thread : taskDotThread(props.task)}
            waitedOn={props.waitedOn}
            orphanOf={orphan}
            dimmed={dimmed}
            onOpenThread={props.onOpenThread}
          />
        </div>
        {children.length === 0 ? null : (
          <button
            type="button"
            aria-expanded={open}
            aria-label={
              open
                ? gt`Hide the threads under ${{ title: thread.title }}`
                : gt`Show the threads under ${{ title: thread.title }}`
            }
            data-testid={`sidebar-bot-thread-toggle-${thread.id}`}
            onClick={() => setTaskOpen(key, !open)}
            className="flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-sm px-1 text-xs tabular-nums text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            {children.length}
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3 transition-transform", !open && "-rotate-90")}
            />
          </button>
        )}
      </div>
      {open && children.length > 0 ? (
        <ul className="relative ms-3 flex flex-col gap-px ps-2">
          {children.map((child, index) => (
            <li key={child.id} className="relative list-none">
              <span
                aria-hidden
                className="pointer-events-none absolute -start-2 -top-px bottom-0 w-2 text-sidebar-foreground opacity-20"
              >
                {index === children.length - 1 ? null : (
                  <span className="absolute inset-y-0 start-0 w-px bg-current" />
                )}
                <span className="absolute start-0 top-0 h-[calc(--spacing(3.5)+1px)] w-full rounded-es border-s border-b border-current" />
              </span>
              <BotThreadButton
                thread={child}
                status={child}
                waitedOn={props.waitedOn}
                onOpenThread={props.onOpenThread}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** The dot of a thread that calls for the user from inside a folded group. */
function CallDot(props: { thread: BotThread }) {
  return <ThreadDot {...useThreadDot(props.thread)} />;
}

/** A thread group of a bot: its heading, and all its threads while it is open. */
function BotThreadGroup(props: {
  environmentId: EnvironmentId;
  botId: BotId;
  tasks: BotTaskGroup;
  waitedOn: (thread: BotThread) => ReadonlyArray<ShownBot>;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const actions = use(BotThreadActionsContext);
  const { group, tasks, doneCount, finished, calls } = props.tasks;
  const key = botThreadGroupKey(props.environmentId, props.botId, group.id);
  const open = useBotListStore((state) => state.openThreadGroups[key]) ?? !finished;
  const setOpen = useBotListStore((state) => state.setThreadGroupOpen);
  const count = tasks.length;
  const progress = gt`${plural(
    { count },
    {
      one: part`${{ done: doneCount }} of ${{ count }} thread done`,
      other: part`${{ done: doneCount }} of ${{ count }} threads done`,
    },
  )}`;
  const heading = (
    <button
      type="button"
      aria-expanded={open}
      data-testid={`sidebar-bot-thread-group-${group.id}`}
      onClick={() => setOpen(key, !open)}
      onKeyDown={openContextMenuFromKeyboard}
      onContextMenu={
        actions === null
          ? undefined
          : (event) => {
              event.preventDefault();
              actions.onGroupContextMenu(
                {
                  group,
                  bot: { environmentId: props.environmentId, id: props.botId },
                  threads: tasks.map((task) => task.thread),
                },
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }
      }
      className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
    />
  );
  return (
    <li className="mt-1 list-none">
      <SharedTooltipTrigger
        render={heading}
        label={`${group.name}\n${progress}`}
        side="right"
        className="whitespace-pre-line"
      >
        {/* As wide as a thread's dot, so the name lines up with the titles below. */}
        <span aria-hidden className="flex w-3.5 shrink-0 justify-center">
          <ChevronDownIcon className={cn("size-3 transition-transform", !open && "-rotate-90")} />
        </span>
        <span className="min-w-0 truncate">{group.name}</span>{" "}
        <span className="ms-auto flex shrink-0 items-center gap-1.5 tabular-nums">
          {open
            ? null
            : calls.map((thread) => (
                <CallDot key={`${thread.environmentId}:${thread.id}`} thread={thread} />
              ))}{" "}
          <span aria-hidden>
            {gt({
              context: "how many threads of a group are done",
            })`${{ done: doneCount }} of ${{ count }}`}
          </span>
          <span className="sr-only">{progress}</span>
        </span>
      </SharedTooltipTrigger>
      {open ? (
        <ul className="flex flex-col gap-px">
          {tasks.map((task) => (
            <BotTaskRow
              key={task.thread.id}
              task={task}
              waitedOn={props.waitedOn}
              onOpenThread={props.onOpenThread}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** A bot row's first line: the name, a slot right after it, and the time or shortcut at the end. */
function BotRowTopLine(props: {
  name: string;
  trailing: ReactNode;
  slot: ReactNode;
  /** The unseen copy that only places the slot: its text is not read twice. */
  ghost?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span aria-hidden={props.ghost} className="min-w-0 truncate text-sm font-semibold">
        {props.name}
      </span>{" "}
      {props.slot}
      {props.trailing === null ? null : (
        <span aria-hidden={props.ghost} className="ms-auto flex shrink-0 ps-1">
          {props.trailing}
        </span>
      )}
    </span>
  );
}

/** The colored state that leads a bot's second line; null for a bot at rest. */
function useBotLead(mood: BotMood) {
  const gt = useGT();
  switch (botLine({ mood, away: false })) {
    case "working":
      return {
        text: gt({ context: "a bot's status, leads its last message" })`Working`,
        className: "text-success-foreground",
      };
    case "waiting":
      return {
        text: gt({ context: "a bot's status, leads its last message" })`Your turn`,
        className: "text-warning-foreground",
      };
    case "error":
      return {
        text: gt({ context: "a bot's status, leads its last message" })`Error`,
        className: "text-destructive-foreground",
      };
    case "offline":
    case "rest":
      return null;
  }
}

function BotRow(props: {
  environmentId: EnvironmentId | null;
  bot: ShownBot;
  /** True when the bots span several environments: the row then names its own. */
  showEnvironment: boolean;
  /** The bot's tasks still in progress, subagents under their parent, workers beside it. */
  tasks: ReadonlyArray<BotTask>;
  /** The bot's main chat, which the row opens: its approvals and questions count on the row. */
  main: BotThread | undefined;
  /** All the bot's threads, settled ones too: a run that just ended still moves its face. */
  allThreads: ReadonlyArray<BotThread>;
  /** The bots of the same environment: the only ones this bot can write to. */
  team: ReadonlyArray<ShownBot>;
  /** The groups of the bot's environment, and the one the bot is in. */
  groups: ReadonlyArray<{ readonly id: BotGroupId; readonly name: string }>;
  groupId: BotGroupId | null;
  /** False until the server's own list and order are there: a gesture would start from older ones. */
  canEdit: boolean;
  /** The environment is disconnected: the row is only a memory of the bot, and opens nothing. */
  away: boolean;
  /** False while the list is filtered: a drop index would count the visible bots only. */
  canReorder: boolean;
  /** The chosen project's name, when the bot is listed under it: the menu can take the bot out. */
  removeFrom: string | null;
  onRemoveFromProject: () => void;
  /** Null takes the bot out of its group. */
  onMoveToGroup: (groupId: BotGroupId | null) => void;
  onNewGroup: () => void;
  onOpen: () => void;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
  /** The bot's chat is the page open. */
  selected: boolean;
  /** The shortcut that opens the bot, shown while its modifier is held; null otherwise. */
  jumpLabel: string | null;
}) {
  const gt = useGT();
  const { environmentId } = props;
  const [showDone, setShowDone] = useState(false);
  const foldKey = botFoldKey(props.environmentId, props.bot.id);
  const collapsed = useBotListStore((state) => state.collapsedBots.includes(foldKey));
  const toggleBot = useBotListStore((state) => state.toggleBot);
  const locale = useFormattingLocale();
  const nowMinute = useNowMinute();
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.bot.id,
    disabled: !props.canEdit || !props.canReorder,
  });
  const showMenu = async (position: { x: number; y: number }, source: ContextMenuSource) => {
    const api = readLocalApi();
    if (!api || !props.canEdit) return;
    const clicked = await settlePromise(() =>
      api.contextMenu.show(
        [
          ...(props.removeFrom === null
            ? []
            : [
                {
                  id: "remove-from-project",
                  label: gt`Remove from ${{ project: props.removeFrom }}`,
                },
              ]),
          {
            id: "move-to-group",
            label: gt`Move to group`,
            children: [
              ...props.groups.map((group) => ({
                id: `group:${group.id}`,
                label: group.name,
                checked: group.id === props.groupId,
              })),
              { id: "no-group", label: gt`No group`, checked: props.groupId === null },
              { id: "new-group", label: gt`New group…`, separatorBefore: true },
            ],
          },
        ],
        position,
        source,
      ),
    );
    if (clicked._tag === "Failure" || clicked.value === null) return;
    if (clicked.value === "remove-from-project") props.onRemoveFromProject();
    else if (clicked.value === "new-group") props.onNewGroup();
    else if (clicked.value === "no-group") props.onMoveToGroup(null);
    else if (clicked.value.startsWith("group:")) {
      props.onMoveToGroup(BotGroupId.make(clicked.value.slice("group:".length)));
    }
  };
  const handleContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    void showMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const mail = useBotMail(props.environmentId);
  const waitedOn = (thread: BotThread) => botsWaitedOn(mail, props.team, thread.id);
  const main = props.main === undefined ? [] : [props.main];
  const { running, needsDecision } = summarizeBotThreads([
    ...main,
    ...props.tasks.map(taskStatusThread),
  ]);
  const waiting = [
    ...main,
    ...props.tasks.flatMap((task) => [...(task.dimmed ? [] : [task.thread]), ...task.children]),
  ].some((thread) => isWaiting(thread, waitedOn(thread)));
  const mood = useBotMood(props.allThreads);
  const statusLabel =
    needsDecision > 0
      ? mood === "error"
        ? gt`Error, ${{ count: needsDecision }} waiting for you`
        : gt`${{ count: needsDecision }} waiting for you`
      : mood === "error"
        ? gt`Error`
        : running > 0
          ? gt`Working`
          : waiting
            ? gt`Waiting`
            : mood === "done"
              ? gt`Done`
              : gt`Idle`;
  const lead = useBotLead(mood);
  const latest = latestBotMessage(props.allThreads);
  const message = botLineMessage({
    message: latest?.text ?? null,
    role: props.bot.role,
    hasLead: lead !== null,
  });
  const lastActive = props.allThreads.reduce<string | null>(
    (newest, thread) => (newest === null || thread.updatedAt > newest ? thread.updatedAt : newest),
    latest?.at ?? null,
  );
  const time =
    lastActive === null
      ? ""
      : formatBotTime({
          at: lastActive,
          now: Date.parse(`${nowMinute}:00Z`),
          locale,
          yesterday: gt({ context: "the day before today, in a list" })`Yesterday`,
        });
  const waitsOnBot = (task: BotTask) =>
    isWaiting(taskStatusThread(task), waitedOn(taskStatusThread(task)));
  const { ungrouped, groups: threadGroups } = groupBotTasks(props.tasks, waitsOnBot);
  const ongoing = ungrouped.filter((task) => isTaskOngoing(task, waitsOnBot(task)));
  const done = ungrouped.filter((task) => !ongoing.includes(task));
  const trailing =
    props.jumpLabel !== null ? (
      <JumpHintBadge label={props.jumpLabel} />
    ) : time === "" ? null : (
      <span className="text-xs tabular-nums text-sidebar-muted-foreground">{time}</span>
    );
  return (
    <li
      ref={setNodeRef}
      {...listeners}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("list-none", isDragging && "relative z-10 rounded-md bg-sidebar shadow-md")}
      data-mood={mood}
    >
      <div className="group/bot relative flex items-center">
        {props.canEdit && props.canReorder ? (
          // The whole row drags; the grip only tells so on hover.
          <GripVerticalIcon
            aria-hidden
            data-testid={`sidebar-grip-${props.bot.id}`}
            className="pointer-events-none absolute start-0 size-3 text-sidebar-muted-foreground opacity-0 group-hover/bot:opacity-100"
          />
        ) : null}
        <button
          type="button"
          disabled={props.away}
          onClick={props.onOpen}
          onContextMenu={handleContextMenu}
          data-testid={`sidebar-bot-${props.bot.id}`}
          aria-current={props.selected ? "page" : undefined}
          className={cn(
            "flex h-15 w-full cursor-pointer items-center gap-2.5 rounded-lg ps-3 pe-2 text-left text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-50",
            props.selected
              ? "bg-sidebar-row-active light:ring-1 light:ring-inset light:ring-sidebar-border/70"
              : "group-hover/bot:bg-sidebar-row-hover",
          )}
        >
          <span role="img" aria-label={statusLabel} className="flex shrink-0">
            {props.bot.picture.kind === "yunoo" ? (
              <Bouille
                color={props.bot.picture.color}
                accessory={props.bot.picture.accessory}
                state={mood}
                size={36}
                count={needsDecision}
              />
            ) : (
              <BadgedPicture state={mood} size={36} count={needsDecision}>
                <BotAvatar
                  environmentId={props.environmentId}
                  bot={props.bot}
                  className="size-full bg-sidebar-muted-foreground/20"
                />
              </BadgedPicture>
            )}
          </span>{" "}
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <BotRowTopLine
              name={props.bot.name}
              trailing={trailing}
              // Room for the chevron, which sits over the row: a button cannot hold another.
              slot={
                props.tasks.length === 0 ? null : <span aria-hidden className="size-5 shrink-0" />
              }
            />{" "}
            <span className="flex min-w-0 items-center gap-1 text-xs text-sidebar-muted-foreground">
              {props.showEnvironment && props.environmentId !== null ? (
                <span className="flex shrink-0 text-xs">
                  <BotEnvironmentBadge environmentId={props.environmentId} />
                </span>
              ) : null}
              <span className="min-w-0 truncate">
                {lead === null ? null : (
                  // The face's label already says the state to a screen reader.
                  <span aria-hidden className={lead.className}>
                    {lead.text}
                  </span>
                )}
                {lead !== null && message !== "" ? <span aria-hidden> · </span> : null}
                {message}
              </span>
            </span>
          </span>
        </button>
        {props.tasks.length === 0 ? null : (
          // The same first line, unseen, puts the chevron right after the name.
          <span className="pointer-events-none invisible absolute inset-0 flex items-center gap-2.5 ps-3 pe-2">
            <span className="w-9 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <BotRowTopLine
                ghost
                name={props.bot.name}
                trailing={trailing}
                slot={
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    aria-label={
                      collapsed
                        ? gt`Show ${{ name: props.bot.name }}'s tasks`
                        : gt`Hide ${{ name: props.bot.name }}'s tasks`
                    }
                    data-testid={`sidebar-bot-fold-${props.bot.id}`}
                    onClick={() => toggleBot(foldKey)}
                    className="pointer-events-auto visible flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
                  >
                    <ChevronDownIcon
                      aria-hidden
                      className={cn("size-3.5 transition-transform", collapsed && "-rotate-90")}
                    />
                  </button>
                }
              />
              <span aria-hidden className="text-xs">
                {"\u00a0"}
              </span>
            </span>
          </span>
        )}
        {/* Says a new count once, as the old counter did: the text only changes with the count. */}
        <span role="status" className="sr-only">
          {needsDecision > 0
            ? gt`${{ name: props.bot.name }}: ${{ count: needsDecision }} waiting for you`
            : ""}
        </span>
      </div>
      {collapsed || props.tasks.length === 0 ? null : (
        <ul className="flex flex-col gap-px ps-11">
          {[...ongoing, ...(showDone ? done : [])].map((task) => (
            <BotTaskRow
              key={task.thread.id}
              task={task}
              waitedOn={waitedOn}
              onOpenThread={props.onOpenThread}
            />
          ))}
          {done.length === 0 ? null : (
            <li className="list-none">
              <button
                type="button"
                aria-expanded={showDone}
                data-testid={`sidebar-bot-done-${props.bot.id}`}
                onClick={() => setShowDone((value) => !value)}
                className="flex min-h-7 w-full cursor-pointer items-center rounded-md ps-7.5 pe-2 text-left text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
              >
                {showDone
                  ? gt`${plural(
                      { count: done.length },
                      {
                        one: part`Hide the ${{ count: done.length }} done thread`,
                        other: part`Hide the ${{ count: done.length }} done threads`,
                      },
                    )}`
                  : gt`${plural(
                      { count: done.length },
                      {
                        one: part`${{ count: done.length }} done thread`,
                        other: part`${{ count: done.length }} done threads`,
                      },
                    )}`}
              </button>
            </li>
          )}
          {environmentId === null
            ? null
            : threadGroups.map((tasks) => (
                <BotThreadGroup
                  key={tasks.group.id}
                  environmentId={environmentId}
                  botId={props.bot.id}
                  tasks={tasks}
                  waitedOn={waitedOn}
                  onOpenThread={props.onOpenThread}
                />
              ))}
        </ul>
      )}
    </li>
  );
}

/** The bots of one environment: the ungrouped first, then each group, which folds away. */
function EnvironmentBotList(props: {
  environmentId: EnvironmentId;
  layout: BotLayout;
  live: boolean;
  away: boolean;
  bots: ReadonlyArray<ShownBot>;
  showEnvironment: boolean;
  /** The project the list is scoped to, or null for all of them. */
  scope: BotProjectScope | null;
  onOpenBot: (environmentId: EnvironmentId, bot: ShownBot) => void;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
  selectedBotKey: string | null;
  jumpLabelByBotKey: ReadonlyMap<string, string> | null;
}) {
  const gt = useGT();
  const { environmentId, layout, live } = props;
  const shells = useVisibleThreadShells();
  const threads = threadsInScope(shells, props.scope);
  const save = useSaveBotLayout();
  const collapsedGroups = useBotListStore((state) => state.collapsedGroups);
  const toggleGroup = useBotListStore((state) => state.toggleGroup);
  const [naming, setNaming] = useState<BotId | null>(null);
  const byId = new Map(props.bots.map((bot) => [bot.id, bot]));
  const scope = props.scope;
  const visible = visibleBotIds(
    props.bots.map((bot) => ({ environmentId, bot })),
    scope,
  );
  const update = useAtomCommand(botEnvironment.update);
  const scopeIds = scope === null ? [] : scopeProjectIds(scope, environmentId);
  const change = (next: BotLayout) => {
    if (live) void save(environmentId, next);
  };
  const shown = (ids: ReadonlyArray<BotId>) =>
    visible === null ? ids : ids.filter((id) => visible.has(id));
  const rows = (ids: ReadonlyArray<BotId>, groupId: BotGroupId | null) =>
    shown(ids).map((id) => {
      const bot = byId.get(id);
      if (bot === undefined) return null;
      const tasks = botTasks(threads, environmentId, bot.id, bot.mainThreadId, {
        settledInGroups: true,
      });
      // Whatever project is chosen: the chat is in none.
      const main = shells.find(
        (thread) =>
          thread.environmentId === environmentId &&
          thread.id === bot.mainThreadId &&
          thread.archivedAt === null &&
          thread.deletedAt === null,
      );
      return (
        <BotRow
          key={bot.id}
          environmentId={environmentId}
          bot={bot}
          showEnvironment={props.showEnvironment}
          allThreads={botThreads(threads, environmentId, bot.id)}
          tasks={tasks}
          main={main}
          team={props.bots}
          groups={layout.groups}
          groupId={groupId}
          canEdit={live}
          away={props.away}
          canReorder={scope === null}
          removeFrom={scope !== null && scopeIds.length > 0 ? scope.name : null}
          onRemoveFromProject={() => {
            if (scopeIds.length > 0) {
              void update({ environmentId, input: { id: bot.id, removeProjects: scopeIds } });
            }
          }}
          onMoveToGroup={(target) =>
            change(moveBotInLayout(layout, bot.id, target, Number.POSITIVE_INFINITY))
          }
          onNewGroup={() => setNaming(bot.id)}
          onOpen={() => props.onOpenBot(environmentId, bot)}
          onOpenThread={props.onOpenThread}
          selected={props.selectedBotKey === sidebarBotRowKey(environmentId, bot.id)}
          jumpLabel={props.jumpLabelByBotKey?.get(sidebarBotRowKey(environmentId, bot.id)) ?? null}
        />
      );
    });
  return (
    <BotLayoutDnd layout={layout} disabled={!live || scope !== null} onChange={change}>
      <BotDropList
        container={UNGROUPED}
        items={shown(layout.ungrouped)}
        as="ul"
        className="flex flex-col gap-px"
      >
        {rows(layout.ungrouped, null)}
      </BotDropList>
      {visibleGroups(layout, visible).map((group) => {
        const key = botGroupKey(environmentId, group.id);
        const collapsed = collapsedGroups.includes(key);
        return (
          <div key={group.id} data-testid={`sidebar-bot-group-${group.id}`} className="mt-1">
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => toggleGroup(key)}
              className="flex h-6 w-full cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            >
              <ChevronDownIcon
                aria-hidden
                className={cn("size-3 shrink-0 transition-transform", collapsed && "-rotate-90")}
              />
              <span className="min-w-0 truncate">{group.name}</span>
              {props.showEnvironment ? <BotEnvironmentBadge environmentId={environmentId} /> : null}
              <span className="ms-auto tabular-nums">{shown(group.botIds).length}</span>
            </button>
            {collapsed ? null : (
              <BotDropList
                container={group.id}
                items={shown(group.botIds)}
                as="ul"
                className="flex min-h-1 flex-col gap-px"
              >
                {rows(group.botIds, group.id)}
              </BotDropList>
            )}
          </div>
        );
      })}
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
    </BotLayoutDnd>
  );
}

export function SidebarBotsSection(props: {
  onOpenAll: () => void;
  onOpenBot: (environmentId: EnvironmentId, bot: ShownBot) => void;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
  onCreateBot: () => void;
  /** The project chosen in the sidebar's selector; null for all projects. */
  projectScope: BotProjectScope | null;
  /** The pinned threads, a bot's or not, listed above the bots one line each, in pin order. */
  pinned?: ReadonlyArray<BotThread>;
  threadActions: BotThreadActions;
  /** The row key of the bot whose chat is open, if any. */
  selectedBotKey?: string | null;
  /** The shortcuts that open the bots, by row key, while their modifier is held. */
  jumpLabelByBotKey?: ReadonlyMap<string, string> | null;
}) {
  const gt = useGT();
  const scope = props.projectScope;
  const pinned = props.pinned ?? [];
  const updateBot = useAtomCommand(botEnvironment.update);
  const draft = useBotDraftStore((state) => state.draft);
  const canCreate = useCanCreateBot();
  const creation = useBotCreation(draft?.environmentId ?? null);
  const { entries, lists, waiting, unanswered, notes, nobody } = useSidebarBots();
  const visible = visibleBotIds(entries, scope);
  const slow =
    useDelayedStatus("sidebar-bots", unanswered.length > 0 || null, SLOW_ANSWER_MS) !== null;
  const showEnvironment = hasSeveralEnvironments(entries);
  // A bot can only join the project of its own environment, which must be there to change it.
  const candidates =
    scope === null
      ? []
      : entries.filter(
          (entry) =>
            scopeProjectIds(scope, entry.environmentId).length > 0 &&
            lists.some((list) => list.environmentId === entry.environmentId && list.live),
        );
  const showProjectMenu = async (position: { x: number; y: number }, source: ContextMenuSource) => {
    const api = readLocalApi();
    if (!api || scope === null || candidates.length === 0) return;
    const clicked = await settlePromise(() =>
      api.contextMenu.show(
        [
          {
            id: "project-bots",
            label: gt`Bots of ${{ project: scope.name }}`,
            children: candidates.map((entry, index) => ({
              id: `project-bot:${index}`,
              label: entry.bot.name,
              checked: isBotInScope(scope, entry.environmentId, entry.bot),
            })),
          },
        ],
        position,
        source,
      ),
    );
    if (clicked._tag === "Failure" || clicked.value === null) return;
    const picked = clicked.value.startsWith("project-bot:")
      ? candidates[Number(clicked.value.slice("project-bot:".length))]
      : undefined;
    if (picked === undefined) return;
    const ids = scopeProjectIds(scope, picked.environmentId);
    const [first] = ids;
    if (first === undefined) return;
    void updateBot({
      environmentId: picked.environmentId,
      input: {
        id: picked.bot.id,
        ...(isBotInScope(scope, picked.environmentId, picked.bot)
          ? { removeProjects: ids }
          : { addProjects: [first] }),
      },
    });
  };
  return (
    <BotThreadActionsContext value={props.threadActions}>
      <section
        aria-label={gt`Bots`}
        data-testid="sidebar-bots"
        className="mt-2"
        // The list's background chooses the chosen project's bots; a row's own menu comes first.
        onContextMenu={(event) => {
          if (event.defaultPrevented || scope === null || candidates.length === 0) return;
          event.preventDefault();
          void showProjectMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
        }}
      >
        {pinned.length === 0 ? null : (
          <div data-testid="sidebar-pinned-threads" className="mb-2">
            <h2 className="flex h-7 items-center ps-2 text-xs font-medium text-sidebar-muted-foreground">
              {gt`Pinned`}
            </h2>
            <ul className="flex flex-col gap-px">
              {pinned.map((thread) => (
                <li key={`${thread.environmentId}:${thread.id}`} className="list-none">
                  <BotThreadButton
                    thread={thread}
                    status={thread}
                    waitedOn={noBotsWaitedOn}
                    testId={`sidebar-pinned-thread-${thread.id}`}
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
          </div>
        )}
        {nobody && draft === null ? (
          <div className="flex items-center gap-2 px-2 py-1.5">
            <FreeSpot size={24} className="shrink-0 text-sidebar-muted-foreground" />
            <div className="flex min-w-0 flex-col items-start">
              <span className="text-sm">{gt`Nobody here`}</span>
              <button
                type="button"
                disabled={!canCreate}
                onClick={props.onCreateBot}
                className="cursor-pointer text-xs text-sidebar-muted-foreground underline underline-offset-2 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {gt`Create a bot`}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-px">
            {draft === null ? null : (
              <ul>
                <li
                  data-testid="sidebar-bot-draft"
                  className="flex h-8 list-none items-center gap-2 px-2 text-sm"
                >
                  <Bouille
                    color={draft.color}
                    accessory={draft.accessory ?? matchAccessory(draft.role) ?? "glasses"}
                    state="idle"
                    size={20}
                  />
                  <span className="min-w-0 truncate font-medium">
                    {draft.name.trim() === "" ? gt`New bot` : draft.name.trim()}
                  </span>
                  <span className="text-xs text-sidebar-muted-foreground">{gt`draft`}</span>
                  {creation.showEnvironment && creation.environmentLabel !== null ? (
                    <span className="min-w-0 truncate text-xs text-sidebar-muted-foreground">
                      {creation.environmentLabel}
                    </span>
                  ) : null}
                </li>
              </ul>
            )}
            {(nobody || entries.length > 0) &&
            scope !== null &&
            visible !== null &&
            visible.size === 0 ? (
              <p
                data-testid="sidebar-bots-no-match"
                className="px-2 py-1.5 text-xs text-sidebar-muted-foreground"
              >
                {gt`No bot in ${{ project: scope.name }}. Right-click the list to add some.`}
              </p>
            ) : null}
            {lists.map(({ environmentId, layout, live, away }) => (
              <EnvironmentBotList
                key={environmentId}
                environmentId={environmentId}
                layout={layout}
                live={live}
                away={away}
                bots={entries
                  .filter((entry) => entry.environmentId === environmentId)
                  .map((entry) => entry.bot)}
                showEnvironment={showEnvironment}
                scope={scope}
                onOpenBot={props.onOpenBot}
                onOpenThread={props.onOpenThread}
                selectedBotKey={props.selectedBotKey ?? null}
                jumpLabelByBotKey={props.jumpLabelByBotKey ?? null}
              />
            ))}
            {waiting.length === 0 || slow ? null : (
              <SidebarRowsSkeleton
                testId="sidebar-bots-loading"
                rowClassName="h-15"
                count={entries.length === 0 ? 4 : 1}
                faces
              />
            )}
          </div>
        )}
        {notes.length === 0 && !(slow && unanswered.length > 0) ? null : (
          <div
            role="status"
            data-testid="sidebar-bots-notes"
            className="flex flex-col gap-1 px-2 py-1.5 text-xs text-sidebar-muted-foreground"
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
        {/* What the dropped "Bots" header did: start a bot, open the Bots page. */}
        <div className="mt-1 flex items-center gap-1 px-1">
          <button
            type="button"
            disabled={!canCreate}
            onClick={props.onCreateBot}
            className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PlusIcon aria-hidden className="size-3.5" />
            {gt`New bot`}
          </button>
          <button
            type="button"
            onClick={props.onOpenAll}
            className="ms-auto flex h-7 cursor-pointer items-center rounded-md px-1 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            {gt`All bots`}
          </button>
        </div>
      </section>
    </BotThreadActionsContext>
  );
}

const noBotsWaitedOn = (): ReadonlyArray<ShownBot> => [];
