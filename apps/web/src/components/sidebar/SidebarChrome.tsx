import { ArrowLeftIcon, ArrowRightIcon } from "~/icons";
import { useGT } from "gt-react";
import { memo } from "react";
import { Link } from "@tanstack/react-router";

import { useAtomValue } from "@effect/atom-react";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "../../lib/utils";
import { useAutomationsOffered } from "../../state/automations";
import { APP_STAGE_LABEL } from "../../branding";
import { resolveEnvironmentIdentificationPillLabel } from "../SidebarStageBackdrop";
import { BrandMark } from "../bots/BrandMark";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SidebarFooter, SidebarTrigger, useSidebarMobile } from "../ui/sidebar";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarWorktreeCleanupOffer } from "./SidebarWorktreeCleanupOffer";
import { SidebarDesktopUpdateButton } from "./SidebarDesktopUpdateButton";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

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
  const { isMobile } = useSidebarMobile();
  // The frame holds the window's controls in its own top row.
  if (!isMobile) {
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
      {pillLabel ? (
        <Badge
          data-environment-identification="pill"
          size="sm"
          variant="secondary"
          className="ml-1"
        >
          {pillLabel}
        </Badge>
      ) : null}
    </div>
  );
});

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
      <BrandMark size={20} className="shrink-0" />
    </Link>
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

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  return (
    // A bar folded to its faces has no room for a notice; it shows once the bar opens.
    <SidebarFooter className="relative group-data-[collapsible=icon]:hidden">
      <SidebarThreadUndoNotice />
      <div className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarHostPressureWarning />
        <SidebarWorktreeCleanupOffer />
        <SidebarDesktopUpdateButton />
        <SidebarProviderUpdatePill />
      </div>
    </SidebarFooter>
  );
});
