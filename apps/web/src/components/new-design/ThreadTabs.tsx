import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@yunoo/client-runtime/environment";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { botsWaitedOn, isWaiting } from "@yunoo/client-runtime/state/botStatus";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@yunoo/client-runtime/state/project-grouping";
import { resolveThreadDot, threadDotLabel } from "@yunoo/client-runtime/state/thread-dot";
import { hasUnseenCompletion } from "@yunoo/client-runtime/state/thread-status";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type EnvironmentId,
  type ProjectId,
  type ScopedProjectRef,
  type ScopedThreadRef,
  type ThreadGroup,
  type ThreadId,
} from "@yunoo/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { plural, useGT, useMessages } from "gt-react";
import { HouseIcon, PlusIcon, SquarePenIcon, XIcon } from "~/icons";
import {
  type ReactNode,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { flushSync } from "react-dom";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";

import {
  botTabsOf,
  composerDraftHasUserContent,
  DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { useClientSettings } from "../../hooks/useSettings";
import { useStartBotThread } from "../../hooks/useStartBotThread";
import { useThreadActionMenu } from "../../hooks/useThreadActionMenu";
import { useThreadActions } from "../../hooks/useThreadActions";
import { discardComposerDraft } from "../../lib/discardComposerDraft";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useBotsOf, useLoadedBotMail } from "../../state/bots";
import {
  readEnvironmentThreadGroupsEnabled,
  readThreadShell,
  useProjects,
  useQuietThreadShell,
  useQuietThreadShells,
} from "../../state/entities";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import {
  threadTriagePermitted,
  useOrchestrationCommand,
} from "../../state/use-orchestration-command";
import { threadPopoutsSupported } from "../../threadPopoutStore";
import { buildThreadRouteParams, isThreadRoutePathname } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import { openThreadFind } from "../chat/threadFindStore";
import { useIsBotTabDraft } from "../chat/ComposerBotPicker";
import { useBotPanelTab } from "../chat/useBotPanelTab";
import {
  resolveThreadLastVisitedAt,
  shouldNavigateAfterThreadPark,
  threadGroupDestinations,
  useSnoozeWakeClock,
} from "../Sidebar.logic";
import { ThreadRenameInput } from "../sidebar/SidebarThreadRow";
import { ThreadDot, useThreadDot } from "../ThreadDot";
import { canOperateThreads, openThreadGroupMenu } from "../threadGroupMenu";
import { ChangeRequestStatusIcon, useThreadDisplayedPullRequest } from "../ThreadStatusIndicators";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { endClosing, setClosing, useClosingTabs } from "./closingTabs";
import { FlatFace } from "./FlatFace";
import { openBot, openBotHome } from "./openBot";
import { OtherThreads, RowButton } from "./OtherThreads";
import { RowTab, TabRow } from "./TabRow";
import {
  arrangeThreadTabMenu,
  botHolding,
  type BotTabs,
  botTabs,
  TAB_GAP,
  type TabThread,
  type UnsentChat,
  withUnsentChats,
} from "./threadTabs.logic";
import { MAX_TAB_WIDTH, useTabFit } from "./useTabFit";

const NO_TABS: BotTabs = { tabs: [], subagents: [], closed: [] };
/** Home, "⌄" and "+", each with the gap beside it. */
const ROW_BUTTON_WIDTH = 26 + TAB_GAP;
/** What the open tab adds after its title for a cross that always shows. */
const OPEN_TAB_CLOSE_WIDTH = 12;
/** A second click this soon in the same place is a double click, not a wish to close the next tab. */
const DOUBLE_CLICK_MS = 300;
/** The value of the Home tab, which no thread id can be. */
const HOME = "home";

const isThread = (tab: TabThread | UnsentChat): tab is TabThread => "thread" in tab;
const tabId = (tab: TabThread | UnsentChat): ThreadId => (isThread(tab) ? tab.thread.id : tab.id);

const isDone = (entry: TabThread) => resolveThreadDot(entry.status).dot === "done";
const waitsForUser = (entry: TabThread) => resolveThreadDot(entry.status).dot === "input";
/** The server may refuse to close a thread at work or in line: its tab stays until the answer. */
const mayStayOpen = ({ thread }: TabThread) =>
  ["working", "queued"].includes(resolveThreadDot(thread).dot);

/** The open thread's pull request, at the end of the row. */
function PullRequestChip({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const thread = useQuietThreadShell(threadRef);
  const { currentLink, pr, number, url, status } = useThreadDisplayedPullRequest(
    threadRef.environmentId,
    thread,
  );
  const openPrLink = useOpenPrLink(threadRef);
  if (number === undefined || url === undefined) return null;
  const { additions, deletions } = currentLink?.snapshot ?? {};
  const label = status?.tooltip ?? gt`Open pull request`;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <button
          type="button"
          onClick={(event) => void openPrLink(event, url, threadRef)}
          className="flex h-(--nd-control-height) shrink-0 cursor-pointer items-center gap-1.5 rounded-nd-control border border-nd-line px-2 text-nd-control text-nd-text outline-none hover:border-nd-line-selected focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      }
    >
      {pr === null ? null : (
        <ChangeRequestStatusIcon
          state={pr.state}
          isDraft={pr.isDraft}
          className={cn("size-3.5 shrink-0", status?.colorClass)}
        />
      )}
      <span className="whitespace-nowrap tabular-nums">
        {gt({ context: "pull request number, short" })`PR ${{ number }}`}
      </span>
      {additions === undefined || deletions === undefined ? null : (
        <span className="flex gap-1.5 font-mono text-2xs tabular-nums">
          <span className="text-nd-added">+{additions}</span>
          <span className="text-nd-removed">-{deletions}</span>
        </span>
      )}
    </SharedTooltipTrigger>
  );
}

/** One tab of the row, of a thread or of a chat not sent yet: sending keeps the tab. */
function ThreadTab({
  id,
  title,
  icon,
  width,
  unread,
  open,
  tooltip,
  onClose,
  onContextMenu,
  onDoubleClick,
}: {
  readonly id: ThreadId;
  readonly title: string;
  readonly icon: ReactNode;
  readonly width: number | undefined;
  readonly unread: boolean;
  readonly open: boolean;
  readonly tooltip: string;
  /** Left out on a tab with no cross. */
  readonly onClose: ((event: ReactMouseEvent | ReactKeyboardEvent) => void) | undefined;
  readonly onContextMenu: (event: ReactMouseEvent) => void;
  readonly onDoubleClick?: (event: ReactMouseEvent) => void;
}) {
  const gt = useGT();
  return (
    <div
      role="presentation"
      className="group/thread-tab relative flex min-w-0"
      style={{ width }}
      onContextMenu={onContextMenu}
    >
      <SharedTooltipTrigger
        label={tooltip}
        side="bottom"
        className="max-w-80 whitespace-pre-line"
        render={
          <RowTab
            value={id}
            data-thread-tab={id}
            icon={icon}
            className={cn(
              "w-full",
              unread && "text-nd-text",
              onClose !== undefined &&
                (open
                  ? "pe-5"
                  : // The tab keeps its width: its title fades out under the cross.
                    "group-hover/thread-tab:[&>.truncate]:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent_calc(100%-0.75rem))] group-has-focus-visible/thread-tab:[&>.truncate]:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent_calc(100%-0.75rem))]"),
            )}
            {...(onClose === undefined ? {} : { "aria-keyshortcuts": "Delete" })}
            onDoubleClick={onDoubleClick}
            onKeyDown={(event) => {
              openContextMenuFromKeyboard(event);
              // A Mac's "delete" key is Backspace. A key held down closes one tab, not the row.
              if ((event.key !== "Delete" && event.key !== "Backspace") || event.repeat) return;
              if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
              event.preventDefault();
              onClose?.(event);
            }}
          />
        }
      >
        <bdi>{title}</bdi>
        {unread ? <span className="sr-only">, {gt`Unread`}</span> : null}
      </SharedTooltipTrigger>
      {onClose === undefined ? null : (
        <button
          type="button"
          // The keyboard closes from the tab itself.
          tabIndex={-1}
          aria-label={gt`Close ${{ title }}`}
          className={cn(
            "absolute inset-y-0 end-0 grid w-5 cursor-pointer place-items-center text-nd-text-muted outline-none hover:text-nd-text",
            !open &&
              "pointer-events-none opacity-0 group-hover/thread-tab:pointer-events-auto group-hover/thread-tab:opacity-100 group-has-focus-visible/thread-tab:pointer-events-auto group-has-focus-visible/thread-tab:opacity-100",
          )}
          // The focus stays where it is, such as in the message being written.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClose}
        >
          <XIcon aria-hidden className="size-3" strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}

/** The bot's main chat, before the tabs. It has no title and no cross: it is always there. */
function HomeTab({
  botName,
  thread,
  unread,
  onContextMenu,
}: {
  readonly botName: string;
  /** Null until the server has made it. */
  readonly thread: TabThread["thread"] | null;
  readonly unread: boolean;
  readonly onContextMenu: (event: ReactMouseEvent) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const label = gt({ context: "the main chat of a bot, first of its tabs" })`Home`;
  const dot = thread === null ? null : resolveThreadDot(thread);
  // At rest and already read, the house says enough.
  const news =
    dot !== null && (unread || ["input", "failed", "working", "queued"].includes(dot.dot))
      ? threadDotLabel(dot, m)
      : null;
  return (
    <SharedTooltipTrigger
      label={news === null ? label : `${label}\n${news}`}
      side="bottom"
      className="whitespace-pre-line"
      render={
        <RowTab
          value={HOME}
          data-home-tab
          icon={<HouseIcon aria-hidden strokeWidth={1.75} />}
          className={cn(
            "relative w-(--nd-control-height) shrink-0 justify-center gap-0 px-0",
            unread && "text-nd-text",
          )}
          onContextMenu={onContextMenu}
          onKeyDown={openContextMenuFromKeyboard}
        />
      }
    >
      <span className="sr-only">
        {gt({ context: "the main chat of a bot, first of its tabs" })`Home, ${{ name: botName }}`}
        {unread ? `, ${gt`Unread`}` : null}
      </span>
      {dot === null || news === null ? null : (
        <span className="absolute -end-px -top-px flex rounded-full bg-nd-canvas p-px [&>svg]:size-2.5">
          <ThreadDot state={dot} label={news} />
        </span>
      )}
    </SharedTooltipTrigger>
  );
}

/** Whose thread is open. The bar that lists the threads names no bot: the top row does. */
function OpenBot({ environmentId, bot }: { environmentId: EnvironmentId; bot: Bot | null }) {
  const listsThreads = useClientSettings((settings) => settings.sidebarMode === "threads");
  if (!listsThreads || bot === null) return null;
  return (
    <div
      data-testid="open-bot"
      className="flex max-w-40 shrink-0 items-center gap-1.5 ps-1 text-nd-control font-medium text-nd-text"
    >
      <span aria-hidden className="flex shrink-0">
        <FlatFace environmentId={environmentId} bot={bot} mood="idle" size={20} still />
      </span>
      <bdi className="truncate @max-sm/tabs:sr-only">{bot.name}</bdi>
    </div>
  );
}

type ThreadTabsProps = Parameters<typeof useBotPanelTab>[0] & {
  readonly activeThreadLinkOrigin?: string | null;
  readonly activeProject: EnvironmentProject | null;
  readonly parentThreadLink: { readonly threadId: ThreadId; readonly title: string } | null;
  readonly onNewThreadInProject: () => void;
  readonly onOpenProjectSettings?: () => void;
  readonly onFindInThread?: (threadRef: ScopedThreadRef) => void;
};

/** The menu of a thread not sent yet: its project's settings are all it has. */
function useDraftMenu(onOpenProjectSettings: ThreadTabsProps["onOpenProjectSettings"]) {
  const gt = useGT();
  return (event: ReactMouseEvent) => {
    const api = readLocalApi();
    if (onOpenProjectSettings === undefined || !api) return;
    event.preventDefault();
    void api.contextMenu
      .show(
        [{ id: "project-settings", label: gt`Project settings`, icon: "settings" }],
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      )
      .then((action) => {
        if (action === "project-settings") onOpenProjectSettings();
      });
  };
}

function resolveRenameCommit(input: {
  readonly title: string;
  readonly originalTitle: string;
}): { action: "commit"; title: string } | { action: "reject-empty" } | { action: "noop" } {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) return { action: "reject-empty" };
  if (trimmed === input.originalTitle) return { action: "noop" };
  return { action: "commit", title: trimmed };
}

/** The page of a new thread, which can go to any bot or to none: it has no bot's tabs yet. */
function DraftTab({
  onOpenProjectSettings,
  activeThreadEnvironmentId: environmentId,
  threadBotId,
}: ThreadTabsProps) {
  const gt = useGT();
  const { bots } = useBotsOf(environmentId);
  const title = gt`New thread`;
  const openDraftMenu = useDraftMenu(onOpenProjectSettings);
  return (
    <div
      className="@container/tabs flex min-w-0 flex-1 items-center gap-2"
      onContextMenu={openDraftMenu}
    >
      <OpenBot
        environmentId={environmentId}
        bot={bots.find((candidate) => candidate.id === threadBotId) ?? null}
      />
      <TabRow value="draft" onValueChange={() => {}} label={gt`Threads`}>
        <RowTab value="draft" icon={<SquarePenIcon />} onKeyDown={openContextMenuFromKeyboard}>
          {title}
        </RowTab>
      </TabRow>
    </div>
  );
}

function OpenThreadTabs(props: ThreadTabsProps) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const router = useRouter();
  const { activeThreadEnvironmentId: environmentId, activeThreadId, threadBotId } = props;
  const shells = useQuietThreadShells();
  const activeShell = useQuietThreadShell(scopeThreadRef(environmentId, activeThreadId));
  const { bots, loaded: botsLoaded } = useBotsOf(environmentId);
  const loadedMail = useLoadedBotMail(environmentId);
  const mail = loadedMail ?? [];
  const projects = useProjects();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const popoutsEnabled = useClientSettings((settings) => settings.threadPopoutWindowsEnabled);
  const lastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const now = new Date(useSnoozeWakeClock(shells)).toISOString();
  const { start: startBotThread } = useStartBotThread();
  const { settleThread, unsettleThread } = useThreadActions();
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const bot: Bot | null =
    threadBotId === null
      ? botHolding(shells, environmentId, bots, activeThreadId)
      : (bots.find((candidate) => candidate.id === threadBotId) ?? null);
  const isMainChat = bot !== null && bot.mainThreadId === activeThreadId;
  const closing = useClosingTabs((state) => state.closing);
  const draftThreads = useComposerDraftStore((store) => store.draftThreadsByThreadKey);
  const openDraftMenu = useDraftMenu(props.onOpenProjectSettings);
  const threads =
    bot === null
      ? NO_TABS
      : botTabs({
          shells:
            closing.size === 0
              ? shells
              : shells.map((shell) =>
                  shell.environmentId === environmentId ? (closing.get(shell.id) ?? shell) : shell,
                ),
          environmentId,
          bot,
          now,
        });
  const parentTitle =
    activeShell?.lineage.relationshipToParent === "subagent"
      ? { title: props.parentThreadLink?.title ?? null }
      : null;
  // The open thread has its tab whatever it is: a subagent, a closed thread, one with no bot.
  // Until the bots arrive, nothing says whether it is a bot's main chat, which has none.
  const openTab: TabThread | null =
    // Being archived or deleted: its tab goes at once, and comes back if the server refuses.
    activeShell === null ||
    activeShell.archivedAt !== null ||
    isMainChat ||
    (threadBotId !== null && !botsLoaded)
      ? null
      : (threads.subagents.find(({ thread }) => thread.id === activeThreadId) ?? {
          thread: activeShell,
          status: activeShell,
          under: parentTitle,
        });
  // Once its thread is here, a chat is that thread's tab.
  const unsentChats: ReadonlyArray<UnsentChat> =
    bot === null
      ? []
      : Object.entries(draftThreads).flatMap(([draftId, draft]) =>
          draft.environmentId === environmentId &&
          botTabsOf(draft) === bot.id &&
          !shells.some(
            (shell) => shell.environmentId === environmentId && shell.id === draft.threadId,
          )
            ? [{ id: draft.threadId, draftId: DraftId.make(draftId), createdAt: draft.createdAt }]
            : [],
        );
  const allTabs = ((): ReadonlyArray<TabThread | UnsentChat> => {
    const row = withUnsentChats(threads.tabs, unsentChats);
    if (openTab === null || threads.tabs.some(({ thread }) => thread.id === activeThreadId)) {
      return row;
    }
    // A subagent goes right after the thread it works for.
    const parentId = props.parentThreadLink?.threadId;
    const at = row.findIndex((tab) => isThread(tab) && tab.thread.id === parentId);
    return row.toSpliced(at === -1 ? row.length : at + 1, 0, openTab);
  })();
  const tabs = allTabs.filter((tab) => closing.get(tabId(tab)) !== null);
  const openChat = unsentChats.find((chat) => chat.id === activeThreadId);
  const openId = openTab?.thread.id ?? openChat?.id ?? null;
  /** In the row only while it is open: a subagent, a closed thread. Closing its tab only leaves it. */
  const isPassing = ({ thread }: TabThread) =>
    !threads.tabs.some((entry) => entry.thread.id === thread.id) &&
    (bot !== null || thread.settledAt !== null);
  // A pinned thread is kept on purpose: only its own menu closes it.
  const canClose = (entry: TabThread) =>
    isPassing(entry) || (entry.thread.pinnedAt == null && threadTriagePermitted(environmentId));

  const [renaming, setRenaming] = useState<{
    readonly ref: ScopedThreadRef;
    readonly originalTitle: string;
    readonly title: string;
  } | null>(null);
  const [renamedId, setRenamedId] = useState<string | null>(null);
  const editedId =
    canOperate && renaming?.ref.environmentId === environmentId ? renaming.ref.threadId : null;
  const newChatTitle = gt({ context: "the tab of a chat with a bot, not sent yet" })`New chat`;
  const hasOthers = bot !== null && threads.tabs.length + threads.closed.length > 0;
  const { rowRef, widths, shownIds } = useTabFit({
    tabs: tabs.map((tab) => ({
      id: tabId(tab),
      title: isThread(tab) ? tab.thread.title : newChatTitle,
    })),
    openId,
    editedId,
    // "⌄" lists no chat that was not sent.
    keptIds: unsentChats.map(({ id }) => id),
    renamedId,
    // The room for the open tab's cross is kept even with no tab open: opening one drops no other.
    reserved:
      ROW_BUTTON_WIDTH * ((bot === null ? 0 : 1) + (hasOthers ? 2 : 1)) + OPEN_TAB_CLOSE_WIDTH,
  });
  const widthOf = (tab: TabThread | UnsentChat) => {
    const width = widths.get(tabId(tab));
    return width !== undefined && tabId(tab) === openId && (!isThread(tab) || canClose(tab))
      ? Math.min(MAX_TAB_WIDTH, width + OPEN_TAB_CLOSE_WIDTH)
      : width;
  };
  const shown = new Set(shownIds);

  /** Read from the route, not from this render: the user moves on while the server answers. */
  const isOnScreen = (threadId: ThreadId) =>
    isThreadRoutePathname(router.state.location.pathname, scopeThreadRef(environmentId, threadId));
  const openThread = async (threadId: ThreadId) => {
    if (isOnScreen(threadId)) return;
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };
  /**
   * Where closing the open tab leaves the user: with the bot, as when it is opened, or on the app's
   * home for a thread that has no bot. The threads being closed do not come back.
   */
  const leaveTab = async (closed: ReadonlyArray<ThreadId>, options?: { replace: boolean }) => {
    if (bot === null) await navigate({ to: "/" });
    else {
      const without = new Set([...closed, ...useClosingTabs.getState().closing.keys()]);
      await openBot(router, { environmentId, botId: bot.id, without, ...options });
    }
  };
  /** Closing the thread on screen opens another. Closing any other moves nothing. */
  const leaveParkedThread = async (
    ref: ScopedThreadRef,
    action: "settle" | "snooze",
    together?: ReadonlyArray<ThreadId>,
  ) => {
    const threadKey = scopedThreadKey(ref);
    const leaves = shouldNavigateAfterThreadPark({
      threadKey,
      currentThreadKey: isOnScreen(ref.threadId) ? threadKey : null,
      action,
      now: new Date().toISOString(),
      thread: readThreadShell(ref),
    });
    if (leaves && bot !== null) await leaveTab(together ?? [ref.threadId]);
  };

  const startRename = (ref: ScopedThreadRef) => {
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    const title = shells.find(
      (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
    )?.title;
    if (title !== undefined) setRenaming({ ref, originalTitle: title, title });
  };
  /** Gives the focus back to the tab, unless the user has already put it elsewhere. */
  const closeRename = () => {
    const row = rowRef.current;
    const wasWriting = row?.contains(document.activeElement) === true;
    flushSync(() => setRenaming(null));
    if (!wasWriting) return;
    const tab =
      row?.querySelector<HTMLElement>(`[data-thread-tab="${renaming?.ref.threadId}"]`) ??
      row?.querySelector<HTMLElement>("[role=tab][aria-selected=true]");
    tab?.focus({ preventScroll: true });
  };
  const commitRename = () => {
    if (renaming === null) return;
    closeRename();
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    const resolution = resolveRenameCommit(renaming);
    if (resolution.action === "reject-empty") {
      toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
      return;
    }
    if (resolution.action === "noop") return;
    setRenamedId(renaming.ref.threadId);
    void updateMetadata({
      environmentId: renaming.ref.environmentId,
      input: { threadId: renaming.ref.threadId, title: resolution.title },
    }).then((result) => {
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to rename thread`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        }),
      );
    });
  };

  const { onFindInThread } = props;
  const activeRef = scopeThreadRef(environmentId, activeThreadId);
  const { openMenu, closeMenu } = useThreadActionMenu({
    threadRef: activeRef,
    projectCwd: props.activeProject?.workspaceRoot ?? null,
    onStartRename: isMainChat ? undefined : startRename,
    onFind:
      onFindInThread === undefined
        ? undefined
        : (ref) => {
            if (ref.threadId === activeThreadId) onFindInThread(ref);
            else {
              openThreadFind(scopedThreadKey(ref));
              void openThread(ref.threadId);
            }
          },
    popout: popoutsEnabled && threadPopoutsSupported,
    arrange: arrangeThreadTabMenu,
    onParked: (ref, action) => void leaveParkedThread(ref, action),
  });
  const openMenuAt = (event: ReactMouseEvent, threadId: ThreadId) => {
    event.preventDefault();
    event.stopPropagation();
    openMenu(
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
      scopeThreadRef(environmentId, threadId),
    );
  };

  const isOnBot = (entry: TabThread) =>
    isWaiting(entry.status, botsWaitedOn(mail, bots, entry.status.id));
  // Pinned, or set never to settle by itself: the user keeps it, so only its own menu closes it.
  // Until the mail arrives, a thread that waits on another bot looks finished.
  const finished =
    loadedMail === null
      ? []
      : threads.tabs.filter(
          (entry) =>
            entry.thread.pinnedAt == null &&
            entry.thread.autoSettleDisabledAt == null &&
            isDone(entry) &&
            !isOnBot(entry),
        );
  const settleTogether = async (refs: ReadonlyArray<ScopedThreadRef>) => {
    const results = await Promise.all(
      refs.map(async (ref) => {
        const result = await settleThread(ref);
        if (result._tag === "Success") {
          await leaveParkedThread(
            ref,
            "settle",
            refs.map(({ threadId }) => threadId),
          );
        }
        return result;
      }),
    );
    const errors = results.flatMap((result) =>
      result._tag === "Success" || isAtomCommandInterrupted(result)
        ? []
        : [squashAtomCommandFailure(result)],
    );
    if (errors.length === 0) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`${plural(
          { count: errors.length },
          { one: "Failed to settle thread", other: "Failed to settle threads" },
        )}`,
        description: thrownErrorMessage(errors[0], m) ?? gt`An error occurred.`,
      }),
    );
  };

  /** Takes a tab out of the row. The focus it had goes to the tab beside it. */
  const takeOut = (threadId: ThreadId) => {
    const row = rowRef.current;
    const at = shownIds.indexOf(threadId);
    const besideId = shownIds[at + 1] ?? shownIds[at - 1];
    const tab = row?.querySelector(`[data-thread-tab="${threadId}"]`);
    const hadFocus = tab?.parentElement?.contains(document.activeElement) === true;
    flushSync(() => setClosing(threadId, null));
    if (!hadFocus) return;
    const next =
      row?.querySelector<HTMLElement>(`[data-thread-tab="${besideId}"]`) ??
      row?.querySelector<HTMLElement>("[role=tab], button");
    next?.focus({ preventScroll: true });
  };
  const leaveOrSettle = async (entry: TabThread) => {
    const threadId = entry.thread.id;
    const ref = scopeThreadRef(environmentId, threadId);
    if (isPassing(entry)) {
      takeOut(threadId);
      const parentId = props.parentThreadLink?.threadId;
      await (parentId === undefined ? leaveTab([threadId]) : openThread(parentId));
    } else {
      const waits = mayStayOpen(entry);
      if (waits) setClosing(threadId, entry.thread);
      else takeOut(threadId);
      await settleTogether([ref]);
      if (readThreadShell(ref)?.settledOverride === "settled") {
        if (waits) takeOut(threadId);
        // A thread with no bot leaves nobody to go back to.
        if (bot === null && isOnScreen(threadId)) await leaveTab([threadId]);
      }
    }
  };
  const closeTab = async (entry: TabThread) => {
    const threadId = entry.thread.id;
    if (useClosingTabs.getState().closing.has(threadId)) return;
    // Settling can cancel the question for good, and Undo does not bring it back. Read now, not
    // from the last render: the question may have just come. The tab's menu still settles.
    const thread = readThreadShell(scopeThreadRef(environmentId, threadId)) ?? entry.thread;
    if (!isPassing(entry) && resolveThreadDot(thread).dot === "input") {
      const { title } = thread;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to settle thread`,
          description: gt`“${{ title }}” is waiting for your answer. Answer it first.`,
        }),
      );
      return;
    }
    // Whatever fails on the way, the tab does not stay hidden.
    await leaveOrSettle(entry).finally(() => endClosing(threadId));
  };
  /** Closes a chat that was not sent. Undo brings back what was written in it. */
  const closeChat = async ({ id, draftId }: UnsentChat) => {
    const readDraft = () => useComposerDraftStore.getState().getDraftSession(draftId);
    // A chat being sent is a thread already.
    const isUnsent = () => readDraft() !== null && readDraft()?.promotedTo == null;
    if (useClosingTabs.getState().closing.has(id) || !isUnsent()) return;
    const isOpen = () => router.state.location.pathname === `/draft/${draftId}`;
    const leaveAndDiscard = async () => {
      // Left first: the page of a draft that is gone would show another on the way.
      if (isOpen()) await leaveTab([id], { replace: true });
      if (isOpen() || !isUnsent()) return;
      discardComposerDraft(draftId, {
        quiet: !composerDraftHasUserContent(
          useComposerDraftStore.getState().getComposerDraft(draftId),
        ),
      });
    };
    takeOut(id);
    await leaveAndDiscard().finally(() => endClosing(id));
  };
  /** The tab a click has closed is gone: the second click would land on what took its place. */
  const isSecondClick = (event: ReactMouseEvent, within: number) =>
    event.detail > 1 && event.timeStamp - useClosingTabs.getState().closedAt < within;

  const reopen = async (refs: ReadonlyArray<ScopedThreadRef>) => {
    const results = await Promise.all(refs.map((ref) => unsettleThread(ref)));
    const failed = results.find(
      (result) => result._tag === "Failure" && !isAtomCommandInterrupted(result),
    );
    if (failed?._tag !== "Failure") return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Failed to un-settle thread`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(failed), m) ?? gt`An error occurred.`,
      }),
    );
  };

  /** Opens a new chat of this bot, in the project and the thread group given if any. */
  const newThread = async (group?: {
    readonly group: ThreadGroup;
    readonly projectRef: ScopedProjectRef;
  }) => {
    if (bot === null) {
      props.onNewThreadInProject();
      return;
    }
    const project = props.activeProject;
    const inOpenProject =
      project !== null &&
      project.isScratch !== true &&
      (bot.projects.length === 0 || bot.projects.includes(project.id));
    const projectRef =
      group?.projectRef ?? (inOpenProject ? scopeProjectRef(environmentId, project.id) : undefined);
    const result = await settlePromise(() =>
      startBotThread(
        { environmentId, bot },
        {
          ...(projectRef === undefined ? {} : { projectRef }),
          ...(group === undefined ? {} : { group: group.group }),
        },
      ),
    );
    if (result._tag === "Success") return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not create thread`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      }),
    );
  };

  /** Null where no thread can start: "New thread in group" is then off. */
  const projectLabelForNewThread = (projectRef: ScopedProjectRef) => {
    const project = projects.find(
      (candidate) =>
        candidate.environmentId === projectRef.environmentId &&
        candidate.id === projectRef.projectId,
    );
    return project !== undefined &&
      project.archivedAt == null &&
      readEnvironmentThreadGroupsEnabled(projectRef.environmentId) &&
      canOperateThreads([projectRef])
      ? resolveProjectDisplayTitle(project, projects, groupingSettings)
      : null;
  };

  const isUnread = ({ thread }: Pick<TabThread, "thread">) =>
    thread.id !== activeThreadId &&
    hasUnseenCompletion({
      latestRun: thread.latestRun,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        lastVisitedAt[scopedThreadKey(scopeThreadRef(environmentId, thread.id))],
      ),
    });
  const projectNames = (projectId: ProjectId | undefined) => {
    const project = projects.find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
    );
    if (project === undefined) return [];
    return [
      project.isScratch
        ? gt`No project`
        : resolveProjectDisplayTitle(project, projects, groupingSettings),
    ];
  };
  /** What a tab has no room to say: its whole title, its state, then where it belongs. */
  const tooltipOf = (entry: TabThread) => {
    const { thread, under } = entry;
    const origin =
      thread.id === activeThreadId ? props.activeThreadLinkOrigin : thread.linkOrigin?.label;
    return [
      thread.title,
      threadDotLabel(resolveThreadDot(entry.status), m),
      ...projectNames(thread.projectId),
      ...(thread.group ? [gt`Group: ${{ name: thread.group.name }}`] : []),
      ...(under === null
        ? []
        : [under.title === null ? gt`Subagent` : gt`Subagent of ${{ title: under.title }}`]),
      ...(isOnBot(entry)
        ? botsWaitedOn(mail, bots, entry.status.id).map(
            ({ name }) => gt`Waiting on ${{ names: name }}`,
          )
        : []),
      ...(origin == null
        ? []
        : [gt`Started by an agent on ${{ machine: origin }} through a linked environment.`]),
    ].join("\n");
  };

  const byId = new Map(tabs.map((tab) => [tabId(tab) as string, tab]));
  const mainChat =
    shells.find(
      (shell) => shell.environmentId === environmentId && shell.id === bot?.mainThreadId,
    ) ?? null;
  /** For a tab that is not open and has no menu: the row's own menu is the open thread's. */
  const withoutMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div
      className="@container/tabs flex min-w-0 flex-1 items-center gap-2"
      // The rest of the row stands for the open thread, and so does its bot's Home when it is open.
      onContextMenu={(event) => {
        if (activeShell !== null) openMenuAt(event, activeThreadId);
        else if (!props.isServerThread) openDraftMenu(event);
      }}
    >
      <OpenBot environmentId={environmentId} bot={bot} />
      <div
        ref={rowRef}
        data-thread-tabs
        className="flex min-w-0 flex-1 items-center gap-0.5 text-nd-control"
        onClickCapture={(event) => {
          if (isSecondClick(event, DOUBLE_CLICK_MS)) event.stopPropagation();
        }}
        onDoubleClickCapture={(event) => {
          if (isSecondClick(event, 1_000)) event.stopPropagation();
        }}
      >
        {bot === null && shownIds.length === 0 ? null : (
          <TabRow
            value={openId ?? (isMainChat ? HOME : "")}
            onValueChange={(id: string) => {
              const tab = byId.get(id);
              if (id === HOME && bot !== null) {
                void openBotHome(router, { environmentId, botId: bot.id });
              } else if (tab !== undefined && isThread(tab)) void openThread(tab.thread.id);
              else if (tab !== undefined) {
                void navigate({ to: "/draft/$draftId", params: { draftId: tab.draftId } });
              }
            }}
            label={bot === null ? gt`Threads` : gt`${{ name: bot.name }}'s threads`}
          >
            {bot === null ? null : (
              <HomeTab
                botName={bot.name}
                thread={mainChat}
                unread={mainChat !== null && isUnread({ thread: mainChat })}
                onContextMenu={(event) => {
                  if (!isMainChat) withoutMenu(event);
                }}
              />
            )}
            {shownIds.map((id) => {
              const entry = byId.get(id);
              if (entry === undefined) return null;
              if (!isThread(entry)) {
                const projectId = draftThreads[entry.draftId]?.projectId;
                return (
                  <ThreadTab
                    key={id}
                    id={entry.id}
                    title={newChatTitle}
                    icon={<SquarePenIcon aria-hidden />}
                    width={widthOf(entry)}
                    unread={false}
                    open={id === openId}
                    tooltip={[newChatTitle, ...projectNames(projectId)].join("\n")}
                    onClose={(event) => {
                      useClosingTabs.setState({ closedAt: event.timeStamp });
                      void closeChat(entry);
                    }}
                    onContextMenu={(event) => {
                      if (id !== openId) withoutMenu(event);
                    }}
                  />
                );
              }
              return id === editedId && renaming !== null ? (
                <div
                  key={id}
                  className="flex h-(--nd-control-height) min-w-0 items-center gap-1.5 rounded-nd-control border border-nd-line-selected bg-nd-selected px-2"
                  style={{ width: widthOf(entry) }}
                >
                  <TabDot entry={entry} />
                  <ThreadRenameInput
                    title={renaming.title}
                    onTitleChange={(title) => setRenaming({ ...renaming, title })}
                    onCommit={commitRename}
                    onCancel={closeRename}
                    className="bg-transparent px-0 text-nd-control font-normal text-nd-text ring-0"
                  />
                </div>
              ) : (
                <ThreadTab
                  key={id}
                  id={entry.thread.id}
                  title={entry.thread.title}
                  icon={<TabDot entry={entry} />}
                  width={widthOf(entry)}
                  unread={isUnread(entry)}
                  open={id === openId}
                  tooltip={tooltipOf(entry)}
                  onClose={
                    canClose(entry)
                      ? (event) => {
                          useClosingTabs.setState({ closedAt: event.timeStamp });
                          void closeTab(entry);
                        }
                      : undefined
                  }
                  onContextMenu={(event) => openMenuAt(event, entry.thread.id)}
                  onDoubleClick={(event) => {
                    if (!canOperate || event.metaKey || event.ctrlKey || event.shiftKey) return;
                    closeMenu();
                    startRename(scopeThreadRef(environmentId, entry.thread.id));
                  }}
                />
              );
            })}
          </TabRow>
        )}
        {bot === null || !hasOthers ? null : (
          <OtherThreads
            // Another bot's list starts over.
            key={bot.id}
            threads={threads}
            shownIds={shown}
            botName={bot.name}
            olderScope={{
              environmentId,
              projectIds: bot.projects.length === 0 ? null : bot.projects,
            }}
            waitingCount={
              [...threads.tabs, ...threads.subagents].filter(
                (entry) => !shown.has(entry.thread.id) && waitsForUser(entry),
              ).length
            }
            finishedCount={threadTriagePermitted(environmentId) ? finished.length : 0}
            onSettleFinished={() =>
              void settleTogether(
                finished.map(({ thread }) => scopeThreadRef(environmentId, thread.id)),
              )
            }
            onGroupMenu={(event, { group, threads: members }, position, close) =>
              void openThreadGroupMenu({
                group,
                threads: members,
                destinations: threadGroupDestinations({
                  members,
                  projectLabel: projectLabelForNewThread,
                  // A bot and its threads are on one machine.
                  environmentLabel: () => null,
                }),
                position,
                source: contextMenuSourceOf(event),
                onSettle: (refs) => void settleTogether(refs),
                onUnsettle: (refs) => void reopen(refs),
                onNewThread: (projectRef) => {
                  close();
                  void newThread({ group, projectRef });
                },
                onEdit: close,
              })
            }
            tooltipOf={tooltipOf}
            isUnread={isUnread}
            onOpen={(entry) => void openThread(entry.thread.id)}
            onContextMenu={(event, entry) => openMenuAt(event, entry.thread.id)}
          />
        )}
        <SharedTooltipTrigger
          label={bot === null ? gt`New thread` : gt`New chat with ${{ name: bot.name }}`}
          render={
            <RowButton
              aria-label={bot === null ? gt`New thread` : gt`New chat with ${{ name: bot.name }}`}
              // The focus goes from the message field to the new chat's, without stopping here.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void newThread()}
            />
          }
        >
          <PlusIcon aria-hidden />
        </SharedTooltipTrigger>
      </div>
      <PullRequestChip threadRef={activeRef} />
    </div>
  );
}

function TabDot({ entry }: { readonly entry: TabThread }) {
  return <ThreadDot {...useThreadDot(entry.status)} />;
}

/** The open bot's threads as tabs, in the top row above the conversation. */
export function ThreadTabs(props: ThreadTabsProps) {
  useBotPanelTab(props);
  const { activeThreadEnvironmentId: environmentId, activeThreadId, isServerThread } = props;
  const draftId = useComposerDraftStore((store) =>
    isServerThread ? null : store.getDraftIdByRef(scopeThreadRef(environmentId, activeThreadId)),
  );
  const isBotTabDraft = useIsBotTabDraft(environmentId, draftId);
  return isServerThread || isBotTabDraft ? <OpenThreadTabs {...props} /> : <DraftTab {...props} />;
}
