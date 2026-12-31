import type { ReactNode } from "react";

/** A titled block of rows. */
export function CatalogSection(props: {
  readonly title: ReactNode;
  readonly count: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col">
      <div className="mb-1 flex items-baseline gap-2 px-2">
        <h2 className="text-base font-semibold">{props.title}</h2>
        <span className="text-sm text-muted-foreground tabular-nums">{props.count}</span>
        <span className="flex-1" />
      </div>
      {props.children}
    </section>
  );
}
