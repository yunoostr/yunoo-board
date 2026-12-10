import { useGT } from "gt-react";

import type { InboxKind } from "./inbox.logic";

export const INBOX_KIND_CLASS: Record<InboxKind, string> = {
  "between-bots": "text-purple-600 dark:text-purple-400",
  "pr-ready": "text-success-foreground",
  question: "text-info-foreground",
  approval: "text-warning-foreground",
};

export function useInboxKindLabel() {
  const gt = useGT();
  return (kind: InboxKind) => {
    switch (kind) {
      case "between-bots":
        return gt`Between bots`;
      case "pr-ready":
        return gt`Ready to merge`;
      case "question":
        return gt`Questions`;
      case "approval":
        return gt`Approvals`;
    }
  };
}
