import { Tabs } from "@base-ui/react/tabs";
import type * as React from "react";

import { cn } from "~/lib/utils";

/** Tabs in a row, on the canvas or in a panel. `label` names the row for screen readers. */
export function TabRow<Value extends string>({
  value,
  onValueChange,
  label,
  className,
  children,
}: {
  value: Value;
  onValueChange: (value: Value) => void;
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Tabs.Root
      className={cn("flex min-w-0", className)}
      value={value}
      onValueChange={(next: Value) => onValueChange(next)}
    >
      <Tabs.List
        aria-label={label}
        className="flex min-w-0 items-center gap-0.5"
        data-slot="nd-tab-row"
      >
        {children}
      </Tabs.List>
    </Tabs.Root>
  );
}

export function RowTab({
  value,
  icon,
  count,
  className,
  children,
  ...props
}: Omit<Tabs.Tab.Props, "value" | "className"> & {
  value: string;
  icon?: React.ReactNode;
  /** Left out while it is not known. */
  count?: number | string | undefined;
  className?: string;
}) {
  return (
    <Tabs.Tab
      className={cn(
        "flex h-(--nd-control-height) min-w-0 cursor-pointer items-center gap-1.5 rounded-nd-control border border-transparent px-2 text-nd-control text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-active:border-nd-line-selected data-active:bg-nd-selected data-active:text-nd-text in-data-[slot=nd-panel]:data-active:bg-nd-selected-in-panel [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      data-slot="nd-tab"
      value={value}
      {...props}
    >
      {icon}
      <span className="truncate">{children}</span>
      {count === undefined ? null : (
        <span className="text-nd-text-faint tabular-nums">{count}</span>
      )}
    </Tabs.Tab>
  );
}
