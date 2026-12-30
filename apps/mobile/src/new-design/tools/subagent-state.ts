import { isActiveSubagentStatus } from "@yunoo/client-runtime/state/subagentRuntime";
import type { ThreadDot } from "@yunoo/client-runtime/state/thread-dot";
import type { ThreadSubagentOverviewRow } from "@yunoo/client-runtime/state/thread-subagents";
import type { OrchestrationV2ThreadShell } from "@yunoo/contracts";

export type SubagentState = {
  readonly dot: Extract<ThreadDot, "input" | "working" | "done" | "failed" | "stopped">;
  /** What it cannot go on without. */
  readonly needs: "approval" | "answer" | null;
};

/** A subagent's state in the words of a thread's: what waits for the user comes first. */
export function subagentState(
  row: Pick<ThreadSubagentOverviewRow, "status"> & {
    readonly childShell: Pick<OrchestrationV2ThreadShell, "pendingRuntimeRequest"> | null;
  },
): SubagentState {
  const request = row.childShell?.pendingRuntimeRequest;
  if (request && request.kind !== "auth_refresh") {
    return { dot: "input", needs: request.kind === "user_input" ? "answer" : "approval" };
  }
  if (isActiveSubagentStatus(row.status)) return { dot: "working", needs: null };
  switch (row.status) {
    case "completed":
      return { dot: "done", needs: null };
    case "failed":
      return { dot: "failed", needs: null };
    default:
      return { dot: "stopped", needs: null };
  }
}
