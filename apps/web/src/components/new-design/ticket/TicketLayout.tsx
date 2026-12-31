import { XIcon } from "lucide-react";
import type { ComponentProps, ReactNode, Ref } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

/** An issue's page: its title, what is said about it, and its fields beside that when there is room. */
export function TicketLayout({
  scrollRef,
  tools,
  notices,
  title,
  fields,
  fieldsLast = false,
  className,
  children,
  ...props
}: Omit<ComponentProps<"div">, "title" | "ref"> & {
  readonly scrollRef?: Ref<HTMLDivElement>;
  /** Above the title, for a panel that has no top row of its own. */
  readonly tools?: ReactNode;
  readonly notices?: ReactNode;
  readonly title: ReactNode;
  readonly fields: ReactNode;
  /** Where there is no room beside, the fields go under what is said rather than over it. */
  readonly fieldsLast?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      ref={scrollRef}
      data-slot="nd-ticket"
      className={cn(
        "scrollbar-gutter-both @container min-h-0 flex-1 overflow-y-auto text-nd-body text-nd-text",
        className,
      )}
      {...props}
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 pt-4 pb-10 @3xl:pt-9">
        {tools}
        {notices}
        {title}
        <div className="flex flex-col gap-8 @3xl:flex-row @3xl:gap-10">
          <div
            className={cn(
              "flex shrink-0 flex-col gap-7 @3xl:order-last @3xl:w-68",
              fieldsLast && "order-last",
            )}
          >
            {fields}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-9">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** One part of the page under its name. */
export function TicketSection({
  title,
  actions,
  className,
  children,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  readonly title: string;
  readonly actions?: ReactNode;
}) {
  return (
    <section aria-label={title} className={cn("flex flex-col gap-3", className)} {...props}>
      <div className="flex min-h-5 items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate font-medium">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Rows in one frame, a line between them. */
export function TicketCard({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      className={cn(
        "divide-y divide-nd-line overflow-hidden rounded-nd-item border border-nd-line",
        className,
      )}
      {...props}
    />
  );
}

export const TICKET_CARD_ROW_CLASS =
  "flex min-h-10 min-w-0 items-center gap-2.5 px-3.5 py-2 [&>svg]:shrink-0";

/** The name of what a row opens. The link covers the row it sits in. */
export const TICKET_ROW_LINK_CLASS =
  "min-w-0 flex-1 cursor-pointer truncate text-start outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset";

/** A field of the issue: its name on the left, its value or the control that changes it on the right. */
export function TicketField({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex min-h-9 items-center gap-3 px-3.5">
      <span className="shrink-0 text-nd-text-muted">{label}</span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-2">{children}</span>
    </li>
  );
}

/** What happened to the issue, oldest first, along one line. */
export function TicketTimeline(props: ComponentProps<"ol">) {
  return <ol className="flex flex-col" {...props} />;
}

const ITEM_CLASS = "group/item relative flex gap-2.5 pb-3.5 last:pb-0";

/** The line down to the next item. */
function Thread({ className }: { readonly className: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute bottom-1 left-3 w-px bg-nd-line-selected group-last/item:hidden",
        className,
      )}
    />
  );
}

export function TicketEvent({
  time,
  children,
}: {
  readonly time: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <li className={ITEM_CLASS}>
      <Thread className="top-5" />
      <span aria-hidden className="flex h-5 w-6 shrink-0 items-center justify-center">
        <span className="size-1.75 rounded-full border border-nd-text-faint" />
      </span>
      <p className="min-w-0 flex-1 text-nd-text-muted wrap-anywhere">
        {children}
        <span className="text-xs text-nd-text-faint"> · {time}</span>
      </p>
    </li>
  );
}

export function TicketComment({
  avatar,
  name,
  badge,
  time,
  internal = false,
  children,
  ...props
}: Omit<ComponentProps<"li">, "children"> & {
  readonly avatar: ReactNode;
  readonly name: ReactNode;
  readonly badge?: ReactNode;
  readonly time: ReactNode;
  /** Only the team reads it. */
  readonly internal?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <li className={ITEM_CLASS} {...props}>
      <Thread className="top-7" />
      <span className="flex size-6 shrink-0 items-center justify-center">{avatar}</span>
      <article
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-1 rounded-nd-item border border-nd-line px-3.5 py-2.5",
          internal && "border-warning/32 bg-warning-surface",
        )}
      >
        <h4 className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate font-medium">{name}</span>
          {badge}
          <span className="ml-auto shrink-0 text-xs text-nd-text-faint">{time}</span>
        </h4>
        {children}
      </article>
    </li>
  );
}

/** Someone who writes without a picture: the first letter of their name. */
export function LetterMark({ name }: { readonly name: string }) {
  return (
    <span
      aria-hidden
      className="flex size-6 items-center justify-center rounded-full bg-nd-text text-2xs font-semibold text-nd-panel uppercase"
    >
      {[...name][0]}
    </span>
  );
}

/** A label of the issue, and the button that takes it off. */
export function TicketLabel({
  children,
  dot,
  hint,
  onRemove,
  removeLabel,
}: {
  readonly children: string;
  /** What the tracker says about it, shown on hover. */
  readonly hint?: string | null | undefined;
  /** The tracker's own color for it. */
  readonly dot?: string | null;
  readonly onRemove?: (() => void) | undefined;
  readonly removeLabel: string;
}) {
  const label = (
    <span className="flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-nd-control border border-nd-line px-2 text-xs">
      {dot ? (
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: dot }}
        />
      ) : null}
      <span className="truncate">{children}</span>
      {onRemove === undefined ? null : (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="-mr-1 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <XIcon aria-hidden className="size-3" />
        </button>
      )}
    </span>
  );
  return hint ? <SharedTooltipTrigger render={label} label={hint} /> : label;
}
