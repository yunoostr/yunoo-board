import { useGT } from "gt-react";
import { InboxIcon } from "lucide-react";
import { useEffect } from "react";

import { announce } from "~/lib/announce";
import { useInboxBadgeCount, useInboxLoaded } from "~/state/inbox";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

// Shared by every mounted entry, so a remount or a second sidebar never says a count twice.
let spokenCount: number | null = null;
let spokenSpace: string | null = null;

/**
 * The count of decisions waiting, with the inbox's accessible name. Speaks a changed count, unless
 * it only changed with the open `space`.
 */
export function useInboxEntry(count: number, space: string | null = null) {
  const gt = useGT();
  const loaded = useInboxLoaded();
  const waiting = gt`${{ count }} waiting for you`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- speaks a changed count once, as the old status badge did; the button's own name stays as it is
  useEffect(() => {
    // Lists still arriving, at launch or from a machine that just connected, are not news.
    if (!loaded) {
      spokenCount = null;
      return;
    }
    // The first count is not news: a screen reader hears it on the button.
    if (
      spokenCount !== null &&
      spokenSpace === space &&
      count !== spokenCount &&
      count > 0
    )
      announce(waiting, "inbox-count");
    spokenCount = count;
    spokenSpace = space;
  }, [count, loaded, space, waiting]);
  const name = gt`Inbox`;
  return {
    count,
    name,
    label: count > 0 ? gt`${{ name }}, ${{ count }} waiting for you` : name,
    badge: count > 99 ? "99+" : String(count),
  };
}

/** The inbox in the sidebar footer, with the count of decisions waiting. */
export function SidebarInboxEntry(props: { active: boolean; onOpen: () => void }) {
  const { count, name, label, badge } = useInboxEntry(useInboxBadgeCount());
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            data-testid="sidebar-inbox"
            aria-label={label}
            aria-current={props.active ? "page" : undefined}
            isActive={props.active}
            onClick={props.onOpen}
            size="icon-badge"
          >
            <InboxIcon />
            {count > 0 ? (
              <span
                aria-hidden
                className="h-4 min-w-4 shrink-0 rounded-full bg-primary px-0.5 text-center text-2xs leading-4 font-medium tabular-nums text-primary-foreground"
              >
                {badge}
              </span>
            ) : null}
          </SidebarMenuButton>
        }
        label={name}
      />
    </SidebarMenuItem>
  );
}
