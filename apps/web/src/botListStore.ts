import type { BotGroupId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

interface BotListStore {
  /** The whole list of bots in the sidebar is folded away. */
  readonly listCollapsed: boolean;
  /** The groups folded in the sidebar, by `groupKey`. */
  readonly collapsedGroups: ReadonlyArray<string>;
  /** What the user chose for a task's subagents, by `botTaskKey`; a task with no entry follows its default. */
  readonly openTasks: Readonly<Record<string, boolean>>;
  readonly setTaskOpen: (key: string, open: boolean) => void;
  readonly toggleList: () => void;
  readonly toggleGroup: (key: string) => void;
}

/** Group ids are only unique within one environment. */
export const botGroupKey = (environmentId: EnvironmentId, groupId: BotGroupId) =>
  `${environmentId}\u0000${groupId}`;

export const botTaskKey = (environmentId: EnvironmentId, threadId: ThreadId) =>
  `${environmentId}\u0000${threadId}`;

/** What the sidebar's list of bots keeps between launches. */
export const useBotListStore = create<BotListStore>()(
  persist(
    (set) => ({
      listCollapsed: false,
      collapsedGroups: [],
      openTasks: {},
      setTaskOpen: (key, open) =>
        set((state) => ({ openTasks: { ...state.openTasks, [key]: open } })),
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
