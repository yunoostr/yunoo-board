import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

/** One choice of a page's list: its mark, its name, then how many rows it holds. */
export function PageListItem({
  mark,
  count,
  selected,
  onSelect,
  children,
}: {
  /** An icon or a project's mark. */
  readonly mark: ReactNode;
  /** Left out while it is not known, never guessed. */
  readonly count?: ReactNode;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-slot="nd-page-list-item"
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={cn(
        "mb-0.5 flex h-8.5 w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-nd-row border border-transparent ps-2.25 pe-2.5 text-start text-nd-body text-nd-text outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg:not([class*='size-'])]:size-4",
        selected && "border-nd-line-selected bg-nd-selected-in-panel hover:bg-nd-selected-in-panel",
      )}
    >
      <span className="flex size-4.5 shrink-0 items-center justify-center text-nd-text-muted">
        {mark}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {count === undefined ? null : (
        <span className="shrink-0 text-xs text-nd-text-faint tabular-nums">{count}</span>
      )}
    </button>
  );
}

/** A quiet name above some of a page's list. */
export function PageListHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h2 className="px-2.5 pt-3.5 pb-1.5 text-xs font-normal text-nd-text-faint">{children}</h2>
  );
}
