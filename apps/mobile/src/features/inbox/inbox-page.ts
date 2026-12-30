import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import type { EnvironmentWorkflowQuestion } from "@yunoo/client-runtime/state/codeWorkflows";
import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";

/** A row of the inbox: a thread's decision, an automation's request, or a workflow's question. */
export type InboxPageEntry =
  | (EnvironmentInboxItem & { readonly source: "thread" })
  | (EnvironmentAutomationItem & { readonly source: "automation" })
  | (EnvironmentWorkflowQuestion & { readonly source: "workflow" });

/**
 * One list of the threads' items, the automations' requests and the workflows' questions, newest
 * first by `at`. Items that tie keep that order.
 */
export const inboxPage = (
  threads: ReadonlyArray<EnvironmentInboxItem>,
  automations: ReadonlyArray<EnvironmentAutomationItem>,
  workflows: ReadonlyArray<EnvironmentWorkflowQuestion>,
  at: "createdAt" | "doneAt",
): ReadonlyArray<InboxPageEntry> =>
  [
    ...threads.map((entry) => ({ ...entry, source: "thread" as const })),
    ...automations.map((entry) => ({ ...entry, source: "automation" as const })),
    ...workflows.map((entry) => ({ ...entry, source: "workflow" as const })),
  ].sort((left, right) => (right.item[at] ?? "").localeCompare(left.item[at] ?? ""));
