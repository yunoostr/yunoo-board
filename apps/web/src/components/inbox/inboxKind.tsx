import { useGT } from "gt-react";

import type { InboxItem, InboxOutcome } from "@yunoo/contracts";

import type { BouilleState } from "../bots/Bouille";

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
