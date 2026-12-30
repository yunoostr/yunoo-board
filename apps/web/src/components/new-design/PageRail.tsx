import { useLocation, useNavigate } from "@tanstack/react-router";
import { spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import { useGT } from "gt-react";
import {
  ChartNoAxesColumnIcon,
  EllipsisIcon,
  InboxIcon,
  MessageCircleIcon,
  SettingsIcon,
  ShapesIcon,
  SlidersHorizontalIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { usePullRequestsSupported } from "../../state/environments";
import {
  useOpenSpaceAutomationsNeedingOwner,
  useOpenSpaceWaiting,
  useSpaceView,
} from "../../state/spaces";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { isSidebarUtilityPage } from "../sidebar/mainAppLocation";
import { useAutomationsEntry } from "../sidebar/SidebarChrome";
import { useInboxEntry } from "../sidebar/SidebarInboxEntry";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import { railPageOf } from "./railPage";
import { SpaceSwitcher } from "./spaces/SpaceSwitcher";
import { useSpaceNavigation } from "./spaces/useSpaceNavigation";

function RailButton({
  active = false,
  className,
  ...props
}: ComponentProps<"button"> & { readonly active?: boolean }) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-nd-item border border-transparent text-nd-text-muted outline-hidden ring-ring hover:bg-nd-raised hover:text-nd-text focus-visible:ring-2 focus-visible:ring-inset data-popup-open:border-nd-line-selected data-popup-open:bg-nd-selected data-popup-open:text-nd-text [&>svg]:size-4.5",
        active &&
          "border-nd-line-selected bg-nd-selected text-nd-text hover:bg-nd-selected hover:text-nd-text",
        className,
      )}
      {...props}
    />
  );
}

function RailItem({
  name,
  label = name,
  active,
  onOpen,
  children,
}: {
  readonly name: string;
  /** The accessible name, when it says more than the tooltip. */
  readonly label?: string;
  readonly active: boolean;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={<RailButton aria-label={label} active={active} onClick={onOpen} />}
      label={name}
      side="right"
    >
      {children}
    </SharedTooltipTrigger>
  );
}

/** The new frame's icon column: one icon per page, Settings alone at the bottom. */
export function PageRail({ className }: { readonly className?: string }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { goToChats } = useSpaceNavigation();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const page = useLocation({
    // A bot in the making opens from the list of bots, and becomes one of them. Only its icon says
    // so: for a change of space, its page is not a conversation to leave.
    select: ({ pathname }) => (pathname === "/bots/new" ? "threads" : railPageOf(pathname)),
  });
  // A project's page and a bot's profile light Chats without being a conversation.
  const inConversation = useLocation({
    select: ({ pathname }) => railPageOf(pathname) === "threads" && !isSidebarUtilityPage(pathname),
  });
  const pullRequestsSupported = usePullRequestsSupported();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const view = useSpaceView();
  const inbox = useInboxEntry(
    useOpenSpaceWaiting(view),
    view.open === null ? null : spaceKey(spaceRefOf(view.open)),
  );
  const automations = useAutomationsEntry(useOpenSpaceAutomationsNeedingOwner(view));
  const issuesHidden = hiddenEntries.includes("issues");
  const issuesName = gt({ context: "sidebar link to the list of issues" })`Issues`;

  const open = (go: () => Promise<void>) => () => {
    if (isMobile) setOpenMobile(false);
    void go();
  };
  const openIssues = open(() => navigate({ to: "/issues", search: readIssueListPreferences() }));

  return (
    <nav
      {...workspaceAreaProps("pages", -1)}
      aria-label={gt`Pages`}
      className={cn(
        // The padding leaves room for the outline of the first icon, which the scroll would cut.
        "-mt-0.5 flex w-(--nd-rail-width) shrink-0 flex-col items-center gap-1 scrollbar-gutter-both overflow-y-auto bg-nd-canvas pt-0.5 pb-2 outline-hidden [scrollbar-width:none]",
        className,
      )}
    >
      <SpaceSwitcher />
      <span aria-hidden className="my-1 h-px w-5 shrink-0 bg-nd-line" />
      <RailItem
        name={gt({ context: "icon that opens the conversations with your bots" })`Chats`}
        active={page === "threads"}
        onOpen={open(async () => {
          if (!inConversation) await goToChats();
        })}
      >
        <MessageCircleIcon />
      </RailItem>
      <RailItem
        name={inbox.name}
        label={inbox.label}
        active={page === "inbox"}
        onOpen={open(() => navigate({ to: "/inbox" }))}
      >
        <InboxIcon />
        {inbox.count > 0 ? (
          <span
            aria-hidden
            className="absolute top-0 right-0 h-3.5 min-w-3.5 rounded-full bg-nd-badge px-1 text-center text-3xs leading-3.5 font-bold text-nd-badge-text tabular-nums outline-2 outline-nd-canvas"
          >
            {inbox.badge}
          </span>
        ) : null}
      </RailItem>
      {issuesHidden ? null : (
        <RailItem name={issuesName} active={page === "issues"} onOpen={openIssues}>
          <IssueGlyph.issue />
        </RailItem>
      )}
      <RailItem
        name={gt`Atelier`}
        active={page === "atelier"}
        onOpen={open(() => navigate({ to: "/atelier" }))}
      >
        <ShapesIcon />
      </RailItem>
      {automations.offered ? (
        <RailItem
          name={automations.label}
          active={page === "automations"}
          onOpen={open(() => navigate({ to: "/automations" }))}
        >
          <WorkflowIcon />
          {automations.needingOwner > 0 ? (
            <span
              aria-hidden
              className="absolute top-1 right-1 size-2 rounded-full bg-nd-badge outline-2 outline-nd-canvas"
            />
          ) : null}
        </RailItem>
      ) : null}
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <RailButton
                  aria-label={gt`More`}
                  active={
                    page === "pull-requests" ||
                    page === "team" ||
                    page === "usage" ||
                    (issuesHidden && page === "issues")
                  }
                />
              }
            />
          }
          label={gt`More`}
          side="right"
        >
          <EllipsisIcon />
        </SharedTooltipTrigger>
        <MenuPopup side="right" align="start">
          {issuesHidden ? (
            <MenuItem onClick={openIssues}>
              <IssueGlyph.issue />
              <MenuItemLabel>{issuesName}</MenuItemLabel>
            </MenuItem>
          ) : null}
          {pullRequestsSupported ? (
            <MenuItem
              onClick={open(() =>
                navigate({ to: "/pull-requests", search: readPullRequestListPreferences() }),
              )}
            >
              <PullRequestGlyph.pullRequest />
              <MenuItemLabel>{gt`Pull requests`}</MenuItemLabel>
            </MenuItem>
          ) : null}
          <MenuItem onClick={open(() => navigate({ to: "/bots" }))}>
            <UsersIcon />
            <MenuItemLabel>{gt`The team`}</MenuItemLabel>
          </MenuItem>
          <MenuItem onClick={open(() => navigate({ to: "/usage" }))}>
            <ChartNoAxesColumnIcon />
            <MenuItemLabel>{gt`Usage`}</MenuItemLabel>
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            onClick={open(() => navigate({ to: "/settings/general", hash: "navigation-entries" }))}
          >
            <SlidersHorizontalIcon />
            <MenuItemLabel>{gt`Choose the column's icons`}</MenuItemLabel>
          </MenuItem>
        </MenuPopup>
      </Menu>
      <span className="flex-1" />
      <RailItem
        name={gt`Settings`}
        active={page === "settings"}
        onOpen={open(() => navigate({ to: "/settings" }))}
      >
        <SettingsIcon />
      </RailItem>
    </nav>
  );
}
