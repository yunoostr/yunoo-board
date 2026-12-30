import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  resolveOlderSettledScopes,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@yunoo/client-runtime/state/thread-list";
import { createContext, use, useMemo, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { useNowMinuteMs } from "../../lib/clock";
import { useStableCallback } from "../../lib/useStableCallback";
import { uuidv4 } from "../../lib/uuid";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useThreadsWithoutBot } from "../../state/bot-directory";
import { type EnvironmentSelection, isSelected } from "../../state/bot-directory.logic";
import { useProjects } from "../../state/entities";
import {
  showMoreOlderSettled,
  useOlderSettledShelf,
  useOlderSettledShelfGrowth,
} from "../../state/olderSettledShelf";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { environmentThreadShells } from "../../state/threads";
import {
  type PendingNewTask,
  useLaunchingThreads,
  usePendingNewTasks,
} from "../../state/use-pending-new-tasks";
import { usePendingTaskListActions } from "../home/usePendingTaskListActions";
import { useThreadListActions } from "../home/useThreadListActions";
import { useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { useOpenThreadPullRequests } from "../threads/use-open-thread-pull-requests";
import { inProjects, orderWithoutBotThreads, type WithoutBotSection } from "./bots-list.logic";
import type { BotsProjectFilter } from "./useBotsProjectFilter";

type ThreadRoute = ReactNavigation.RootParamList["Thread"];
type ThreadActions = ReturnType<typeof useThreadListActions>;

/**
 * The threads without a bot and the tasks waiting to be sent, of the chosen environments and
 * project, in the order of a messenger: pinned first, then the newest. `showMore` loads the
 * older settled threads a page at a time.
 */
export function useWithoutBotSection(
  selection: EnvironmentSelection,
  collapsed: boolean,
  filter: BotsProjectFilter,
  searching: boolean,
  /** Narrows the list to a set of bots, whose threads and tasks these tell. */
  here?: {
    readonly thread: (thread: BotThread) => boolean;
    readonly pending: (task: PendingNewTask) => boolean;
  },
) {
  const listed = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const queuedThreadKeys = useQueuedThreadKeys();
  const nowIso = new Date(useNowMinuteMs()).toISOString();
  const { projectKeys, projectRefs } = filter;
  // A task being sent is listed as working from the start, as in the old list.
  const everyThread = inProjects(
    useThreadsWithoutBot(selection, useLaunchingThreads(listed)),
    projectKeys,
  );
  const threads = here ? everyThread.filter(here.thread) : everyThread;
  const everyPending = inProjects(
    usePendingNewTasks().filter((task) => isSelected(selection, task.environmentId)),
    projectKeys,
  );
  const pending = here ? everyPending.filter(here.pending) : everyPending;
  const projects = useProjects();
  const titles = useMemo(
    () =>
      new Map(
        projects.map((project) => [
          scopedProjectKey(project.environmentId, project.id),
          project.title,
        ]),
      ),
    [projects],
  );
  const scopes = useMemo(
    () =>
      resolveOlderSettledScopes({
        environmentIds:
          selection === null ? [...environments.settlementEnvironmentIds] : [selection].flat(),
        projectRefs,
      }),
    [selection, environments.settlementEnvironmentIds, projectRefs],
  );
  const scopeKey = `${selection ?? "all"}:${filter.selectedKey ?? "all"}`;
  const [shown, setShown] = useState({ scopeKey, limit: THREAD_LIST_SETTLED_INITIAL_COUNT });
  const settledLimit =
    shown.scopeKey === scopeKey ? shown.limit : THREAD_LIST_SETTLED_INITIAL_COUNT;
  // A search lists only matches, so the shelf would page forever; loaded pages stay.
  const shelf = useOlderSettledShelf({
    scopes,
    expanded: true,
    visibleCount: searching ? 0 : settledLimit,
  });
  const ordered = orderWithoutBotThreads({
    threads,
    now: nowIso,
    settlementEnvironmentIds: environments.settlementEnvironmentIds,
    snoozeEnvironmentIds: environments.snoozeEnvironmentIds,
    queuedThreadKeys,
    settledLimit,
    isListedSettled: shelf.isListed,
    unloadedSettledCount: shelf.unloadedCount(
      everyThread.filter((thread) =>
        scopes.some(
          (scope) =>
            scope.environmentId === thread.environmentId &&
            (scope.projectIds === null || scope.projectIds.includes(thread.projectId)),
        ),
      ),
    ),
  });
  useOlderSettledShelfGrowth(shelf, ordered.listedSettledThreads);
  const showMore = () =>
    showMoreOlderSettled(shelf, () =>
      setShown({ scopeKey, limit: settledLimit + THREAD_LIST_SETTLED_PAGE_COUNT }),
    );
  const section: WithoutBotSection = {
    threads: ordered.threads,
    pending,
    collapsed,
    projectTitle: (environmentId, projectId) =>
      titles.get(scopedProjectKey(environmentId, projectId)) ?? null,
    hiddenSettledCount: ordered.hiddenSettledCount,
    olderState: shelf.loading ? "loading" : shelf.failed ? "failed" : null,
    filteredProject: filter.title,
  };
  return { section, showMore };
}

/** What a row of the section does, shared by its rows so each swipe closes the one before. */
export interface ThreadRowActions extends ThreadActions {
  readonly openThread: (thread: EnvironmentThreadShell) => void;
  readonly newThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly openThreadPullRequests: ReturnType<typeof useOpenThreadPullRequests>;
  readonly openPendingTask: (task: PendingNewTask) => void;
  readonly deletePendingTask: (task: PendingNewTask) => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  /** Lets a row's swipe start together with the list's own scroll. */
  readonly scrollGesture: ReturnType<typeof useNativeGesture>;
}

/** Whether threads are being selected, and which ones are. */
export interface ThreadRowSelection {
  readonly mode: boolean;
  readonly selectedKeys: ReadonlySet<string>;
  readonly start: (thread: EnvironmentThreadShell) => void;
  readonly toggle: (thread: EnvironmentThreadShell) => void;
}

export const ThreadRowSelectionContext = createContext<ThreadRowSelection | null>(null);

export function useThreadRowSelection(): ThreadRowSelection {
  const selection = use(ThreadRowSelectionContext);
  if (selection === null) throw new Error("A row of the threads without a bot needs its provider.");
  return selection;
}

export const ThreadRowActionsContext = createContext<ThreadRowActions | null>(null);

export function useThreadRowActions(): ThreadRowActions {
  const actions = use(ThreadRowActionsContext);
  if (actions === null) throw new Error("A row of the threads without a bot needs its provider.");
  return actions;
}

/**
 * What the threads without a bot need from the list around them: the thread actions of the old
 * home list, the swipe that closes when another opens or the list scrolls, and the scroll gate
 * that keeps a swipe from fighting a scroll. `onScroll` is the list's own.
 */
export function useWithoutBotRows(input: {
  readonly onOpenThread: (params: ThreadRoute) => void;
  readonly onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}) {
  const threadActions = useThreadListActions();
  const openThreadPullRequests = useOpenThreadPullRequests();
  const scrollGesture = useNativeGesture();
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const { openPendingTask, confirmDeletePendingTask } = usePendingTaskListActions(
    input.onOpenThread,
  );
  const closeOpenSwipe = useStableCallback(() => openSwipeableRef.current?.close());
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: input.onScroll,
    onScrollBeginDrag: () => openSwipeableRef.current?.close(),
  });
  const openThread = useStableCallback((thread: EnvironmentThreadShell) =>
    input.onOpenThread({
      environmentId: String(thread.environmentId),
      threadId: String(thread.id),
    }),
  );
  const newThreadOnBranch = useStableCallback((thread: EnvironmentThreadShell) =>
    input.onOpenThread({
      draft: {
        requestId: uuidv4(),
        environmentId: String(thread.environmentId),
        projectId: String(thread.projectId),
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      },
    }),
  );
  const openPullRequests = useStableCallback(
    (thread: EnvironmentThreadShell, pr: Parameters<typeof openThreadPullRequests>[1]) => {
      openSwipeableRef.current?.close();
      openThreadPullRequests(thread, pr);
    },
  );
  const onSwipeableWillOpen = useStableCallback((methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) {
      openSwipeableRef.current?.close();
      openSwipeableRef.current = methods;
    }
  });
  const onSwipeableClose = useStableCallback((methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) openSwipeableRef.current = null;
  });
  const actions: ThreadRowActions = {
    ...threadActions,
    openThread,
    newThreadOnBranch,
    openThreadPullRequests: openPullRequests,
    openPendingTask,
    deletePendingTask: confirmDeletePendingTask,
    onSwipeableWillOpen,
    onSwipeableClose,
    scrollGesture,
  };
  return { actions, closeOpenSwipe, scrollGesture, swipeEnabled, scrollGateHandlers };
}
