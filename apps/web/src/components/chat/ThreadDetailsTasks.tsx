import type { OrchestrationV2PlanStep } from "@yunoo/contracts";
import { CheckIcon, CircleDotIcon, CircleIcon } from "~/icons";
import { msg, useMessages, type Msg } from "gt-react";

import { cn } from "../../lib/utils";
import { formatDuration } from "@yunoo/shared/orchestrationTimingCopy";
import type { TaskListPlan } from "@yunoo/client-runtime/state/thread-execution";

const STATUS_LABEL = {
  pending: msg({ context: "task step that has not started" })`Pending`,
  running: msg("Running"),
  completed: msg("Completed"),
} satisfies Record<OrchestrationV2PlanStep["status"], string | Msg>;

export function TaskSteps({ steps }: { readonly steps: TaskListPlan["steps"] }) {
  const m = useMessages();
  return steps.map((step) => (
    <li key={step.id} className="flex min-w-0 items-start gap-2 px-2.5 py-1">
      <span
        aria-hidden
        className={cn(
          "flex h-4 shrink-0 items-center [&>svg]:size-3.5",
          step.status === "completed"
            ? "text-success"
            : step.status === "running"
              ? "text-primary"
              : "text-muted-foreground/40",
        )}
      >
        {step.status === "completed" ? (
          <CheckIcon />
        ) : step.status === "running" ? (
          <CircleDotIcon />
        ) : (
          <CircleIcon />
        )}
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 wrap-anywhere",
          step.status === "completed"
            ? "text-muted-foreground/60"
            : step.status === "running"
              ? "text-foreground/90"
              : "text-muted-foreground",
        )}
      >
        <span className="sr-only">{m(STATUS_LABEL[step.status])}: </span>
        {step.text}
      </span>
      {step.durationMs !== undefined ? (
        <span className="shrink-0 text-3xs/4 text-muted-foreground/50 tabular-nums">
          {formatDuration(step.durationMs, m)}
        </span>
      ) : null}
    </li>
  ));
}
