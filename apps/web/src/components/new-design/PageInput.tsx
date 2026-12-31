import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";

/** A line of text to type in a page. */
export function PageInput({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      autoComplete="off"
      className={cn(
        "h-9 w-full min-w-0 rounded-nd-row border border-nd-line-input bg-nd-raised px-3 text-nd-body text-nd-text outline-none placeholder:text-nd-text-faint focus-visible:border-ring disabled:opacity-64",
        className,
      )}
      data-slot="nd-page-input"
      {...props}
    />
  );
}
