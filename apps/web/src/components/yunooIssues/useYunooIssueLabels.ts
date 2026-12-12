import type { YunooIssuePriority, YunooIssueStatus } from "@yunoo/contracts";
import { useGT } from "gt-react";

export function useYunooIssueLabels(): {
  readonly status: Record<YunooIssueStatus, string>;
  readonly priority: Record<YunooIssuePriority, string>;
} {
  const gt = useGT();
  return {
    status: {
      backlog: gt`Backlog`,
      todo: gt`Todo`,
      in_progress: gt`In Progress`,
      in_review: gt`In Review`,
      done: gt`Done`,
      canceled: gt`Canceled`,
    },
    priority: {
      none: gt`No priority`,
      urgent: gt`Urgent`,
      high: gt`High`,
      medium: gt`Medium`,
      low: gt`Low`,
    },
  };
}
