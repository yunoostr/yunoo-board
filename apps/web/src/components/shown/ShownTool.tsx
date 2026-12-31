/**
 * What an agent made or showed in one of Yunoo's tools, told the same way by the card of the chat
 * and by the floating view, with the way to it.
 */
import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import { AuthFilesystemReadScope, type ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  DiffIcon,
  GlobeIcon,
  type IconComponent,
  PencilRulerIcon,
  ShapesIcon,
  TerminalIcon,
} from "~/icons";
import type { ReactNode } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { toastManager } from "~/components/ui/toast";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { openPullRequestTarget, pullRequestLinkPanelTarget } from "~/lib/openPullRequestLink";
import type { ShownItem } from "~/previewMiniPlayerStore";
import { previewNavStatus, readThreadPreviewState, setActivePreviewTab } from "~/previewStateStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { designEnvironment } from "~/state/design";
import { readProject, readThreadShell, useServerConfigs } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { filesystemEnvironment } from "~/state/filesystem";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useKnownTerminalSessions } from "~/state/terminalSessions";
import { workspaceRelativeFilePath } from "@yunoo/shared/path";
import { pageAddress, parseUrl } from "@yunoo/shared/url";

import { fileKindPresentation } from "../chat/ReplyDeliverables.logic";
import { openDesignAt } from "../design/mini/openDesign";
import { dockFloatingPreviewInPanel } from "../preview/agentOpenedPreviews";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

export interface ShownView {
  readonly Icon: IconComponent;
  /** The name of the tool. */
  readonly tool: ReactNode;
  readonly name: string;
  /** Why it leads nowhere any more. */
  readonly gone?: ReactNode;
  /** Absent when it leads nowhere. */
  readonly way?: { readonly label: string; readonly open: () => void };
}

interface Props<Tool extends NonNullable<ShownItem["target"]>["tool"]> {
  /** The thread whose side panel opens the tool. Null where a chat is only read. */
  readonly panelRef: ScopedThreadRef | null;
  readonly item: ShownItem;
  readonly target: Extract<ShownItem["target"], { readonly tool: Tool }>;
  readonly children: (view: ShownView) => ReactNode;
}

export function ShownTool({
  panelRef,
  item,
  children,
}: Pick<Props<never>, "panelRef" | "item" | "children">) {
  const { target } = item;
  const shared = { panelRef, item, children };
  switch (target?.tool) {
    case "design":
      return <DesignShown {...shared} target={target} />;
    case "browser":
      return <PageShown {...shared} target={target} />;
    case "file":
      return <FileShown {...shared} target={target} />;
    case "changes":
      return <ChangesShown {...shared} target={target} />;
    case "terminal":
      return <TerminalShown {...shared} target={target} />;
    case "pull-request":
      return <PullRequestShown {...shared} target={target} />;
    case undefined:
      return children({
        Icon: ShapesIcon,
        tool: null,
        name: item.name,
        gone: <T>Update Yunoo to open this</T>,
      });
  }
}

/** The way to a tool in the side panel, where the floating view of it gives its place. */
const beside = (
  panelRef: ScopedThreadRef,
  label: string,
  open: () => void,
): Pick<ShownView, "way"> => ({
  way: {
    label,
    open: () => {
      open();
      dockFloatingPreviewInPanel(panelRef);
    },
  },
});

function DesignShown({ panelRef, item, target, children }: Props<"design">) {
  const gt = useGT();
  const configs = useServerConfigs();
  const config = panelRef === null ? undefined : configs.get(panelRef.environmentId);
  const pages = useEnvironmentQuery(
    panelRef !== null && config?.environment.capabilities.designPages === true
      ? designEnvironment.pages({
          environmentId: panelRef.environmentId,
          input: { target: { type: "thread", threadId: target.threadId } },
        })
      : null,
  ).data?.pages;
  const page = pages?.find(({ id }) => id === target.pageId);
  const isDeleted = pages !== undefined && page === undefined;
  const name = (page === undefined ? item.name : page.name) || gt`Untitled`;
  return children({
    Icon: PencilRulerIcon,
    tool: <T>Design</T>,
    name,
    ...(isDeleted && { gone: <T>This page was deleted</T> }),
    ...(!isDeleted &&
      panelRef !== null &&
      beside(panelRef, gt`Open ${{ name }} in Design`, () => openDesignAt(panelRef, target))),
  });
}

/** Whether a tab is on a page now: a click in it, or the person, may have led it elsewhere. */
function isTabOn(ref: ScopedThreadRef, tabId: string, url: string): boolean {
  const { sessions, desktopByTabId } = readThreadPreviewState(ref);
  const status = previewNavStatus(sessions[tabId] ?? null, desktopByTabId[tabId] ?? null);
  return (
    sessions[tabId] !== undefined &&
    status._tag !== "Idle" &&
    pageAddress(status.url)?.href === pageAddress(url)?.href
  );
}

/** The addresses being opened: a second click waits for the tab of the first one. */
const opening = new Set<string>();

function PageShown({ panelRef, item: { name }, target, children }: Props<"browser">) {
  const gt = useGT();
  const openLink = useOpenLink(panelRef);
  const { tabId, url } = target;
  const open = (ref: ScopedThreadRef) => {
    // The tab of the bot if it is still on that page, else any other tab there, else a new one.
    const tabs = Object.keys(readThreadPreviewState(ref).sessions);
    const there = [...(tabId === undefined ? [] : [tabId]), ...tabs].find((tab) =>
      isTabOn(ref, tab, url),
    );
    if (there !== undefined) {
      setActivePreviewTab(ref, there);
      useRightPanelStore.getState().openBrowser(ref, there);
      return;
    }
    const key = `${scopedThreadKey(ref)} ${url}`;
    if (opening.has(key)) return;
    opening.add(key);
    openLink(url, { inApp: true })
      .catch((error: unknown) => {
        console.error(error);
        toastManager.add({ type: "error", title: gt`Unable to open link in browser` });
      })
      .finally(() => opening.delete(key));
  };
  return children({
    Icon: GlobeIcon,
    tool: parseUrl(url)?.host ?? <T>Browser</T>,
    name,
    ...(panelRef !== null &&
      beside(panelRef, gt`Open ${{ name }} in the browser`, () => open(panelRef))),
  });
}

/** The folder a thread works in, which its panel names files from. */
function threadFolder(ref: ScopedThreadRef): string | undefined {
  const thread = readThreadShell(ref);
  if (thread === null) return undefined;
  const { environmentId } = ref;
  return (
    thread.worktreePath ??
    readProject({ environmentId, projectId: thread.projectId })?.workspaceRoot
  );
}

function FileShown({ panelRef, item: { name }, target, children }: Props<"file">) {
  const gt = useGT();
  const { path } = target;
  const canRead = useEnvironmentScope(panelRef?.environmentId ?? null, AuthFilesystemReadScope);
  const file = useEnvironmentQuery(
    panelRef !== null && canRead
      ? filesystemEnvironment.getMetadata({
          environmentId: panelRef.environmentId,
          input: { paths: [path] },
        })
      : null,
  );
  // The file may go after the card was read: it is looked at again when the person comes back.
  useLiveRefresh(file.isPending ? null : file.refresh, {
    enabled: panelRef !== null && canRead,
    key: `shown-file ${panelRef?.environmentId} ${path}`,
    intervalMs: null,
  });
  const entries = file.data?.entries;
  const isGone = entries !== undefined && entries[0]?.kind !== "file";
  return children({
    Icon: fileKindPresentation(name).Icon,
    tool: <T>File</T>,
    name,
    ...(isGone && { gone: <T>This file no longer exists</T> }),
    ...(!isGone &&
      canRead &&
      panelRef !== null &&
      beside(panelRef, gt`Open ${{ name }}`, () =>
        useRightPanelStore
          .getState()
          .openFile(panelRef, workspaceRelativeFilePath(path, threadFolder(panelRef)) ?? path),
      )),
  });
}

function ChangesShown({ panelRef, item, children }: Props<"changes">) {
  const gt = useGT();
  return children({
    Icon: DiffIcon,
    tool: <T>Changes</T>,
    name: gt`Changes of this thread`,
    // The panel of a side chat has the changes of the thread beside it.
    ...(panelRef !== null &&
      panelRef.threadId === item.threadId &&
      beside(panelRef, gt`Open the changes`, () =>
        useRightPanelStore.getState().open(panelRef, "diff"),
      )),
  });
}

function TerminalShown({ panelRef, item, target, children }: Props<"terminal">) {
  const gt = useGT();
  const { terminalId } = target;
  const isOwn = panelRef !== null && panelRef.threadId === item.threadId;
  const sessions = useKnownTerminalSessions({
    environmentId: isOwn ? panelRef.environmentId : null,
    threadId: isOwn ? panelRef.threadId : null,
  });
  // The panel starts a terminal it does not know: only one that is still there is opened.
  const isOpen = sessions?.some((session) => session.target.terminalId === terminalId) === true;
  const { name } = item;
  return children({
    Icon: TerminalIcon,
    tool: <T>Terminal</T>,
    name,
    ...(sessions !== null && !isOpen && { gone: <T>This terminal was closed</T> }),
    ...(isOwn &&
      isOpen &&
      beside(panelRef, gt`Open ${{ name }}`, () =>
        useRightPanelStore.getState().openTerminal(panelRef, terminalId),
      )),
  });
}

function PullRequestShown({ panelRef, item, target, children }: Props<"pull-request">) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const openLink = useOpenLink(panelRef);
  const { url } = target;
  const { name } = item;
  const open = (ref: ScopedThreadRef) => {
    const { environmentId } = ref;
    const pullRequest = pullRequestLinkPanelTarget({
      url,
      environmentId,
      projectId: readThreadShell({ environmentId, threadId: item.threadId })?.projectId,
      primaryEnvironmentId,
      lendHostProject: true,
    });
    if (pullRequest !== null) {
      openPullRequestTarget(ref, pullRequest, url);
      return;
    }
    openLink(url, { inApp: true }).catch((error: unknown) => {
      console.error(error);
      toastManager.add({ type: "error", title: gt`Unable to open link in browser` });
    });
  };
  return children({
    Icon: PullRequestGlyph.pullRequest,
    tool: <T>Pull request</T>,
    name,
    ...(panelRef !== null && beside(panelRef, gt`Open ${{ name }}`, () => open(panelRef))),
  });
}
