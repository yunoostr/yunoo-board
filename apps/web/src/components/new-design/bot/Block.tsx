import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";

/** A titled part of a bot's page, with what acts on it at the end of its title. */
export function Block({
  title,
  action,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="mb-7 min-w-0" aria-label={title}>
      <div className="mb-2.5 flex h-5 items-center gap-3">
        <h2 className="min-w-0 truncate text-nd-body font-medium text-nd-text">{title}</h2>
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

/** One line of a framed list: what it is, then a quiet word on it. */
export function FramedRow({
  icon,
  end,
  children,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  readonly icon?: ReactNode;
  readonly end?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <li>
      <button type="button" className={cn(FRAMED_ROW_CLASS, "h-10", className)} {...props}>
        {icon}
        <span className="min-w-0 flex-1 truncate">{children}</span>{" "}
        {end ? (
          <span className="max-w-3/5 min-w-0 truncate text-xs text-nd-text-faint tabular-nums">
            {end}
          </span>
        ) : null}
      </button>
    </li>
  );
}
