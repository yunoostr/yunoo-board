import type { BotGroupId, BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

interface BotListStore {
  /** The groups folded in the sidebar, by `groupKey`. */
  readonly collapsedGroups: ReadonlyArray<string>;
  /** The bots whose threads are folded under their row, by `botFoldKey`. */
  readonly collapsedBots: ReadonlyArray<string>;
  readonly toggleBot: (key: string) => void;
  /** What the user chose for a task's subagents, by `botTaskKey`; a task with no entry follows its default. */
  readonly openTasks: Readonly<Record<string, boolean>>;
  readonly setTaskOpen: (key: string, open: boolean) => void;
  readonly toggleGroup: (key: string) => void;
}

/** Group ids are only unique within one environment. */
export const botGroupKey = (environmentId: EnvironmentId, groupId: BotGroupId) =>
  `${environmentId}\u0000${groupId}`;

export const botFoldKey = (environmentId: EnvironmentId | null, botId: BotId) =>
  `${environmentId ?? ""}\u0000${botId}`;

export const botTaskKey = (environmentId: EnvironmentId, threadId: ThreadId) =>
  `${environmentId}\u0000${threadId}`;

/** What the sidebar's list of bots keeps between launches. */
export const useBotListStore = create<BotListStore>()(
  persist(
    (set) => ({
      collapsedGroups: [],
      collapsedBots: [],
      openTasks: {},
      toggleBot: (key) =>
        set((state) => ({
          collapsedBots: state.collapsedBots.includes(key)
            ? state.collapsedBots.filter((entry) => entry !== key)
            : [...state.collapsedBots, key],
        })),
      setTaskOpen: (key, open) =>
        set((state) => ({ openTasks: { ...state.openTasks, [key]: open } })),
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
