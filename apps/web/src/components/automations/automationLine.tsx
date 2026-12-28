import { T } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";

/** What starts by itself is on. */
export function Active() {
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <span aria-hidden className="size-1.5 rounded-full bg-success" />
      <T>Active</T>
    </span>
  );
}

/** A line that says something is wrong. */
export const warning = (text: string) => (
  <span className="flex min-w-0 items-center gap-1.5 text-warning-foreground">
    <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
    <span className="truncate">{text}</span>
  </span>
);
