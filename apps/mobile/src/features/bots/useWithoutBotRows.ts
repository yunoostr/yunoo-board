import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@yunoo/contracts";
import { createContext, use, useMemo, useRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { useStableCallback } from "../../lib/useStableCallback";
import { uuidv4 } from "../../lib/uuid";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useThreadsWithoutBot } from "../../state/bot-directory";
import { useProjects } from "../../state/entities";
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
import type { WithoutBotSection } from "./bots-list.logic";

type ThreadRoute = ReactNavigation.RootParamList["Thread"];
type ThreadActions = ReturnType<typeof useThreadListActions>;

/** The threads without a bot and the tasks waiting to be sent, of the chosen environment. */
export function useWithoutBotSection(
  selection: EnvironmentId | null,
  collapsed: boolean,
  /** The `environment:project` keys to keep; null keeps every project. */
  projectKeys: ReadonlySet<string> | null,
): WithoutBotSection {
  const listed = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  // A task being sent is listed as working from the start, as in the old list.
  const inProjects = (item: { environmentId: EnvironmentId; projectId: ProjectId }) =>
    projectKeys === null || projectKeys.has(scopedProjectKey(item.environmentId, item.projectId));
  const threads = useThreadsWithoutBot(selection, useLaunchingThreads(listed)).filter(inProjects);
  const allPending = usePendingNewTasks();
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
  const pending = allPending.filter(
    (task) => selection === null || task.environmentId === selection,
  );
  return {
    threads,
    pending,
    collapsed,
    projectTitle: (environmentId, projectId) =>
      titles.get(scopedProjectKey(environmentId, projectId)) ?? null,
  };
}

/** What a row of the section does, shared by its rows so each swipe closes the one before. */
export interface WithoutBotRowActions extends ThreadActions {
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
export interface WithoutBotRowSelection {
  readonly mode: boolean;
  readonly selectedKeys: ReadonlySet<string>;
  readonly start: (thread: EnvironmentThreadShell) => void;
  readonly toggle: (thread: EnvironmentThreadShell) => void;
}

export const WithoutBotRowSelectionContext = createContext<WithoutBotRowSelection | null>(null);

export function useWithoutBotRowSelection(): WithoutBotRowSelection {
  const selection = use(WithoutBotRowSelectionContext);
  if (selection === null) throw new Error("A row of the threads without a bot needs its provider.");
  return selection;
}

export const WithoutBotRowActionsContext = createContext<WithoutBotRowActions | null>(null);

export function useWithoutBotRowActions(): WithoutBotRowActions {
  const actions = use(WithoutBotRowActionsContext);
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
  const actions: WithoutBotRowActions = {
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
