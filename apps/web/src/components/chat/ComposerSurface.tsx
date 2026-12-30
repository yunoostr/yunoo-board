import { type ComponentProps, createContext, use, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";

const ContextSlotContext = createContext<{
  readonly slot: HTMLElement | null;
  readonly setSlot: (slot: HTMLElement | null) => void;
} | null>(null);

function Shell({
  contextRow = false,
  className,
  children,
  ...props
}: ComponentProps<"div"> & { contextRow?: boolean }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <div
      data-slot="composer-shell"
      data-context-row={contextRow || undefined}
      className={cn(
        "@container/composer-surface group/composer-surface relative isolate mx-auto w-full max-w-(--chat-content-max-width)",
        "[--chat-composer-drawer-inset:1.375rem] [--chat-composer-surface:var(--background)] [--chat-composer-outline:var(--input)] [--chat-composer-contrast-outline:color-mix(in_srgb,var(--chat-composer-outline),var(--foreground)_var(--appearance-contrast-border-boost))]",
        "dark:[--chat-composer-surface:var(--surface-raised)] dark:[--chat-composer-highlight:rgb(255_255_255/3%)]",
        "[html[data-theme-id]_&]:[--chat-composer-surface:var(--app-theme-surface-raised)] [html[data-theme-id]_&]:[--chat-composer-outline:var(--app-theme-toolbar-border)]",
        "dark:[html[data-theme-id]:not([data-theme-id=yunoo-chat])_&]:[--chat-composer-highlight:color-mix(in_srgb,var(--app-theme-input)_12%,transparent)] dark:[html[data-theme-id]:not([data-theme-id=yunoo-chat])_&]:[--chat-composer-outline:color-mix(in_srgb,var(--app-theme-input)_30%,var(--background))]",
        "dark:[html[data-theme-id=yunoo-chat]_&]:[--chat-composer-highlight:color-mix(in_srgb,#432d48_12%,transparent)] dark:[html[data-theme-id=yunoo-chat]_&]:[--chat-composer-outline:#241e28]",
        "before:pointer-events-none before:absolute before:inset-0 before:z-0 before:rounded-2xl before:bg-(--chat-composer-surface)",
        "has-data-[composer-banner-surface=attached]:before:hidden",
        // With a context row below, the card paints its own surface (see Host) so the row stays bare.
        "data-context-row:before:hidden",
        className,
      )}
      {...props}
    >
      <ContextSlotContext value={{ slot, setSlot }}>{children}</ContextSlotContext>
    </div>
  );
}

/** Where the composer takes the context row in, beside its own controls, instead of under the card. */
function ContextSlot(props: ComponentProps<"div">) {
  return <div ref={use(ContextSlotContext)?.setSlot} {...props} />;
}

const outlineClasses =
  "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-(--chat-composer-contrast-outline) dark:after:inset-shadow-2xs dark:after:inset-shadow-(color:--chat-composer-highlight)";

function Host({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="composer-host"
      className={cn(
        "relative z-10 w-full rounded-2xl shadow-composer after:z-1 dark:shadow-none",
        "group-data-context-row/composer-surface:before:pointer-events-none group-data-context-row/composer-surface:before:absolute group-data-context-row/composer-surface:before:inset-0 group-data-context-row/composer-surface:before:-z-1 group-data-context-row/composer-surface:before:rounded-2xl group-data-context-row/composer-surface:before:bg-(--chat-composer-surface)",
        outlineClasses,
        "group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-none group-has-data-[composer-banner-surface=attached]/composer-surface:before:hidden group-has-data-[composer-banner-surface=attached]/composer-surface:after:hidden",
        className,
      )}
      {...props}
    />
  );
}

export function composerMainSurfaceClassName(className?: string) {
  return cn(
    "group relative z-10 rounded-2xl p-px",
    outlineClasses,
    "after:z-20 after:hidden group-has-data-[composer-banner-surface=attached]/composer-surface:after:block",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:bg-(--chat-composer-surface)",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-composer dark:group-has-data-[composer-banner-surface=attached]/composer-surface:shadow-none",
    "group-has-data-[composer-banner-surface=attached]/composer-surface:**:data-[chat-composer-mobile-collapsed=true]:min-h-[calc(1rem+1px)]",
    className,
  );
}

/** A row under the card (environment, worktree, branch); the page color hides the timeline scrolling behind it. */
function ContextStrip({ className, ...props }: ComponentProps<"div">) {
  const slot = use(ContextSlotContext)?.slot ?? null;
  const strip = (
    <div
      data-slot="composer-context-strip"
      className={cn(
        "group/composer-context relative bg-background flex w-full items-center gap-2 overflow-x-clip px-2 pt-2 text-muted-foreground",
        slot !== null && "p-0",
        className,
      )}
      {...props}
    />
  );
  return slot === null ? strip : createPortal(strip, slot);
}

export const ComposerSurface = { Shell, Host, ContextSlot, ContextStrip };
