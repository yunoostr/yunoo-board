import { useAtomValue } from "@effect/atom-react";
import {
  createInboxEnvironmentAtoms,
  doneInboxItems,
  inboxUpdates,
  pendingInboxItems,
} from "@yunoo/client-runtime/state/inbox";
import { type EnvironmentId, type InboxItem, inboxBadgeCount } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { useEnvironmentQueryData } from "./query";

export const inboxEnvironment = createInboxEnvironmentAtoms(connectionAtomRuntime);

const NO_ITEMS: ReadonlyArray<InboxItem> = [];

/** What this computer's own server holds: decisions waiting (`items`), updates, and decisions taken. */
export function usePrimaryInbox(): {
  readonly environmentId: EnvironmentId | null;
  readonly items: ReadonlyArray<InboxItem>;
  readonly updates: ReadonlyArray<InboxItem>;
  readonly done: ReadonlyArray<InboxItem>;
  /** False until the server has sent its first list. */
  readonly loaded: boolean;
} {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const items = useEnvironmentQueryData(
    environmentId === null ? null : inboxEnvironment.list({ environmentId, input: {} }),
  );
  return {
    environmentId,
    items: items === null ? NO_ITEMS : pendingInboxItems(items),
    updates: items === null ? NO_ITEMS : inboxUpdates(items),
    done: items === null ? NO_ITEMS : doneInboxItems(items),
    loaded: items !== null,
  };
}

export function usePrimaryInboxBadgeCount(): number {
  return inboxBadgeCount(usePrimaryInbox().items);
}
