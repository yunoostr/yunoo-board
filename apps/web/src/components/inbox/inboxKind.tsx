import { useGT } from "gt-react";

import type { InboxItem, InboxOutcome } from "@yunoo/contracts";

import type { BouilleState } from "../bots/Bouille";
import type { InboxKind } from "./inbox.logic";

export const INBOX_KIND_CLASS: Record<InboxKind, string> = {
  "issue-plan": "text-info-foreground",
  "between-bots": "text-purple-600 dark:text-purple-400",
  "pr-ready": "text-success-foreground",
  question: "text-info-foreground",
  approval: "text-warning-foreground",
  "task-done": "text-success-foreground",
  "preview-ready": "text-info-foreground",
};

/** An open decision keeps the bot waiting; an update, or a decision already taken, means it finished. */
export const inboxBouilleState = (
  item: Pick<InboxItem, "kind" | "doneAt" | "outcome">,
): BouilleState =>
  item.doneAt !== null ||
  item.outcome !== undefined ||
  item.kind === "task-done" ||
  item.kind === "preview-ready"
    ? "done"
    : "waiting";

export function useInboxKindLabel() {
  const gt = useGT();
  return (kind: InboxKind) => {
    switch (kind) {
      case "issue-plan":
        return gt`Plans to approve`;
      case "between-bots":
        return gt`Between bots`;
      case "pr-ready":
        return gt`Ready to merge`;
      case "question":
        return gt`Questions`;
      case "approval":
        return gt`Approvals`;
      case "task-done":
        return gt`Task finished`;
      case "preview-ready":
        return gt`Preview ready`;
    }
  };
}

export function useInboxOutcomeLabel() {
  const gt = useGT();
  return (outcome: InboxOutcome) => {
    switch (outcome) {
      case "merged":
        return gt`Merged`;
      case "answered":
        return gt`Answered`;
      case "approved":
        return gt`Approved`;
      case "denied":
        return gt`Denied`;
      case "continued":
        return gt`Continued`;
      case "stopped":
        return gt`Stopped`;
      case "changes-requested":
        return gt`Changes requested`;
    }
  };
}
