import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";

/** A titled part of a bot's page, with what acts on it at the end of its title. */
export function Block({
  title,
  count,
  action,
  children,
}: {
  readonly title: string;
  readonly count?: number;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="mb-7 min-w-0" aria-label={title}>
      <div className="mb-2.5 flex h-5 items-center gap-3">
        <h2 className="min-w-0 truncate text-nd-body font-medium text-nd-text">{title}</h2>
        {count === undefined ? null : (
          <span className="-ms-1 text-nd-text-faint tabular-nums">{count}</span>
        )}
        {action ? <span className="ms-auto flex shrink-0 gap-3">{action}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** "See all", "Edit": quiet words beside a title. */
export function BlockAction({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "cursor-pointer -mx-1 rounded-sm px-1 text-xs font-medium text-nd-text-faint outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        className,
      )}
      {...props}
    />
  );
}

/** What a part says when it holds nothing: no frame around nothing. */
export function BlockEmpty({ children }: { readonly children: ReactNode }) {
  return <p className="text-nd-text-muted">{children}</p>;
}

/** The icon of a line: a service's logo is as big as the others. */
export const LINE_ICON_CLASS = "flex shrink-0 text-nd-text-muted [&_svg]:size-4";

export function FramedList({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      className={cn(
        "divide-y divide-nd-line overflow-hidden rounded-nd-panel border border-nd-line",
        className,
      )}
      {...props}
    />
  );
}

export const FRAMED_ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2.5 px-3.5 text-start text-nd-body text-nd-text outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-nd-hover";

/** What a line is, and under it, more quietly, what is new about it. */
export function FramedText(props: { readonly title: ReactNode; readonly description?: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate">{props.title}</span>
      {props.description ? (
        <span className="block truncate text-xs text-nd-text-faint">{props.description}</span>
      ) : null}
    </span>
  );
}

/** One line of a framed list: what it is, then a quiet word on it. */
export function FramedRow({
  icon,
  end,
  description,
  children,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  readonly icon?: ReactNode;
  readonly end?: ReactNode;
  /** A second line, which makes the row taller even when it is empty. */
  readonly description?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        className={cn(FRAMED_ROW_CLASS, description === undefined ? "h-10" : "h-13.5", className)}
        {...props}
      >
        {icon}
        <FramedText title={children} description={description} />{" "}
        {end ? (
          <span className="max-w-3/5 min-w-0 truncate text-xs text-nd-text-faint tabular-nums">
            {end}
          </span>
        ) : null}
      </button>
    </li>
  );
}

/**
 * A line that holds more to press than itself: the whole line opens it, and `end` and the links of
 * its description stay above that.
 */
export function FramedItem(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: ReactNode;
  readonly end: ReactNode;
  /** Left out when it opens nothing. */
  readonly onOpen?: (() => void) | undefined;
}) {
  return (
    <li className="relative flex min-h-13.5 min-w-0 items-center gap-2.5 px-3.5 py-2 text-nd-body text-nd-text has-[>div>[data-slot=nd-open]]:hover:bg-nd-hover">
      {props.icon}
      <div className="min-w-0 flex-1">
        {props.onOpen === undefined ? (
          <span className="block truncate">{props.title}</span>
        ) : (
          <button
            type="button"
            data-slot="nd-open"
            onClick={props.onOpen}
            className="block max-w-full cursor-pointer truncate text-start outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          >
            {props.title}
          </button>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-nd-text-faint [&_a]:relative [&_a]:z-1">
          {props.description}
        </div>
      </div>
      <div className="relative z-1 flex shrink-0 items-center gap-3 text-xs [--text-sm:var(--text-xs)] text-nd-text-faint">
        {props.end}
      </div>
    </li>
  );
}
