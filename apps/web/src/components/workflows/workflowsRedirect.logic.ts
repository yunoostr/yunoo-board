import type { CodeWorkflowSearch } from "../automations/codeWorkflow.logic";
import { readWorkflowPane, type WorkflowPaneState } from "./workflowPane.logic";

/** An address of the page workflows had to themselves, before they joined the automations. */
export interface WorkflowsSearch extends WorkflowPaneState {
  readonly env?: string | undefined;
  readonly run?: string | undefined;
  readonly definitions?: true | undefined;
  readonly file?: string | undefined;
  readonly view?: "queue" | undefined;
}

const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

// Every field is set: the router keeps an address value that is left out.
export const readWorkflowsSearch = (raw: Record<string, unknown>): WorkflowsSearch => ({
  env: text(raw.env),
  run: text(raw.run),
  definitions: raw.definitions === true || raw.definitions === "true" ? true : undefined,
  file: text(raw.file),
  view: raw.view === "queue" ? "queue" : undefined,
  ...readWorkflowPane(raw.pane, raw.tab),
});

/**
 * Where what `search` showed is now: the runs or the files of a machine, which `environmentId` is
 * when there is one, or the page that has what it showed of all.
 */
export const workflowsRedirect = (
  search: WorkflowsSearch,
  environmentId: string | null,
):
  | { readonly to: "code"; readonly environmentId: string; readonly search: CodeWorkflowSearch }
  | { readonly to: "/inbox" | "/automations" } => {
  const { definitions, file, pane, run, tab, view } = search;
  if (environmentId !== null) {
    if (file !== undefined) return { to: "code", environmentId, search: { files: true, file } };
    if (definitions === true) return { to: "code", environmentId, search: { files: true } };
    if (run !== undefined) return { to: "code", environmentId, search: { run, pane, tab } };
  }
  return { to: view === "queue" ? "/inbox" : "/automations" };
};
