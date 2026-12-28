import { linkOptions } from "@tanstack/react-router";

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

/** Where what `search` showed is now. `environmentId` is its machine, when there is one. */
export const workflowsRedirect = (search: WorkflowsSearch, environmentId: string | null) => {
  const { definitions, file, pane, run, tab, view } = search;
  const isOfMachine = file !== undefined || definitions === true || run !== undefined;
  if (environmentId !== null && isOfMachine) {
    return linkOptions({
      to: "/automations/$environmentId/code",
      params: { environmentId },
      search:
        file !== undefined
          ? { files: true, file }
          : definitions === true
            ? { files: true }
            : { run, pane, tab },
    });
  }
  return view === "queue" ? linkOptions({ to: "/inbox" }) : linkOptions({ to: "/automations" });
};
