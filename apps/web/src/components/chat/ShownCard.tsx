import type { ScopedThreadRef } from "@yunoo/contracts";

import { cn } from "~/lib/utils";
import type { ShownItem } from "~/previewMiniPlayerStore";

import { ShownTool, type ShownView } from "../shown/ShownTool";

/** What an agent made or showed in one of Yunoo's tools: a way there from the chat. */
export function ShownCard({
  panelRef,
  item,
}: {
  /** The thread whose side panel opens the tool. Null where a chat is only read. */
  readonly panelRef: ScopedThreadRef | null;
  readonly item: ShownItem;
}) {
  return (
    <ShownTool panelRef={panelRef} item={item}>
      {(view) => <Card {...view} />}
    </ShownTool>
  );
}

function Card({ Icon, tool, name, gone, way }: ShownView) {
  const className =
    "flex w-full min-w-0 items-center gap-3 rounded-xl border border-border/60 bg-card p-3 text-start text-sm";
  const content = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center">
        <Icon className="size-4 text-secondary-label" aria-hidden />
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-medium",
          gone !== undefined && "text-muted-foreground",
        )}
      >
        {name}
      </span>
      <span className="max-w-1/2 shrink-0 truncate text-muted-foreground text-xs">
        {gone ?? tool}
      </span>
    </>
  );
  return way === undefined ? (
    <div data-v2-item-type="shown" className={className}>
      {content}
    </div>
  ) : (
    <button
      type="button"
      data-v2-item-type="shown"
      aria-label={way.label}
      className={cn(
        className,
        "cursor-pointer outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
      )}
      onClick={way.open}
    >
      {content}
    </button>
  );
}
