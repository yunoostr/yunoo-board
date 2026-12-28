import type { WorkflowRun } from "@yunoo/contracts";

import { readWorkflowPane, type WorkflowPaneState } from "../workflows/workflowPane.logic";

/** What the page of a workflow written in code shows, as its address says it. */
export interface CodeWorkflowSearch extends WorkflowPaneState {
  readonly workflow?: string | undefined;
  /** One of its runs; the latest when there is none. */
  readonly run?: string | undefined;
  /** The history beside the run. */
  readonly history?: true | undefined;
  /** The file open in the editor, in place of the run. */
  readonly file?: string | undefined;
  /** Every workflow file of the server, or `file` as one of them. */
  readonly files?: true | undefined;
}

const LONGEST = 500;

const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" && value.length <= LONGEST ? value : undefined;
const flag = (value: unknown) => (value === true || value === "true" ? true : undefined);

// Every field is set: the router keeps an address value that is left out.
export const readCodeWorkflowSearch = (raw: Record<string, unknown>): CodeWorkflowSearch => ({
  workflow: text(raw.workflow),
  run: text(raw.run),
  history: flag(raw.history),
  file: text(raw.file),
  files: flag(raw.files),
  ...readWorkflowPane(raw.pane, raw.tab),
});

/** A run as a line of a history. */
export const historyRun = (run: WorkflowRun) => ({
  kind: "run" as const,
  runId: run.runId,
  startedAt: run.startedAt,
  endedAt: run.endedAt,
  run,
});

/** The file that defines `workflow`, by what each file says it defines: `name@version`. */
export const fileDefining = (
  files: ReadonlyArray<{ readonly name: string; readonly workflows: ReadonlyArray<string> }>,
  workflow: string,
): string | undefined =>
  files.find((file) => file.workflows.some((tag) => tag.replace(/@\d+$/, "") === workflow))?.name;
