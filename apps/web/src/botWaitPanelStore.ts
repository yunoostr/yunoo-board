import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { ScopedThreadRef } from "@yunoo/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

/** Threads whose panel stays collapsed; past this many, the ones collapsed first open again. */
const MAX_COLLAPSED = 200;

interface BotWaitPanelStore {
  /**
   * The threads whose panel the person collapsed, each with what its bots asked the person then.
   * Anything asked since opens the panel again.
   */
  readonly collapsed: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly setCollapsed: (key: string, seen: ReadonlyArray<string> | null) => void;
}

const useBotWaitPanelStore = create<BotWaitPanelStore>()(
  persist(
    (set) => ({
      collapsed: {},
      setCollapsed: (key, seen) =>
        set((state) => {
          const { [key]: _, ...others } = state.collapsed;
          return {
            collapsed:
              seen === null
                ? others
                : Object.fromEntries(
                    [...Object.entries(others), [key, seen] as const].slice(-MAX_COLLAPSED),
                  ),
          };
        }),
    }),
    {
      name: "yunoo:bot-wait-panel:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);

/** What the bots asked the person when they collapsed this thread's panel; null while it is open. */
export function useCollapsedBotWait(threadRef: ScopedThreadRef): ReadonlyArray<string> | null {
  return useBotWaitPanelStore((state) => state.collapsed[scopedThreadKey(threadRef)] ?? null);
}

export function collapseBotWait(threadRef: ScopedThreadRef, seen: ReadonlyArray<string>): void {
  useBotWaitPanelStore.getState().setCollapsed(scopedThreadKey(threadRef), seen);
}

export function expandBotWait(threadRef: ScopedThreadRef): void {
  useBotWaitPanelStore.getState().setCollapsed(scopedThreadKey(threadRef), null);
}
