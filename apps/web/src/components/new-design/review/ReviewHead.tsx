import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The top of the Summary: the title, who opened the pull request, and what goes into what. */
export function ReviewHead({
  title,
  author,
  updated,
  base,
  head,
  files,
  diffStat,
  checkout,
  tools,
  notices,
}: {
  readonly title: ReactNode;
  readonly author: ReactNode;
  readonly updated: ReactNode;
  readonly base: ReactNode;
  readonly head: ReactNode;
  readonly files: ReactNode;
  readonly diffStat: ReactNode;
  readonly checkout: ReactNode;
  /** The repository, the number and what opens the branch somewhere. */
  readonly tools: ReactNode;
  readonly notices: ReactNode;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {notices}
      {title}
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-nd-text-muted">
        <span className="flex min-w-0 items-center gap-2">
          {author}
          {updated}
        </span>
        <span className="flex min-w-0 flex-1 basis-56 items-center gap-1.5 font-mono text-xs">
          {base}
          <ArrowLeftIcon
            aria-label={gt({
              context:
                "screen reader label for an arrow between the base branch, read before it, and the head branch, read after it",
            })`receives changes from`}
            className="size-3.5 shrink-0 text-nd-text-faint"
          />
          {head}
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums">
          {files}
          {diffStat}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {tools}
        {checkout}
      </div>
    </div>
  );
}

/** Something that stops the pull request, and the button that settles it. */
export function ReviewNotice({
  icon,
  children,
  action,
}: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly action: ReactNode;
}) {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-2.5 rounded-nd-item border border-warning/32 bg-warning-surface px-3.5 py-2 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning-foreground">
      {icon}
      <p className="min-w-40 flex-1">{children}</p>
      {action}
    </div>
  );
}
