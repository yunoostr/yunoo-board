import { useGT } from "gt-react";
import { InboxIcon } from "lucide-react";

import { useInboxBadgeCount } from "~/state/inbox";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** The inbox in the sidebar footer, with the count of decisions waiting. */
export function SidebarInboxEntry(props: { active: boolean; onOpen: () => void }) {
  const gt = useGT();
  const count = useInboxBadgeCount();
  const name = gt`Inbox`;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            data-testid="sidebar-inbox"
            aria-label={count > 0 ? gt`${{ name }}, ${{ count }} waiting for you` : name}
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
                {count > 99 ? "99+" : count}
              </span>
            ) : null}
          </SidebarMenuButton>
        }
        label={name}
      />
    </SidebarMenuItem>
  );
}
