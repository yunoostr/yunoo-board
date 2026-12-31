import type { IconComponent } from "~/icons";

import { cn } from "~/lib/utils";

/** The picture of a request no bot asks for: an automation, a workflow, an app. */
export function RequestIcon({
  icon: Icon,
  size,
}: {
  readonly icon: IconComponent;
  /** `large` in the request itself, `row` in the list. */
  readonly size: "large" | "row";
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-nd-item bg-nd-control text-nd-text-muted",
        size === "large" ? "size-9" : "size-8",
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}
