import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

interface AutomationListStore {
  /** The sections folded in the list by bot, by `AutomationSection.key`; the others are open. */
  readonly collapsed: ReadonlyArray<string>;
  readonly toggle: (key: string) => void;
}

/** What the Automations page keeps between launches. */
export const useAutomationListStore = create<AutomationListStore>()(
  persist(
    (set) => ({
      collapsed: [],
      toggle: (key) =>
        set((state) => ({
          collapsed: state.collapsed.includes(key)
            ? state.collapsed.filter((entry) => entry !== key)
            : [...state.collapsed, key],
        })),
    }),
    {
      name: "yunoo:automation-list:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);
