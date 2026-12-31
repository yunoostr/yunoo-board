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
  type ScopedProjectRef,
  type ScopedThreadRef,
  type ThreadGroup,
  type ThreadId,
} from "@yunoo/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { plural, useGT, useMessages } from "gt-react";
import { PlusIcon, SquarePenIcon } from "lucide-react";
import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { flushSync } from "react-dom";

import { useComposerDraftStore } from "../../composerDraftStore";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useClientSettings } from "../../hooks/useSettings";
import { useStartBotThread } from "../../hooks/useStartBotThread";
import { useThreadActionMenu } from "../../hooks/useThreadActionMenu";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useBotsOf, useLoadedBotMail } from "../../state/bots";
import {
  readEnvironmentThreadGroupsEnabled,
  readThreadShell,
  useProjects,
  useThreadShell,
  useVisibleThreadShells,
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
import { type ChatHeaderProps, resolveRenameCommit, useBotPanelTab } from "../chat/ChatHeader";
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
import { FlatFace } from "./FlatFace";
import { OtherThreads, RowButton } from "./OtherThreads";
import { RowTab, TabRow } from "./TabRow";
import {
  arrangeThreadTabMenu,
  botHolding,
  type BotTabs,
  botTabs,
  TAB_GAP,
  type TabThread,
} from "./threadTabs.logic";
import { useTabFit } from "./useTabFit";

const NO_TABS: BotTabs = { tabs: [], subagents: [], closed: [] };
/** "⌄" and "+", each with the gap before it. */
const ROW_BUTTON_WIDTH = 26 + TAB_GAP;

const isDone = (entry: TabThread) => resolveThreadDot(entry.status).dot === "done";
const waitsForUser = (entry: TabThread) => resolveThreadDot(entry.status).dot === "input";

/** The open thread's pull request, at the end of the row. */
function PullRequestChip({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const thread = useThreadShell(threadRef);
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

function ThreadTab({
  entry,
  width,
  unread,
  tooltip,
  onContextMenu,
  onDoubleClick,
}: {
  readonly entry: TabThread;
  readonly width: number | undefined;
  readonly unread: boolean;
  readonly tooltip: string;
  readonly onContextMenu: (event: ReactMouseEvent) => void;
  readonly onDoubleClick: (event: ReactMouseEvent) => void;
}) {
  const gt = useGT();
  const dot = useThreadDot(entry.status);
  return (
    <SharedTooltipTrigger
      label={tooltip}
      side="bottom"
      className="max-w-80 whitespace-pre-line"
      render={
        <RowTab
          value={entry.thread.id}
          data-thread-tab={entry.thread.id}
          icon={<ThreadDot {...dot} />}
          {...(unread ? { className: "text-nd-text" } : {})}
          style={{ width }}
          onContextMenu={onContextMenu}
          onDoubleClick={onDoubleClick}
          onKeyDown={openContextMenuFromKeyboard}
        />
      }
    >
      <bdi>{entry.thread.title}</bdi>
      {unread ? <span className="sr-only">, {gt`Unread`}</span> : null}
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

/** A thread not sent yet. Its bot's other threads come back once it is. */
function DraftTab({
  onOpenProjectSettings,
  activeThreadEnvironmentId: environmentId,
  threadBotId,
}: ChatHeaderProps) {
  const gt = useGT();
  const { bots } = useBotsOf(environmentId);
  const title = gt`New thread`;
  return (
    <div
      className="@container/tabs flex min-w-0 flex-1 items-center gap-2"
      onContextMenu={(event) => {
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
      }}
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

function OpenThreadTabs(props: ChatHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const router = useRouter();
  const { activeThreadEnvironmentId: environmentId, activeThreadId, threadBotId } = props;
  const shells = useVisibleThreadShells();
  const activeShell = useThreadShell(scopeThreadRef(environmentId, activeThreadId));
  const { bots, loaded: botsLoaded } = useBotsOf(environmentId);
  const loadedMail = useLoadedBotMail(environmentId);
  const mail = loadedMail ?? [];
  const projects = useProjects();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const popoutsEnabled = useClientSettings((settings) => settings.threadPopoutWindowsEnabled);
  const lastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const now = new Date(useSnoozeWakeClock(shells)).toISOString();
  const handleNewThread = useNewThreadHandler();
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
  const threads = bot === null ? NO_TABS : botTabs({ shells, environmentId, bot, now });
  const parentTitle =
    activeShell?.lineage.relationshipToParent === "subagent"
      ? { title: props.parentThreadLink?.title ?? null }
      : null;
  // The open thread has its tab whatever it is: a subagent, a closed thread, one with no bot.
  // Until the bots arrive, nothing says whether it is a bot's main chat, which has none.
  const openTab: TabThread | null =
    activeShell === null || isMainChat || (threadBotId !== null && !botsLoaded)
      ? null
      : (threads.subagents.find(({ thread }) => thread.id === activeThreadId) ?? {
          thread: activeShell,
          status: activeShell,
          under: parentTitle,
        });
  const tabs = ((): ReadonlyArray<TabThread> => {
    if (openTab === null || threads.tabs.some(({ thread }) => thread.id === activeThreadId)) {
      return threads.tabs;
    }
    // A subagent goes right after the thread it works for.
    const parentId = props.parentThreadLink?.threadId;
    const at = threads.tabs.findIndex(({ thread }) => thread.id === parentId);
    return threads.tabs.toSpliced(at === -1 ? threads.tabs.length : at + 1, 0, openTab);
  })();

  const [renaming, setRenaming] = useState<{
    readonly ref: ScopedThreadRef;
    readonly originalTitle: string;
    readonly title: string;
  } | null>(null);
  const [renamedId, setRenamedId] = useState<string | null>(null);
  const editedId =
    canOperate && renaming?.ref.environmentId === environmentId ? renaming.ref.threadId : null;
  const hasOthers = bot !== null && threads.tabs.length + threads.closed.length > 0;
  const { rowRef, widths, shownIds } = useTabFit({
    tabs: tabs.map(({ thread }) => ({ id: thread.id, title: thread.title })),
    openId: openTab?.thread.id ?? null,
    editedId,
    renamedId,
    reserved: ROW_BUTTON_WIDTH * (hasOthers ? 2 : 1),
  });
  const shown = new Set(shownIds);

  /** Read from the route, not from this render: the user moves on while the server answers. */
  const isOnScreen = (threadId: ThreadId) =>
    isThreadRoutePathname(router.state.location.pathname, scopeThreadRef(environmentId, threadId));
  const openThread = (threadId: ThreadId) => {
    if (isOnScreen(threadId)) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };
  /** Closing the thread on screen leaves the user with the bot. Closing any other moves nothing. */
  const leaveParkedThread = (ref: ScopedThreadRef, action: "settle" | "snooze") => {
    const threadKey = scopedThreadKey(ref);
    const leaves = shouldNavigateAfterThreadPark({
      threadKey,
      currentThreadKey: isOnScreen(ref.threadId) ? threadKey : null,
      action,
      now: new Date().toISOString(),
      thread: readThreadShell(ref),
    });
    if (!leaves || bot === null) return;
    if (bot.mainThreadId !== undefined) openThread(bot.mainThreadId);
    else {
      void navigate({
        to: "/bots/$environmentId/$botId",
        params: { environmentId, botId: bot.id },
      });
    }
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
              openThread(ref.threadId);
            }
          },
    popout: popoutsEnabled && threadPopoutsSupported,
    arrange: arrangeThreadTabMenu,
    onParked: leaveParkedThread,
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
        if (result._tag === "Success") leaveParkedThread(ref, "settle");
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

  /** Starts a thread of this bot in a project, in a thread group if one is given. */
  const startThreadIn = async (
    projectRef: ScopedProjectRef,
    options?: { readonly group: ThreadGroup },
  ) => {
    const started = await handleNewThread(projectRef, options);
    if (started && bot !== null) {
      useComposerDraftStore.getState().setDraftThreadContext(started.draftId, { botId: bot.id });
    }
  };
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
    const result = await settlePromise(async () => {
      if (group !== undefined) await startThreadIn(group.projectRef, { group: group.group });
      else if (inOpenProject) await startThreadIn(scopeProjectRef(environmentId, project.id));
      else await startBotThread({ environmentId, bot });
    });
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

  const isUnread = ({ thread }: TabThread) =>
    thread.id !== activeThreadId &&
    hasUnseenCompletion({
      latestRun: thread.latestRun,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        lastVisitedAt[scopedThreadKey(scopeThreadRef(environmentId, thread.id))],
      ),
    });
  /** What a tab has no room to say: its whole title, its state, then where it belongs. */
  const tooltipOf = (entry: TabThread) => {
    const { thread, under } = entry;
    const project = projects.find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === thread.projectId,
    );
    const origin =
      thread.id === activeThreadId ? props.activeThreadLinkOrigin : thread.linkOrigin?.label;
    return [
      thread.title,
      threadDotLabel(resolveThreadDot(entry.status), m),
      ...(project === undefined
        ? []
        : [
            project.isScratch
              ? gt`No project`
              : resolveProjectDisplayTitle(project, projects, groupingSettings),
          ]),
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

  const byId = new Map(tabs.map((tab) => [tab.thread.id as string, tab]));
  return (
    <div
      className="@container/tabs flex min-w-0 flex-1 items-center gap-2"
      // The rest of the row stands for the open thread: a bot's main chat has no tab to click.
      onContextMenu={(event) => {
        if (activeShell !== null) openMenuAt(event, activeThreadId);
      }}
    >
      <OpenBot environmentId={environmentId} bot={bot} />
      <div
        ref={rowRef}
        data-thread-tabs
        className="flex min-w-0 flex-1 items-center gap-0.5 text-nd-control"
      >
        {shownIds.length === 0 ? null : (
          <TabRow
            value={openTab?.thread.id ?? ""}
            onValueChange={(id: string) => {
              const entry = byId.get(id);
              if (entry !== undefined) openThread(entry.thread.id);
            }}
            label={bot === null ? gt`Threads` : gt`${{ name: bot.name }}'s threads`}
          >
            {shownIds.map((id) => {
              const entry = byId.get(id);
              if (entry === undefined) return null;
              return id === editedId && renaming !== null ? (
                <div
                  key={id}
                  className="flex h-(--nd-control-height) min-w-0 items-center gap-1.5 rounded-nd-control border border-nd-line-selected bg-nd-selected px-2"
                  style={{ width: widths.get(id) }}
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
                  entry={entry}
                  width={widths.get(id)}
                  unread={isUnread(entry)}
                  tooltip={tooltipOf(entry)}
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
            onOpen={(entry) => openThread(entry.thread.id)}
            onContextMenu={(event, entry) => openMenuAt(event, entry.thread.id)}
          />
        )}
        <SharedTooltipTrigger
          label={bot === null ? gt`New thread` : gt`New thread with ${{ name: bot.name }}`}
          render={
            <RowButton
              aria-label={bot === null ? gt`New thread` : gt`New thread with ${{ name: bot.name }}`}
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
export function ThreadTabs(props: ChatHeaderProps) {
  useBotPanelTab(props);
  return props.isServerThread ? <OpenThreadTabs {...props} /> : <DraftTab {...props} />;
}
