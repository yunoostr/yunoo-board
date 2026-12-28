import {
  type CodeWorkflow,
  workflowRunAbout,
  type WorkflowRunNode,
  workflowRunNow,
  workflowRunState,
} from "@yunoo/client-runtime/workflows";
import { useGT, useMessages } from "gt-react";

import type { LineTone } from "./automationRunText";
import { useOpening } from "./automationRunText";
import { useWhen } from "./automationWhen";

/** How a workflow written in code goes, in the line under its name. */
export function useCodeWorkflowLine() {
  const gt = useGT();
  const m = useMessages();
  const when = useWhen();
  const opening = useOpening();
  return (
    { workflow, latest, needsYou, hasRun }: CodeWorkflow,
    hasLatestRuns: boolean,
  ): { readonly text: string; readonly isWarning: boolean } => {
    const plain = (text: string) => ({ text, isWarning: false });
    const said = ({ run }: WorkflowRunNode, result: string) =>
      gt`${{ when: opening(when.past(run.startedAt)) }}: ${{ result }}`;
    if (needsYou !== null) {
      return {
        text: said(needsYou, workflowRunNow(needsYou, m)),
        isWarning: needsYou.run.status === "paused",
      };
    }
    if (workflow.isFileGone === true) {
      return {
        text: gt`Its file was deleted: its last version runs until its runs are over`,
        isWarning: true,
      };
    }
    if (workflow.hasProblem === true) {
      return { text: gt`Its file has a problem: its last change does not run`, isWarning: true };
    }
    if (latest === null) {
      return plain(hasLatestRuns && !hasRun ? gt`Has not run yet` : gt`No recent run`);
    }
    const { run } = latest;
    const at = when.past(run.startedAt);
    switch (run.status) {
      case "running":
      case "waiting":
      case "paused":
        return plain(gt`Running since ${{ when: at }}`);
      case "cancelled":
        return plain(gt`${{ when: opening(at) }}: stopped before the end`);
      case "completed":
      case "stopped":
      case "skipped":
        return plain(said(latest, workflowRunNow(latest, m)));
    }
  };
}

const TONES: Record<ReturnType<typeof workflowRunState>["tone"], LineTone> = {
  input: "waiting",
  failed: "failed",
  working: "running",
  quiet: "nothing",
  done: "done",
};

/** A run of it, as a line of its history: what it was about, and what came of it. */
export function useCodeRunLine() {
  const gt = useGT();
  const m = useMessages();
  return (node: WorkflowRunNode): { readonly tone: LineTone; readonly text: string } => {
    const { run } = node;
    const { tone, word } = workflowRunState(node, m);
    const now = workflowRunNow(node, m);
    const about = workflowRunAbout(run);
    const result =
      run.status !== "skipped"
        ? now
        : (run.detail ?? "").trim() === ""
          ? word
          : gt`${{ item: word }}: ${{ result: now }}`;
    return {
      // Quiet while it goes on: it sleeps or waits for its turn.
      tone: run.endedAt === null && tone === "quiet" ? "running" : TONES[tone],
      text: about === null ? result : gt`${{ item: about }}: ${{ result }}`,
    };
  };
}
