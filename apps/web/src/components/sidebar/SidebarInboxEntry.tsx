import { useGT } from "gt-react";
import { InboxIcon } from "lucide-react";

import { usePrimaryInboxBadgeCount } from "~/state/inbox";

export function SidebarInboxEntry(props: { onOpen: () => void }) {
  const gt = useGT();
  const count = usePrimaryInboxBadgeCount();
  return (
    <button
      type="button"
      data-testid="sidebar-inbox"
      onClick={props.onOpen}
      className="mt-2 flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
    >
      <InboxIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
      <span className="min-w-0 truncate">{gt`Inbox`}</span>
      {count > 0 ? (
        <span
          role="status"
          aria-label={gt`${{ count }} waiting for you`}
          className="ms-auto min-w-4 rounded-full bg-warning-surface px-1 text-center text-xs font-medium tabular-nums text-warning-foreground"
        >
          {count}
        </span>
      ) : null}
    </button>
  );
}
