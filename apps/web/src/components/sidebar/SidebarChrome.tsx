import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChartNoAxesColumnIcon,
  EllipsisIcon,
  SettingsIcon,
  ShapesIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { T, useGT } from "gt-react";
import { memo } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";

import { useAtomValue } from "@effect/atom-react";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "../../lib/utils";
import { useAutomationsNeedingOwner, useAutomationsOffered } from "../../state/automations";
import { usePullRequestsSupported } from "../../state/environments";
import { APP_STAGE_LABEL } from "../../branding";
import { resolveEnvironmentIdentificationPillLabel } from "../SidebarStageBackdrop";
import { BrandMark } from "../bots/BrandMark";
import { useAppFrame } from "../new-design/appFrameSlots";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebarMobile,
} from "../ui/sidebar";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarInboxEntry } from "./SidebarInboxEntry";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarWorktreeCleanupOffer } from "./SidebarWorktreeCleanupOffer";
import { SidebarDesktopUpdateButton } from "./SidebarDesktopUpdateButton";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { observeResize } from "~/lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "../ui/menu";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
}: {
  isElectron: boolean;
}) {
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(APP_STAGE_LABEL)
      : null;
  const framed = useAppFrame() !== null;
  const { isMobile } = useSidebarMobile();
  // The new frame holds the window's controls in its own top row.
  if (framed && !isMobile) {
    return pillLabel ? (
      <div className="flex shrink-0 px-3 pt-3">
        <Badge data-environment-identification="pill" size="sm" variant="secondary">
          {pillLabel}
        </Badge>
      </div>
    ) : null;
  }

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3",
        isElectron && "drag-region",
      )}
    >
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant="ghost"
          className="relative top-auto translate-y-0"
          aria-label={gt`Toggle main sidebar`}
        />
      </div>
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5">
        <div className="flex shrink-0 items-center gap-1">
          <SidebarBrand />
          {isElectron ? (
            <div className="hidden items-center md:flex">
              <HistoryNavigationButton direction="back" />
              <HistoryNavigationButton direction="forward" />
            </div>
          ) : null}
        </div>
        {pillLabel ? (
          <div className="ml-1 flex h-7 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
      </div>
    </div>
  );
});

export function SidebarBrandWidthProbe({
  isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex gap-1">
        <SidebarBrandMark still />
        {isElectron ? <div className="w-[calc(2*var(--workspace-titlebar-control-size))]" /> : null}
      </div>
    </div>
  );
}

export function HistoryNavigationButton({ direction }: { direction: HistoryDirection }) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const enabled = useCanNavigateHistory(direction);
  const gt = useGT();
  const label = direction === "back" ? gt`Go back` : gt`Go forward`;
  const shortcutLabel = shortcutLabelForCommand(
    keybindings,
    direction === "back" ? "navigation.back" : "navigation.forward",
  );
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className="[-webkit-app-region:no-drag]"
          disabled={!enabled}
          onClick={() => navigateHistory(direction)}
          size="icon-sm"
          variant="ghost"
        />
      }
      label={
        <>
          {label}
          {shortcutLabel ? ` (${shortcutLabel})` : ""}
        </>
      }
      side="bottom"
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

/** The app's logo, which goes home. A small window has no room for it. */
export function SidebarBrand() {
  const gt = useGT();
  return (
    <Link
      aria-label={gt`Yunoo home`}
      className="relative z-10 ml-[var(--workspace-titlebar-content-left)] hidden h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset md:flex"
      to="/"
    >
      <SidebarBrandMark />
    </Link>
  );
}

function SidebarBrandMark({ still = false }: { still?: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-center">
      <BrandMark size={20} className="shrink-0" still={still} />
    </span>
  );
}

function SidebarUtilityItem({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton aria-label={label} onClick={onClick} size="icon" className="size-6">
            {icon}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}

/** The automations' accessible name, which says how many need the person. */
export function useAutomationsEntry(needingOwner: number) {
  const gt = useGT();
  const label =
    needingOwner === 0
      ? gt`Automations`
      : needingOwner === 1
        ? gt`Automations: one needs you`
        : gt`Automations: ${{ count: needingOwner }} need you`;
  return { offered: useAutomationsOffered(), needingOwner, label };
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const isOnInbox = useLocation({ select: (location) => location.pathname === "/inbox" });
  // Pull requests and Usage sit behind More, which says when one of them is open.
  const isOnMoreEntry = useLocation({
    select: (location) => location.pathname === "/pull-requests" || location.pathname === "/usage",
  });
  const pullRequestsSupported = usePullRequestsSupported();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };
  const handlePullRequestsClick = () => {
    closeMobileSidebar();
    void navigate({
      to: "/pull-requests",
      search: readPullRequestListPreferences(),
    });
  };
  const handleIssuesClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/issues", search: readIssueListPreferences() });
  };
  const handleInboxClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/inbox" });
  };
  const handleSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };

  const handleUsageClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  };

  const handleAtelierClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/atelier" });
  };

  const handleAutomationsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/automations" });
  };
  const {
    offered: automationsOffered,
    needingOwner,
    label: automationsLabel,
  } = useAutomationsEntry(useAutomationsNeedingOwner());

  const handleBackClick = () => {
    closeMobileSidebar();
    void navigateToMainApp();
  };

  const showPullRequests = pullRequestsSupported && !hiddenEntries.includes("pullRequests");
  const showUsage = !hiddenEntries.includes("usage");
  const inbox = <SidebarInboxEntry active={isOnInbox} onOpen={handleInboxClick} />;

  return (
    // Small icons, so six places and the inbox's "99+" fit the narrowest sidebar (13rem).
    <SidebarMenu className="flex-row items-center">
      {isOnUtilityPage ? (
        <>
          <SidebarMenuItem className="min-w-0 flex-1">
            <SidebarMenuButton onClick={handleBackClick}>
              <ArrowLeftIcon />
              <span>
                <T>Back</T>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {/* Keeps the count in sight on every page. */}
          {inbox}
        </>
      ) : (
        <>
          <SidebarUtilityItem
            icon={<SettingsIcon />}
            label={gt`Settings`}
            onClick={handleSettingsClick}
          />
          {inbox}
          {!hiddenEntries.includes("issues") ? (
            <SidebarUtilityItem
              icon={<IssueGlyph.issue />}
              label={gt({ context: "sidebar link to the list of issues" })`Issues`}
              onClick={handleIssuesClick}
            />
          ) : null}
          <SidebarUtilityItem
            icon={<ShapesIcon />}
            label={gt`Atelier`}
            onClick={handleAtelierClick}
          />
          {/* At 208 px six places fit: the automations take the fifth. */}
          {automationsOffered ? (
            <SidebarUtilityItem
              icon={
                // The dot sits on the item, not in a wrapper the button would cut ("truncate").
                <>
                  <WorkflowIcon />
                  {needingOwner > 0 ? (
                    <span
                      aria-hidden
                      className="absolute end-0.5 top-0.5 size-2 rounded-full bg-warning ring-2 ring-sidebar"
                    />
                  ) : null}
                </>
              }
              label={automationsLabel}
              onClick={handleAutomationsClick}
            />
          ) : null}
          {showPullRequests || showUsage ? (
            <SidebarMenuItem className="shrink-0">
              <Menu>
                <SharedTooltipTrigger
                  render={
                    <MenuTrigger
                      render={
                        <SidebarMenuButton
                          aria-label={gt`More`}
                          size="icon"
                          className="size-6"
                          isActive={isOnMoreEntry}
                          aria-current={isOnMoreEntry ? "page" : undefined}
                        />
                      }
                    />
                  }
                  label={gt`More`}
                >
                  <EllipsisIcon />
                </SharedTooltipTrigger>
                <MenuPopup side="top" align="end">
                  {showPullRequests ? (
                    <MenuItem onClick={handlePullRequestsClick}>
                      <PullRequestGlyph.pullRequest />
                      <MenuItemLabel>{gt`Pull requests`}</MenuItemLabel>
                    </MenuItem>
                  ) : null}
                  {showUsage ? (
                    <MenuItem onClick={handleUsageClick}>
                      <ChartNoAxesColumnIcon />
                      <MenuItemLabel>{gt`Usage`}</MenuItemLabel>
                    </MenuItem>
                  ) : null}
                </MenuPopup>
              </Menu>
            </SidebarMenuItem>
          ) : null}
        </>
      )}
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  // The new frame has its pages in the icon column.
  const framed = useAppFrame() !== null;
  return (
    // A bar folded to its faces has no room for a notice; it shows once the bar opens.
    <SidebarFooter className="relative group-data-[collapsible=icon]:hidden">
      <SidebarThreadUndoNotice />
      {/* Half the footer's gap: the icon buttons below already have space above their icons. */}
      <div className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarHostPressureWarning />
        <SidebarWorktreeCleanupOffer />
        <SidebarDesktopUpdateButton />
        <SidebarProviderUpdatePill />
      </div>
      {framed ? null : <SidebarUtilityMenu />}
    </SidebarFooter>
  );
});
