import type * as React from "react";

/** What a panel shows when it has nothing yet: one sentence, and at most one action. */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col items-center justify-center p-8 text-center text-nd-body text-nd-text [&>svg]:mb-3 [&>svg]:text-nd-text-muted [&>svg:not([class*='size-'])]:size-5"
      data-slot="nd-empty-state"
    >
      {icon}
      <p className="font-medium">{title}</p>
      {description ? (
        <p className="mt-1 max-w-80 text-balance text-nd-text-muted">{description}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
