import { useGT } from "gt-react";
import { createContext, type ReactNode, use } from "react";
import type { ContextMenuSource, ScopedThreadRef } from "@yunoo/contracts";
import { scopeThreadRef, scopedThreadKey } from "@yunoo/client-runtime/environment";
import { hasUnseenCompletion } from "@yunoo/client-runtime/state/thread-status";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { cn } from "~/lib/utils";
import { useUiStateStore } from "~/uiStateStore";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { ThreadDot, useThreadDot } from "../ThreadDot";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ThreadRenameInput } from "./SidebarThreadRow";

/** What a bot thread row borrows from the thread list: its right-click menu and its rename in place. */
export interface BotThreadActions {
  onContextMenu: (
    threadRef: ScopedThreadRef,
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
export const BotThreadActionsContext = createContext<BotThreadActions | null>(null);

export function BotThreadButton(props: {
  thread: BotThread;
  /** Shown at the end of the row, such as the face of the bot a pinned thread belongs to. */
  trailing: ReactNode;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const actions = use(BotThreadActionsContext);
  const { thread } = props;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const dot = useThreadDot(thread);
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
  // One tooltip per row, on hover and keyboard focus: the state, then the project.
  const tooltip = project === null ? dot.label : `${dot.label}\n${project.name}`;
  const button = (
    <button
      type="button"
      data-testid={`sidebar-bot-thread-${thread.id}`}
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
      className="flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-0.5 text-left text-sm text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
    />
  );
  const content = (
    <>
      <ThreadDot {...dot} />{" "}
      <span className="flex min-w-0 flex-col">
        <span className={cn("truncate", isUnread && "font-semibold")}>{thread.title}</span>
      </span>{" "}
      {/* The row shows the dot alone; the tooltip and this text say the rest. */}
      {isUnread ? <span className="sr-only">{gt`Unread`} </span> : null}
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
