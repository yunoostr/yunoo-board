import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";

/** A row of the inbox: a thread's decision, or an automation's request. */
type InboxPageEntry =
  | (EnvironmentInboxItem & { readonly source: "thread" })
  | (EnvironmentAutomationItem & { readonly source: "automation" });

/**
 * One list of the threads' items and the automations' requests, newest first by `at`. Items that
 * tie keep the threads' first.
 */
export const inboxPage = (
  threads: ReadonlyArray<EnvironmentInboxItem>,
  automations: ReadonlyArray<EnvironmentAutomationItem>,
  at: "createdAt" | "doneAt",
): ReadonlyArray<InboxPageEntry> =>
  [
    ...threads.map((entry) => ({ ...entry, source: "thread" as const })),
    ...automations.map((entry) => ({ ...entry, source: "automation" as const })),
  ].sort((left, right) => (right.item[at] ?? "").localeCompare(left.item[at] ?? ""));
