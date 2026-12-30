import type * as React from "react";

import { cn } from "~/lib/utils";

/** A framed surface on the canvas. It clips its content: what scrolls goes in a child. */
export function Panel({ className, ...props }: React.ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-nd-panel border border-nd-line bg-nd-panel text-nd-body text-nd-text",
        className,
      )}
      data-slot="nd-panel"
      {...props}
    />
  );
}

/** The row on top of a panel: its tabs, then what acts on the whole panel. */
export function PanelHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex h-(--nd-top-row-height) shrink-0 items-center gap-0.5 border-b border-nd-line px-1.5",
        className,
      )}
      data-slot="nd-panel-header"
      {...props}
    />
  );
}
