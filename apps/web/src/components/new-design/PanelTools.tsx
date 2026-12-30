import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** A square icon in the row on top of a panel. */
export function PanelTool({
  label,
  tooltip = label,
  className,
  children,
  ...props
}: Omit<ComponentProps<"button">, "aria-label"> & {
  readonly label: string;
  /** The label with its shortcut, when it has one. */
  readonly tooltip?: string;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={label}
          className={cn(PANEL_TOOL_CLASS, className)}
          {...props}
        />
      }
      label={tooltip}
      side="bottom"
    >
      {children}
    </SharedTooltipTrigger>
  );
}

export const PANEL_TOOL_CLASS =
  "grid size-(--nd-control-height) shrink-0 cursor-pointer place-items-center rounded-nd-control border border-transparent text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-64 aria-pressed:border-nd-line-selected aria-pressed:bg-nd-selected-in-panel aria-pressed:text-nd-text data-popup-open:border-nd-line-selected data-popup-open:bg-nd-selected-in-panel data-popup-open:text-nd-text pointer-coarse:size-9 [&>svg:not([class*='size-'])]:size-4";

/** The look of a tab that also holds a close button, so it cannot be one button like `RowTab`. */
export function panelTabClass({ active }: { readonly active: boolean }) {
  return cn(
    "h-(--nd-control-height) rounded-nd-control border border-transparent text-nd-control text-nd-text-muted hover:text-nd-text",
    active && "border-nd-line-selected bg-nd-selected-in-panel text-nd-text",
  );
}
