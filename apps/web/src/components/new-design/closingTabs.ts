import type { ThreadId } from "@yunoo/contracts";
import { create } from "zustand";

import type { TabThread } from "./threadTabs.logic";

/**
 * The tabs being closed. Null takes the tab out at once, until the user is elsewhere; a thread the
 * server may refuse to close is shown as it was, until the answer. Kept out of the row, which starts
 * over when a chat not sent yet gives way to a thread.
 */
export const useClosingTabs = create<{
  readonly closing: ReadonlyMap<ThreadId, TabThread["thread"] | null>;
  /** When a cross last closed a tab, on the clock of the events. */
  readonly closedAt: number;
}>(() => ({ closing: new Map(), closedAt: -Infinity }));

export const setClosing = (id: ThreadId, shownAs: TabThread["thread"] | null) =>
  useClosingTabs.setState(({ closing }) => ({ closing: new Map(closing).set(id, shownAs) }));

export const endClosing = (id: ThreadId) =>
  useClosingTabs.setState(({ closing }) => {
    const next = new Map(closing);
    next.delete(id);
    return { closing: next };
  });
