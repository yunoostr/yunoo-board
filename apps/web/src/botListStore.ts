import type { BotGroupId, EnvironmentId } from "@yunoo/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

interface BotListStore {
  /** The whole list of bots in the sidebar is folded away. */
  readonly listCollapsed: boolean;
  /** The groups folded in the sidebar, by `groupKey`. */
  readonly collapsedGroups: ReadonlyArray<string>;
  readonly toggleList: () => void;
  readonly toggleGroup: (key: string) => void;
}

/** Group ids are only unique within one environment. */
export const botGroupKey = (environmentId: EnvironmentId, groupId: BotGroupId) =>
  `${environmentId}\u0000${groupId}`;

/** What the sidebar's list of bots keeps between launches. */
export const useBotListStore = create<BotListStore>()(
  persist(
    (set) => ({
      listCollapsed: false,
      collapsedGroups: [],
      toggleList: () => set((state) => ({ listCollapsed: !state.listCollapsed })),
      toggleGroup: (key) =>
        set((state) => ({
          collapsedGroups: state.collapsedGroups.includes(key)
            ? state.collapsedGroups.filter((entry) => entry !== key)
            : [...state.collapsedGroups, key],
        })),
    }),
    {
      name: "yunoo:bot-list:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);
