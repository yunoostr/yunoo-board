import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";
import { EnvironmentId, InboxItemId, ThreadId, type InboxItem } from "@yunoo/contracts";
import { Schema } from "effect";

/** What `PushNotifier` puts in a notification's `data`. */
const NotificationData = Schema.Struct({
  environmentId: EnvironmentId,
  itemId: InboxItemId,
  threadId: ThreadId,
});
export type NotificationTarget = typeof NotificationData.Type;

/** None for a notification that does not come from an inbox item. */
export const decodeNotificationTarget = Schema.decodeUnknownOption(NotificationData);

export type NotificationDestination = "wait" | "item" | "thread" | "inbox";

/**
 * Where a tap on a notification leads: the item's page; its chat when the item is done or its
 * machine's list no longer holds it; the Inbox tab when the environment is no longer linked. A
 * machine that does not answer cannot tell, and neither can one whose list is too slow to come
 * (`waitedTooLong`): the item's page shows loading or the failure instead of a guess.
 */
export function notificationDestination(input: {
  readonly connectionsReady: boolean;
  /** Null when the environment is not in the catalog. */
  readonly environment: { readonly enabled: boolean } | null;
  readonly phase: EnvironmentConnectionPhase | null;
  readonly listLoaded: boolean;
  /** The wait for the list ran out. */
  readonly waitedTooLong: boolean;
  readonly item: Pick<InboxItem, "doneAt"> | null;
}): NotificationDestination {
  if (!input.connectionsReady) return "wait";
  if (input.environment === null || !input.environment.enabled) return "inbox";
  if (input.item !== null) return input.item.doneAt === null ? "item" : "thread";
  if (input.phase !== null && isEnvironmentAway(input.phase)) return "item";
  if (input.listLoaded) return "thread";
  return input.waitedTooLong ? "item" : "wait";
}

/** How long a tap waits for a connected machine's list before opening the item's page. */
export const LIST_WAIT_LIMIT_MS = 6_000;

/** True the first time an id is seen: the system hands the same tap over again on each launch. */
export function firstTimeSeen(): (id: string) => boolean {
  const seen = new Set<string>();
  return (id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };
}

/**
 * With the app open, the inbox and its tab badge already update live: no banner, sound or list
 * entry. Every notification the app gets is an inbox item, and Android hands this callback no data
 * for some of them, so the choice does not read the payload.
 */
export const FOREGROUND_BEHAVIOR = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
} as const;
