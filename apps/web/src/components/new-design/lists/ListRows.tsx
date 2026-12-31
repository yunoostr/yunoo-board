import { TagIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

/**
 * One row of a page's list. The part that opens it covers the whole row, so its other controls
 * need `relative z-10`. Rows out of sight are not painted, which keeps a long list smooth.
 */
export const LIST_ROW_CLASS =
  "group/nd-row relative flex h-10.5 items-center gap-3 border-b border-nd-line px-5 text-nd-body text-nd-text hover:bg-nd-hover aria-current:bg-nd-selected-in-panel max-md:gap-2 max-md:px-3 [content-visibility:auto] [contain-intrinsic-block-size:42px]";

/** On the link or button that opens the row. */
export const LIST_ROW_OPENER_CLASS =
  "min-w-0 flex-1 cursor-pointer truncate text-start outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset";

/** A small quiet column of a row. */
export function ListRowCell({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn("shrink-0 text-xs text-nd-text-muted tabular-nums", className)}
      {...props}
    />
  );
}

/** How long ago, without the "ago": the column says it, and has little room. */
export function RowAge({ timestamp }: { readonly timestamp: string }) {
  const relative = useRelativeTimeState(timestamp);
  return (
    <ListRowCell className="w-16 truncate text-end text-nd-text-faint @max-md:w-auto">
      {relative.status === "relative" ? relative.value : null}
    </ListRowCell>
  );
}

/** A mark of a row that says its meaning on hover, and to a screen reader. */
export function RowHint({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      // Above the part that opens the row, or the pointer would never reach it.
      render={
        <span
          role="img"
          aria-label={label}
          className={cn("relative z-10 flex shrink-0", className)}
        />
      }
      label={label}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

/** That a row has labels, whose names show on hover. */
export function RowLabels({ names }: { readonly names: ReadonlyArray<string> }) {
  if (names.length === 0) return null;
  return (
    <RowHint label={names.join(", ")} className="items-center gap-0.5 text-2xs text-nd-text-faint">
      <TagIcon aria-hidden className="size-3" />
      {names.length > 1 ? names.length : null}
    </RowHint>
  );
}

/** Nobody works on it. */
export function NobodyMark({ label }: { readonly label: string }) {
  return (
    <RowHint
      label={label}
      className="size-5 rounded-full border border-dashed border-nd-text-faint"
    />
  );
}

/** Some rows of a list under one name. `more` says that the host holds rows not loaded yet. */
export function ListGroup({
  mark,
  title,
  count,
  more = false,
  children,
}: {
  readonly mark?: ReactNode;
  readonly title: string;
  readonly count: number;
  readonly more?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <h2 className="flex h-9 items-center gap-2 border-b border-nd-line bg-nd-hover px-5 text-nd-control font-medium text-nd-text max-md:px-3">
        {mark}
        {title}
        <span className="font-normal text-nd-text-faint tabular-nums">
          {count}
          {more ? "+" : ""}
        </span>
      </h2>
      <ul>{children}</ul>
    </section>
  );
}

/** What a list says above or under its rows: an unread source, a retry, the next page. */
export function ListNotices({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-nd-line px-2 py-3 empty:hidden not-last:border-b">
      {children}
    </div>
  );
}
