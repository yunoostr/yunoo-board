import { useGT } from "gt-react";
import { CircleDotIcon } from "lucide-react";

export function SidebarIssuesEntry(props: { onOpen: () => void }) {
  const gt = useGT();
  return (
    <button
      type="button"
      data-testid="sidebar-yunoo-issues"
      onClick={props.onOpen}
      className="mt-1 flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
    >
      <CircleDotIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
      <span className="min-w-0 truncate">{gt`Issues`}</span>
    </button>
  );
}
