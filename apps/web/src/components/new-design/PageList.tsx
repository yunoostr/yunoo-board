import type { ReactNode } from "react";

import { ListRow } from "./ListRow";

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
    <ListRow
      className="mb-0.5"
      icon={
        <span className="flex size-4.5 shrink-0 items-center justify-center text-nd-text-muted [&_svg:not([class*='size-'])]:size-4">
          {mark}
        </span>
      }
      label={children}
      end={count}
      selected={selected}
      onClick={onSelect}
    />
  );
}

/** A quiet name above some of a page's list. */
export function PageListHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h2 className="px-2.5 pt-3.5 pb-1.5 text-xs font-normal text-nd-text-faint">{children}</h2>
  );
}
