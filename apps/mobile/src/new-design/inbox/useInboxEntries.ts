import { isServerInOpenSpace } from "@yunoo/client-runtime/state/open-space";
import type { EnvironmentId } from "@yunoo/contracts";

import { inboxPage } from "../../features/inbox/inbox-page";
import { useAutomationInbox } from "../../state/automation-inbox";
import { useWorkflowQuestions } from "../../state/code-workflows";
import { useInbox } from "../../state/inbox";
import { useSpaceView } from "../../state/spaces";
import { useIsInboxEntryHere } from "../spaces/space-inbox";

/** What waits for the owner in the open space and what they decided there, from the threads, the automations and the workflows. */
export function useInboxEntries() {
  const inbox = useInbox();
  const automations = useAutomationInbox();
  const workflows = useWorkflowQuestions();
  const view = useSpaceView();
  const isHere = useIsInboxEntryHere();
  const isMachineHere = (environmentId: EnvironmentId) => isServerInOpenSpace(view, environmentId);
  return {
    waiting: inboxPage(inbox.pending, automations.waiting, workflows.entries, "createdAt").filter(
      isHere,
    ),
    // A workflow's run keeps what it was answered: its question is not listed again.
    decided: inboxPage(inbox.done, automations.done, [], "doneAt").filter(isHere),
    loaded: inbox.loaded && automations.loaded && workflows.loading.length === 0,
    // Counted by machine: nothing says in which space they are.
    othersCount: view.open === null ? inbox.othersCount : 0,
    offline: inbox.offlineEnvironmentIds.filter(isMachineHere),
    unanswered: inbox.unansweredEnvironmentIds.filter(isMachineHere),
    unreadWorkflows: workflows.unread.filter(isMachineHere),
    cutWorkflows: workflows.cut.filter(isMachineHere),
  };
}

export type InboxEntry = ReturnType<typeof useInboxEntries>["waiting"][number];
