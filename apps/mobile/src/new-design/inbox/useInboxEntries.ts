import { inboxPage } from "../../features/inbox/inbox-page";
import { useAutomationInbox } from "../../state/automation-inbox";
import { useWorkflowQuestions } from "../../state/code-workflows";
import { useInbox } from "../../state/inbox";

/** What waits for the owner and what they decided, from the threads, the automations and the workflows. */
export function useInboxEntries() {
  const inbox = useInbox();
  const automations = useAutomationInbox();
  const workflows = useWorkflowQuestions();
  return {
    waiting: inboxPage(inbox.pending, automations.waiting, workflows.entries, "createdAt"),
    // A workflow's run keeps what it was answered: its question is not listed again.
    decided: inboxPage(inbox.done, automations.done, [], "doneAt"),
    loaded: inbox.loaded && automations.loaded && workflows.loading.length === 0,
    othersCount: inbox.othersCount,
    offline: inbox.offlineEnvironmentIds,
    unanswered: inbox.unansweredEnvironmentIds,
    unreadWorkflows: workflows.unread,
    cutWorkflows: workflows.cut,
  };
}

export type InboxEntry = ReturnType<typeof useInboxEntries>["waiting"][number];
