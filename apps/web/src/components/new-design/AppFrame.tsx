import { useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { syncBrowserChromeTheme } from "../../hooks/useTheme";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { PanelAnimationSuppressionProvider } from "../../panelAnimations";
import {
  MACOS_TRAFFIC_LIGHTS_LEFT_INSET,
  macosDesktopBridge,
  SidebarControl,
  useThreadSidebarFrame,
} from "../AppSidebarLayout";
import { BackgroundThreadAnnouncer } from "../BackgroundThreadAnnouncer";
import { HistorySwipeNavigation } from "../HistorySwipeNavigation";
import { isAppModalPage } from "../sidebar/mainAppLocation";
import { HistoryNavigationButton, SidebarBrand } from "../sidebar/SidebarChrome";
import { Sidebar, SidebarProvider, SidebarRail, useSidebar } from "../ui/sidebar";
import { AppFrameContext, FrameList, type ListTitle } from "./appFrameSlots";
import { BotBar, BotBarActions } from "./BotBar";
import { NewDesignNotice } from "./NewDesignNotice";
import { PageRail } from "./PageRail";
import { railPageOf } from "./railPage";
import { SpaceFormDialog } from "./spaces/SpaceForm";
import { useFollowOpenedSpace } from "./spaces/useSpaceNavigation";

// Kept in step with --nd-rail-width, --nd-sidebar-width, --nd-sidebar-compact-width and --nd-gap in
// new-design.css.
const RAIL_WIDTH = 52;
const BAR_WIDTH = 272;
/** The bar folded to its faces, with the gap after it. */
const FACES_WIDTH = 72;
const GAP = 8;
/** The desktop app centers the macOS window buttons on a row this tall (DesktopWindow.ts). */
const NATIVE_TITLEBAR_HEIGHT = 52;

/** Centers the macOS window buttons on the top row, whatever its height at this window size. */
function centerWindowButtons(row: HTMLElement) {
  const setWindowButtonsOffset = macosDesktopBridge()?.setWindowButtonsOffset;
  if (typeof setWindowButtonsOffset !== "function") return undefined;
  const stop = observeResize([row], () => {
    void setWindowButtonsOffset((row.offsetHeight - NATIVE_TITLEBAR_HEIGHT) / 2);
  });
  return () => {
    stop();
    void setWindowButtonsOffset(0);
  };
}

function TopRowStart({
  title,
  foldable,
  foldsToFaces,
}: {
  readonly title: string | null;
  /** The bar's panel shows under this title, so it can be folded and opened again. */
  readonly foldable: boolean;
  readonly foldsToFaces: boolean;
}) {
  const { state, isMobile } = useSidebar();
  // Settings and Usage always show a panel there, even while the bar is folded.
  const wide = state === "expanded" || !foldable;
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 pr-4 pl-(--nd-titlebar-start)",
        // As wide as the icon column and the bar under it, so the tabs start on the panel's edge.
        wide && !isMobile && "w-[calc(var(--nd-rail-width)+var(--sidebar-width))]",
        foldable &&
          state === "collapsed" &&
          !isMobile &&
          foldsToFaces &&
          "min-w-[calc(var(--nd-rail-width)+var(--sidebar-width-icon))] pr-2",
      )}
    >
      {/* A folded bar has no room for it: it would move the tabs. */}
      {wide && !isMobile ? (
        // In line with the bots under it, or after the window's buttons.
        <div className="shrink-0 [--workspace-titlebar-content-left:max(0px,calc(var(--nd-rail-width)+var(--nd-brand-inset)-var(--nd-titlebar-start)))]">
          <SidebarBrand />
        </div>
      ) : null}
      {title === null ? null : (
        // On a phone's width a page's tabs need the room: they say where one is.
        <h1 className="truncate px-1 text-nd-body font-semibold text-nd-text max-md:order-last max-sm:group-has-data-[slot=nd-tab-row]/top-row:sr-only">
          {title}
        </h1>
      )}
      <span className="flex-1" />
      {title === null ? (
        <div className="flex items-center max-md:hidden">
          <BotBarActions />
        </div>
      ) : foldable && isElectron ? (
        <div className="flex items-center max-md:hidden">
          <HistoryNavigationButton direction="back" />
          <HistoryNavigationButton direction="forward" />
        </div>
      ) : null}
      {/* Mounted on every page: it also carries the app's shortcuts. */}
      <SidebarControl
        showSidebar
        className={cn(
          "pointer-events-auto static z-auto h-auto",
          title !== null && !(foldable && state === "collapsed") && "md:hidden",
        )}
      />
    </div>
  );
}

/** The bar's panel, beside the icon column. A small window opens both from the side. */
function BarPanel({
  listTitle,
  setList,
  foldsToFaces,
  onResetWidth,
  ...props
}: Pick<ComponentProps<typeof Sidebar>, "resizable" | "style"> & {
  /** The open page's name, while it shows its own list here in place of the bots. */
  readonly listTitle: string | null;
  readonly setList: (list: HTMLElement | null) => void;
  /** Folded, the bar keeps its bots' faces in reach. Otherwise it goes away entirely. */
  readonly foldsToFaces: boolean;
  readonly onResetWidth: () => void;
}) {
  const gt = useGT();
  const { isMobile, state } = useSidebar();
  const content = (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          listTitle !== null && "invisible absolute inset-0",
        )}
      >
        {/* The faces of a folded bar have no room for it: it waits for the bar. */}
        {isMobile || state === "expanded" ? <NewDesignNotice /> : null}
        <BotBar />
      </div>
      <div
        ref={setList}
        data-frame-list
        className={cn(
          "scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto p-2 [scrollbar-width:none]",
          listTitle === null && "hidden",
        )}
      />
    </div>
  );
  return (
    <Sidebar
      side="left"
      variant="panel"
      collapsible={foldsToFaces ? "icon" : "offcanvas"}
      data-app-sidebar=""
      {...workspaceAreaProps("sidebar", 0)}
      role="navigation"
      aria-label={listTitle ?? gt`Threads`}
      className="[--sidebar-row-active:var(--nd-selected-in-panel)] [--sidebar-row-selected:var(--nd-selected-in-panel)] [--sidebar:var(--nd-panel)]"
      {...props}
    >
      {isMobile ? (
        <div className="flex min-h-0 flex-1">
          <PageRail className="pt-(--workspace-topbar-height)" />
          {content}
        </div>
      ) : (
        content
      )}
      <SidebarRail onDoubleClick={onResetWidth} />
    </Sidebar>
  );
}

const AutomationsBar = lazy(() =>
  import("./automations/AutomationsBar").then((module) => ({ default: module.AutomationsBar })),
);

/** The new design's window: the icon column, the bar, the top row and the panels under it. */
export function AppFrame({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const rowRef = useRef<HTMLDivElement>(null);
  const [topRow, setTopRow] = useState<HTMLElement | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [coverRow, setCoverRow] = useState<HTMLElement | null>(null);
  const [page, setPage] = useState<HTMLElement | null>(null);
  const [list, setList] = useState<HTMLElement | null>(null);
  const [named, setListTitle] = useState<ListTitle | null>(null);
  const listTitle = named?.title ?? null;
  const pathname = useLocation({ select: (location) => location.pathname });
  // Settings and Usage cover the bar and the panel; the page under them stays mounted.
  const covered = isAppModalPage(pathname);
  const title = covered ? (pathname === "/usage" ? gt`Usage` : gt`Settings`) : listTitle;
  const showsBots = useClientSettings((settings) => settings.sidebarMode === "bots");
  // A page's own list has no faces to keep.
  const foldsToFaces = showsBots && listTitle === null;
  const {
    panelAnimationsSuppressed,
    macosButtonsShown,
    windowControlsInsetStyle,
    resetSidebarWidth,
    providerProps,
    resizable,
  } = useThreadSidebarFrame({ defaultWidth: BAR_WIDTH, reservedWidth: RAIL_WIDTH + GAP });

  useFollowOpenedSpace();

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the native macOS window buttons centered on the top row
  useEffect(() => (rowRef.current ? centerWindowButtons(rowRef.current) : undefined), []);

  return (
    <PanelAnimationSuppressionProvider value={panelAnimationsSuppressed}>
      <AppFrameContext value={{ topRow, tools, coverRow, page, list, setListTitle }}>
        <SidebarProvider
          className={cn(
            "h-dvh! min-h-0!",
            "md:[--workspace-topbar-height:var(--nd-top-row-height)] wco:[--workspace-topbar-height:max(var(--nd-top-row-height),env(titlebar-area-height,0px))]",
            "[--nd-brand-inset:--spacing(5.5)] [--nd-titlebar-start:--spacing(3.5)] wco:[--nd-titlebar-start:calc(env(titlebar-area-x,0px)+--spacing(3.5))]",
          )}
          {...providerProps}
          style={
            {
              ...providerProps.style,
              "--sidebar-offset-left": `${RAIL_WIDTH}px`,
              "--sidebar-width-icon": `${FACES_WIDTH}px`,
              // The top row already clears the window's buttons and the bar's.
              "--workspace-titlebar-content-left": "0px",
              ...(macosButtonsShown
                ? { "--nd-titlebar-start": MACOS_TRAFFIC_LIGHTS_LEFT_INSET }
                : {}),
            } as CSSProperties
          }
        >
          <div
            ref={syncBrowserChromeTheme}
            data-app-frame
            className="flex min-w-0 flex-1 flex-col overflow-hidden bg-nd-canvas text-nd-text"
          >
            <div
              ref={rowRef}
              className={cn(
                "group/top-row relative z-30 mt-(--workspace-controls-top) flex h-(--workspace-topbar-height) shrink-0 items-center pr-2 wco:pr-(--workspace-native-controls-inset)",
                isElectron && "drag-region",
              )}
            >
              <TopRowStart title={title} foldable={!covered} foldsToFaces={foldsToFaces} />
              <div
                ref={setTopRow}
                data-frame-top-row
                className={cn(
                  "flex h-full min-w-0 flex-1 items-center *:min-w-0 *:flex-1 *:border-0! *:bg-transparent! *:px-0!",
                  covered && "hidden",
                )}
              />
              <div
                ref={setTools}
                data-frame-tools
                className={cn("ml-2 flex h-full shrink-0 items-center", covered && "hidden")}
              />
              <div
                ref={setCoverRow}
                data-frame-cover-row
                className={cn(
                  "flex h-full min-w-0 flex-1 items-center gap-1",
                  !covered && "hidden",
                )}
              />
            </div>
            <div className="flex min-h-0 flex-1">
              <PageRail className="relative z-20 hidden md:flex" />
              <div className="relative flex min-h-0 min-w-0 flex-1 md:pr-2 md:pb-2">
                <div className={cn("flex min-w-0 flex-1", covered && "invisible")}>
                  <BarPanel
                    listTitle={listTitle}
                    setList={setList}
                    foldsToFaces={foldsToFaces}
                    resizable={resizable}
                    onResetWidth={resetSidebarWidth}
                    style={windowControlsInsetStyle}
                  />
                  {railPageOf(pathname) === "automations" ? (
                    <FrameList title={gt`Automations`}>
                      <Suspense fallback={null}>
                        <AutomationsBar />
                      </Suspense>
                    </FrameList>
                  ) : null}
                  {children}
                </div>
                <div
                  ref={setPage}
                  data-frame-page
                  className={cn("absolute inset-0 md:right-2 md:bottom-2", !covered && "hidden")}
                />
              </div>
            </div>
          </div>
          <SpaceFormDialog />
          <BackgroundThreadAnnouncer />
          {isElectron ? <HistorySwipeNavigation /> : null}
        </SidebarProvider>
      </AppFrameContext>
    </PanelAnimationSuppressionProvider>
  );
}
