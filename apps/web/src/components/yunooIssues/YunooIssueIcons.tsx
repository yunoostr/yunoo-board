import type { YunooIssuePriority, YunooIssueStatus } from "@yunoo/contracts";

import { cn } from "~/lib/utils";

const STATUS_COLOR: Record<YunooIssueStatus, string> = {
  backlog: "text-muted-foreground",
  todo: "text-foreground/70",
  in_progress: "text-amber-500",
  in_review: "text-emerald-500",
  done: "text-violet-500",
  canceled: "text-muted-foreground",
};

/** Linear's status circles: dashed, empty, half, three quarters, checked, crossed. */
export function YunooIssueStatusIcon(props: {
  readonly status: YunooIssueStatus;
  readonly className?: string;
  /** A tracker's own color for the status, over the default. */
  readonly color?: string | undefined;
}) {
  const { status } = props;
  return (
    <svg
      aria-hidden
      data-issue-status={status}
      viewBox="0 0 16 16"
      fill="none"
      className={cn("size-4 shrink-0", STATUS_COLOR[status], props.className)}
      {...(props.color === undefined ? {} : { style: { color: props.color } })}
    >
      {status === "done" ? (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path
            d="m4.8 8.2 2.2 2.2 4.2-4.4"
            stroke="var(--background)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <circle
          cx="8"
          cy="8"
          r="6.25"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray={status === "backlog" ? "2.1 2.1" : undefined}
        />
      )}
      {status === "in_progress" ? <path d="M8 4a4 4 0 0 1 0 8Z" fill="currentColor" /> : null}
      {status === "in_review" ? <path d="M8 4a4 4 0 1 1-4 4h4Z" fill="currentColor" /> : null}
      {status === "canceled" ? (
        <path
          d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      ) : null}
    </svg>
  );
}

const BARS: Record<Exclude<YunooIssuePriority, "none" | "urgent">, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/** Three bars filled by level; a square for urgent; dashes for none. */
export function YunooIssuePriorityIcon(props: {
  readonly priority: YunooIssuePriority;
  readonly className?: string;
}) {
  const { priority } = props;
  const className = cn("size-4 shrink-0", props.className);
  if (priority === "urgent") {
    return (
      <svg aria-hidden viewBox="0 0 16 16" className={cn(className, "text-destructive")}>
        <rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="currentColor" />
        <path d="M8 4.5v4.2" stroke="var(--background)" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="8" cy="11.3" r="0.95" fill="var(--background)" />
      </svg>
    );
  }
  if (priority === "none") {
    return (
      <svg aria-hidden viewBox="0 0 16 16" className={cn(className, "text-muted-foreground")}>
        <path
          d="M3 8h2.5m2 0H10m2 0h1"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  const filled = BARS[priority];
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={cn(className, "text-foreground/80")}>
      {[0, 1, 2].map((index) => (
        <rect
          key={index}
          x={2.5 + index * 4}
          y={9 - index * 2.5}
          width="2.5"
          height={4.5 + index * 2.5}
          rx="0.8"
          fill="currentColor"
          opacity={index < filled ? 1 : 0.25}
        />
      ))}
    </svg>
  );
}
