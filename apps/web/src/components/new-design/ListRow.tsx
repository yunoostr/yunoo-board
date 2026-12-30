import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type * as React from "react";

import { cn } from "~/lib/utils";

/**
 * A row to pick in a list. `description` adds a second line, `end` sits on the right. It is a button;
 * pass a link in `render` for a row that navigates.
 */
export function ListRow({
  icon,
  label,
  description,
  end,
  selected = false,
  className,
  render,
  ...props
}: Omit<useRender.ComponentProps<"button">, "children"> & {
  icon?: React.ReactNode;
  label: React.ReactNode;
  description?: React.ReactNode;
  end?: React.ReactNode;
  selected?: boolean;
}) {
  const content = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", description && "font-medium leading-4.5")}>
          {label}
        </span>
        {description ? (
          <span className="block truncate text-nd-text-muted text-xs">{description}</span>
        ) : null}
      </span>
      {end ? (
        <span
          className={cn(
            "shrink-0 text-nd-text-faint text-xs tabular-nums",
            description && "mt-1.75 self-start",
          )}
        >
          {end}
        </span>
      ) : null}
    </>
  );
  const defaultProps = {
    "aria-current": selected ? ("true" as const) : undefined,
    children: content,
    className: cn(
      "flex w-full shrink-0 cursor-pointer items-center gap-2.5 border border-transparent px-2.5 text-start text-nd-body text-nd-text outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&>svg]:shrink-0 [&>svg]:text-nd-text-muted [&>svg:not([class*='size-'])]:size-4",
      description ? "h-12.5 rounded-nd-item" : "h-8.5 rounded-nd-row",
      selected && "border-nd-line-selected bg-nd-selected-in-panel hover:bg-nd-selected-in-panel",
      className,
    ),
    "data-slot": "nd-list-row",
    type: render ? undefined : ("button" as const),
  };
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(defaultProps, props),
    render,
  });
}
