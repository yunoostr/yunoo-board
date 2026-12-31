import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotId,
  type EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@yunoo/contracts";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@yunoo/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, LaptopIcon } from "lucide-react";
import {
  memo,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { isTrailingDoubleClick } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { StillBotAvatar } from "../bots/BotAvatar";
import { MiddleTruncate } from "../ui/middle-truncate";
import { toastManager } from "../ui/toast";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { useRightPanelStore } from "~/rightPanelStore";
import { readLocalApi } from "~/localApi";
import { useProjects } from "../../state/entities";
import { useBotsOf } from "../../state/bots";
import { useEnvironment } from "../../state/environments";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useAppFrame } from "../new-design/appFrameSlots";
import { textDirection } from "~/textDirection";
import { useClientSettings } from "../../hooks/useSettings";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface ChatHeaderProps {
  activeThreadEnvironmentId: EnvironmentId;
  activeThreadId: ThreadId;
  activeThreadTitle: string;
  activeThreadLinkOrigin?: string | null | undefined;
  isServerThread: boolean;
  activeProject: EnvironmentProject | null;
  parentThreadLink: { threadId: ThreadId; title: string } | null;
  onOpenThread: (threadId: ThreadId) => void;
  rightPanelOpen: boolean;
  onNewThreadInProject: () => void;
  onOpenProjectSettings?: (() => void) | undefined;
  onFindInThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
  /** The thread's bot, or the bot picked for a draft. */
  threadBotId: BotId | null;
  /**
   * Whether the bot's tab may open the panel by itself: wide layout, proactive panels on. Null
   * while the settings load: the tab waits for them.
   */
  autoOpenBotTab: boolean | null;
  /** "Open in" for a bot's chat, which shows its machine and folder in the header. */
  botOpenIn?: ReactNode;
}

/**
 * The bot whose main chat this is (`bot.mainThreadId`), or a draft's bot; null on any other
 * thread. `tab`: the bot's panel tab belongs on its main chat.
 */
function useHomeBot(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  botId: BotId | null,
  isServerThread: boolean,
): { readonly bot: Bot | null; readonly tab: boolean; readonly known: boolean } {
  const { bots, loaded } = useBotsOf(botId === null ? null : environmentId);
  const bot = bots.find((candidate) => candidate.id === botId) ?? null;
  // Until the bots have arrived, nothing says whether this is the bot's chat.
  const known = botId === null || loaded;
  if (bot === null) return { bot: null, tab: false, known };
  if (!isServerThread) return { bot, tab: false, known };
  return bot.mainThreadId === threadId
    ? { bot, tab: true, known }
    : { bot: null, tab: false, known };
}

/**
 * A bot's chat carries its machine and "Open in" in the header, so its details card opens from
 * there instead of sitting on the canvas. Until the bots arrive, the card stays off the canvas
 * too: showing it would move it into a popover as soon as they do.
 */
export function useDetailsCardInline(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  botId: BotId | null,
  isServerThread: boolean,
): boolean {
  const { tab, known } = useHomeBot(environmentId, threadId, botId, isServerThread);
  return known && !tab;
}

/** Puts the bot's own tab in the right panel of its main chat, and takes it off any other thread. */
export function useBotPanelTab({
  activeThreadEnvironmentId,
  activeThreadId,
  isServerThread,
  threadBotId,
  autoOpenBotTab,
}: Pick<
  ChatHeaderProps,
  | "activeThreadEnvironmentId"
  | "activeThreadId"
  | "isServerThread"
  | "threadBotId"
  | "autoOpenBotTab"
>): Bot | null {
  const {
    bot: homeBot,
    tab: botTab,
    known: botKnown,
  } = useHomeBot(activeThreadEnvironmentId, activeThreadId, threadBotId, isServerThread);
  const tabBotId = botTab && homeBot !== null ? homeBot.id : null;
  // The settings decide whether the tab may open the panel; the bots and threads, where it goes.
  const botTabReady = autoOpenBotTab !== null && botKnown;
  // The name and the open rule are read when the tab is placed, so a resize or a renamed bot
  // never brings back a tab closed on this chat.
  const syncBotTab = useEffectEvent((threadRef: ScopedThreadRef, botId: BotId | null) => {
    useRightPanelStore
      .getState()
      .syncBotTab(
        threadRef,
        botId === null || homeBot === null ? null : { id: botId, name: homeBot.name },
        autoOpenBotTab === true,
      );
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- places or removes the bot's tab in this chat's panel, an external store
  useEffect(() => {
    if (!botTabReady) return;
    syncBotTab(scopeThreadRef(activeThreadEnvironmentId, activeThreadId), tabBotId);
  }, [activeThreadEnvironmentId, activeThreadId, tabBotId, botTabReady]);
  return homeBot;
}

export function resolveRenameCommit(input: {
  readonly title: string;
  readonly originalTitle: string;
}): { action: "commit"; title: string } | { action: "reject-empty" } | { action: "noop" } {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) return { action: "reject-empty" };
  if (trimmed === input.originalTitle) return { action: "noop" };
  return { action: "commit", title: trimmed };
}

export const ChatHeader = memo(function ChatHeader({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  activeThreadLinkOrigin,
  isServerThread,
  activeProject,
  parentThreadLink,
  onOpenThread,
  rightPanelOpen,
  onNewThreadInProject,
  onOpenProjectSettings,
  onFindInThread,
  threadBotId,
  autoOpenBotTab,
  botOpenIn,
}: ChatHeaderProps) {
  const gt = useGT();
  const navigate = useNavigate();
  // The panel controls lie over the header's end. The new frame gives them a place of their own.
  const framed = useAppFrame() !== null;
  const controlsInset = framed ? undefined : rightPanelOpen ? "pr-10" : "pr-24";
  const homeBot = useBotPanelTab({
    activeThreadEnvironmentId,
    activeThreadId,
    isServerThread,
    threadBotId,
    autoOpenBotTab,
  });
  const machineLabel = useEnvironment(activeThreadEnvironmentId)?.label ?? null;
  const projects = useProjects();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const activeProjectName = activeProject
    ? activeProject.isScratch
      ? gt`No project`
      : resolveProjectDisplayTitle(activeProject, projects, projectGroupingSettings)
    : undefined;
  const activeProjectCwd = activeProject?.workspaceRoot ?? null;
  const interfaceFont = useClientSettings((settings) => settings.fontFamilySans);
  const breadcrumbContainerRef = useRef<HTMLDivElement>(null);
  const [collapseParentTitle, setCollapseParentTitle] = useState(false);
  const activeThreadRef = scopeThreadRef(activeThreadEnvironmentId, activeThreadId);
  const canOperateThread = useEnvironmentScope(
    activeThreadEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState<{
    threadId: ThreadId;
    environmentId: EnvironmentId;
    title: string;
  } | null>(null);
  if (
    renaming !== null &&
    (renaming.threadId !== activeThreadId ||
      renaming.environmentId !== activeThreadEnvironmentId ||
      !canOperateThread)
  ) {
    setRenaming(null);
  }
  const renamingTitle =
    canOperateThread &&
    renaming?.threadId === activeThreadId &&
    renaming.environmentId === activeThreadEnvironmentId
      ? renaming.title
      : null;
  const isRenamingTitle = renamingTitle !== null;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the breadcrumb list DOM via ResizeObserver, a frame and font loads to collapse the parent title
  useEffect(() => {
    const list = breadcrumbContainerRef.current?.querySelector("ol");
    if (!list || !parentThreadLink) return;
    const measure = () => {
      const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
      const width = Array.from(list.children).reduce(
        (total, item) => {
          const label = item.querySelector('[data-slot="workspace-breadcrumb-text"]');
          const ellipsis = item.querySelector("[data-parent-breadcrumb-ellipsis]");
          return (
            total +
            (item.firstElementChild?.getBoundingClientRect().width ?? 0) +
            (label && getComputedStyle(label).maxWidth === "none"
              ? label.scrollWidth - label.clientWidth
              : 0) -
            (ellipsis?.getBoundingClientRect().width ?? 0)
          );
        },
        gap * (list.children.length - 1),
      );
      setCollapseParentTitle(width > list.clientWidth);
    };
    measure();
    const frame = requestAnimationFrame(measure);
    document.fonts.addEventListener("loadingdone", measure);
    const stopObserving = observeResize(list, measure);
    return () => {
      cancelAnimationFrame(frame);
      document.fonts.removeEventListener("loadingdone", measure);
      stopObserving();
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Title, font and rename changes resize the breadcrumb text without resizing the list, so it re-measures.
    activeProjectName,
    activeThreadTitle,
    parentThreadLink,
    interfaceFont,
    isRenamingTitle,
  ]);
  const renameCommittedRef = useRef(false);
  const titleButtonRef = useRef<HTMLButtonElement>(null);
  const startRename = () => {
    if (
      !isServerThread ||
      !readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)
    )
      return;
    renameCommittedRef.current = false;
    setRenaming({
      environmentId: activeThreadEnvironmentId,
      threadId: activeThreadId,
      title: activeThreadTitle,
    });
  };
  const closeRename = () => {
    flushSync(() => setRenaming(null));
    titleButtonRef.current?.focus({ preventScroll: true });
  };
  const commitRename = (title: string) => {
    setRenaming(null);
    if (!readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)) return;
    const resolution = resolveRenameCommit({
      title,
      originalTitle: renamingTitle ?? activeThreadTitle,
    });
    if (resolution.action === "reject-empty") {
      toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
      return;
    }
    if (resolution.action === "noop") return;
    void updateThreadMetadata({
      environmentId: activeThreadEnvironmentId,
      input: { threadId: activeThreadId, title: resolution.title },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Failed to rename thread`,
          description: error instanceof Error ? error.message : gt`An error occurred.`,
        });
      }
    });
  };
  const { openMenu, closeMenu } = useThreadActionMenu({
    threadRef: isServerThread ? activeThreadRef : null,
    projectCwd: activeProjectCwd,
    onStartRename: startRename,
    onFind: onFindInThread,
  });
  const openMenuFromTitle = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (isTrailingDoubleClick(event.detail)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    openMenu({ x: rect.left, y: rect.bottom + 4 }, contextMenuSourceOf(event));
  };
  // A native menu takes the second click, so only the in-page menu lets a double-click reach here.
  const handleTitleDoubleClick = (event: ReactMouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("[data-thread-title-chevron]") !== null) return;
    closeMenu();
    startRename();
  };
  const handleHeaderContextMenu = (event: ReactMouseEvent) => {
    if (renamingTitle !== null) return;
    if (!isServerThread && onOpenProjectSettings === undefined) return;
    event.preventDefault();
    if (!isServerThread) {
      const api = readLocalApi();
      if (!api) return;
      void api.contextMenu
        .show(
          [{ id: "project-settings", label: gt`Project settings`, icon: "settings" }],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        )
        .then((action) => {
          if (action === "project-settings") onOpenProjectSettings?.();
        });
      return;
    }
    openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      renameCommittedRef.current = true;
      commitRename(event.currentTarget.value);
      closeRename();
    } else if (event.key === "Escape") {
      event.preventDefault();
      renameCommittedRef.current = true;
      closeRename();
    }
  };
  // A bot's chat is named after the bot, with its role, its machine and a way to its profile.
  if (homeBot !== null && renamingTitle === null) {
    const name = (
      <>
        <StillBotAvatar environmentId={activeThreadEnvironmentId} bot={homeBot} size={16} />
        <WorkspaceBreadcrumbText>{homeBot.name}</WorkspaceBreadcrumbText>
        {homeBot.role ? (
          // One line, after a break opportunity: a role that does not fit whole wraps out of sight.
          <span
            data-bot-role-line
            className="block h-lh min-w-0 flex-1 overflow-hidden text-secondary-label"
          >
            {"\u200B"}
            <span className="inline-block whitespace-nowrap">{homeBot.role}</span>
          </span>
        ) : null}
      </>
    );
    return (
      <div
        className={cn(
          "@container/header-actions flex min-w-0 flex-1 items-center gap-2 sm:gap-3",
          controlsInset,
        )}
        onContextMenu={handleHeaderContextMenu}
      >
        <WorkspaceBreadcrumb ariaLabel={gt`Thread breadcrumb`} className="min-w-0 flex-1">
          <WorkspaceBreadcrumbItem>
            <Link
              to="/bots"
              className="rounded-sm transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <WorkspaceBreadcrumbText>
                <T>Bots</T>
              </WorkspaceBreadcrumbText>
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbSeparator>
          <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
            <h2 className="min-w-0">
              {isServerThread ? (
                <button
                  ref={titleButtonRef}
                  type="button"
                  aria-label={gt`Thread actions for ${{ title: activeThreadTitle }}`}
                  aria-haspopup="menu"
                  onClick={openMenuFromTitle}
                  className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {name}
                </button>
              ) : (
                <span className="inline-flex min-w-0 max-w-full items-center gap-2">{name}</span>
              )}
            </h2>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="hidden min-w-0 shrink-0 items-center gap-1 [-webkit-app-region:no-drag] @xs/header-actions:flex">
          {machineLabel ? (
            <span className="hidden items-center gap-1.5 px-1.5 text-xs text-muted-foreground @2xl/header-actions:flex">
              <LaptopIcon aria-hidden className="size-3.5" />
              <span className="max-w-40 truncate">{machineLabel}</span>
            </span>
          ) : null}
          {botOpenIn}
        </div>
        <Button
          variant="ghost"
          size="compact"
          onClick={() =>
            void navigate({
              to: "/bots/$environmentId/$botId/profile",
              params: { environmentId: activeThreadEnvironmentId, botId: homeBot.id },
            })
          }
        >
          {gt({ context: "button, opens the bot's profile and settings" })`Settings`}
        </Button>
      </div>
    );
  }
  return (
    <div
      ref={breadcrumbContainerRef}
      className={cn("flex min-w-0 flex-1 items-center gap-2 sm:gap-3", controlsInset)}
      onContextMenu={handleHeaderContextMenu}
    >
      <WorkspaceBreadcrumb
        ariaLabel={gt`Thread breadcrumb`}
        className="flex-1 overflow-clip [overflow-clip-margin:2px]"
      >
        {activeProject ? (
          <>
            <WorkspaceBreadcrumbItem className="shrink">
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt`New thread in ${{ project: activeProjectName }}`}
                    onClick={onNewThreadInProject}
                    className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
                label={
                  <>
                    <T>
                      New thread in <Var>{activeProjectName}</Var>
                    </T>
                  </>
                }
              >
                <ProjectFavicon project={activeProject} className="size-3.5" />
                <MiddleTruncate
                  data-slot="workspace-breadcrumb-text"
                  value={activeProjectName ?? ""}
                  showTitle={false}
                  variant="cap-aligned"
                />
              </SharedTooltipTrigger>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbSeparator>
          </>
        ) : null}
        {parentThreadLink ? (
          <>
            <WorkspaceBreadcrumbItem>
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt`Open parent thread: ${{ title: parentThreadLink.title }}`}
                    onClick={() => onOpenThread(parentThreadLink.threadId)}
                    className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
                label={parentThreadLink.title}
              >
                <WorkspaceBreadcrumbText
                  aria-hidden
                  className={collapseParentTitle ? "w-0" : undefined}
                >
                  {parentThreadLink.title}
                </WorkspaceBreadcrumbText>
                {collapseParentTitle ? (
                  <span aria-hidden data-parent-breadcrumb-ellipsis>
                    ...
                  </span>
                ) : null}
              </SharedTooltipTrigger>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbSeparator>
          </>
        ) : null}
        <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
          {renamingTitle !== null ? (
            <input
              autoFocus
              dir="auto"
              aria-label={gt`Thread title`}
              className="min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
              defaultValue={renamingTitle}
              onBlur={(event) => {
                if (renameCommittedRef.current) return;
                if (
                  event.relatedTarget instanceof HTMLElement &&
                  event.relatedTarget.closest("button")
                ) {
                  setRenaming(null);
                  return;
                }
                commitRename(event.currentTarget.value);
              }}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={handleRenameKeyDown}
            />
          ) : isServerThread ? (
            <SharedTooltipTrigger
              render={
                <button
                  ref={titleButtonRef}
                  type="button"
                  aria-label={gt`Thread actions for ${{ title: activeThreadTitle }}`}
                  aria-haspopup="menu"
                  onClick={openMenuFromTitle}
                  onDoubleClick={canOperateThread ? handleTitleDoubleClick : undefined}
                  className="group/thread-title inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
              label={activeThreadTitle}
            >
              <h2 className="min-w-0" dir={textDirection(activeThreadTitle)}>
                <WorkspaceBreadcrumbText>{activeThreadTitle}</WorkspaceBreadcrumbText>
              </h2>
              <ChevronDownIcon
                aria-hidden
                data-thread-title-chevron
                className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100"
              />
            </SharedTooltipTrigger>
          ) : (
            <SharedTooltipTrigger
              render={
                <h2
                  aria-label={activeThreadTitle}
                  className="min-w-0 flex-1"
                  dir={textDirection(activeThreadTitle)}
                />
              }
              label={activeThreadTitle}
            >
              <WorkspaceBreadcrumbText>{activeThreadTitle}</WorkspaceBreadcrumbText>
            </SharedTooltipTrigger>
          )}
          {renamingTitle === null && activeThreadLinkOrigin ? (
            <SharedTooltipTrigger
              render={<Badge variant="info" size="sm" />}
              label={
                <>
                  <T>
                    Started by an agent on <Var>{activeThreadLinkOrigin}</Var> through a linked
                    environment.
                  </T>
                </>
              }
            >
              <T>
                From <Var>{activeThreadLinkOrigin}</Var>
              </T>
            </SharedTooltipTrigger>
          ) : null}
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
    </div>
  );
});
