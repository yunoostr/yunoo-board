import { useGT } from "gt-react";
import { useEffect } from "react";

import { announce } from "~/lib/announce";
import { useInboxLoaded } from "~/state/inbox";

// Shared by every mounted entry, so a remount or a second sidebar never says a count twice.
let spokenCount: number | null = null;
let spokenSpace: string | null = null;

/**
 * The count of decisions waiting, with the inbox's accessible name. Speaks a changed count, unless
 * it only changed with the open `space`.
 */
export function useInboxEntry(count: number, space: string | null = null) {
  const gt = useGT();
  const loaded = useInboxLoaded();
  const waiting = gt`${{ count }} waiting for you`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- speaks a changed count once, as the old status badge did; the button's own name stays as it is
  useEffect(() => {
    // Lists still arriving, at launch or from a machine that just connected, are not news.
    if (!loaded) {
      spokenCount = null;
      return;
    }
    // The first count is not news: a screen reader hears it on the button.
    if (spokenCount !== null && spokenSpace === space && count !== spokenCount && count > 0)
      announce(waiting, "inbox-count");
    spokenCount = count;
    spokenSpace = space;
  }, [count, loaded, space, waiting]);
  const name = gt`Inbox`;
  return {
    count,
    name,
    label: count > 0 ? gt`${{ name }}, ${{ count }} waiting for you` : name,
    badge: count > 99 ? "99+" : String(count),
  };
}
