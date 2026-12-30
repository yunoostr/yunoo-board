import type { EnvironmentId, InboxItemId } from "@yunoo/contracts";
import { useEffect, useRef } from "react";

import { inboxEnvironment, useInboxItem } from "../../state/inbox";
import { useAtomCommand } from "../../state/use-atom-command";

/** Clears the unread dot of an item, once it is on screen. */
export function useMarkInboxItemRead(environmentId: EnvironmentId, itemId: InboxItemId) {
  const entry = useInboxItem(environmentId, itemId);
  const markRead = useAtomCommand(inboxEnvironment.markRead, { reportFailure: false });
  const marked = useRef<string | null>(null);
  const unread = entry !== null && entry.item.readAt === null && entry.item.doneAt === null;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- tells the server once per opened item; the list then clears the unread dot
  useEffect(() => {
    if (!unread || marked.current === itemId) return;
    marked.current = itemId;
    void markRead({ environmentId, input: { ids: [itemId], read: true } });
  }, [unread, itemId, environmentId, markRead]);
}
