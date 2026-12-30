import { sameSpace, spaceKey, type SpaceRef } from "@yunoo/client-runtime/state/open-space";
import type { EnvironmentId, ScopedThreadRef, SpaceList } from "@yunoo/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";
import { accountStorage } from "./signedOut";

interface SpaceStore {
  /** The space the person chose; null shows them all. */
  readonly open: SpaceRef | null;
  /** The last thread read in each space, by `spaceKey`. */
  readonly lastThreads: Readonly<Record<string, ScopedThreadRef>>;
  /** The spaces each server last sent, so the bar starts on the open one before any answers. */
  readonly known: Readonly<Partial<Record<EnvironmentId, SpaceList>>>;
  readonly setOpen: (open: SpaceRef | null) => void;
  readonly readThread: (space: SpaceRef, threadRef: ScopedThreadRef) => void;
  readonly keep: (lists: Readonly<Partial<Record<EnvironmentId, SpaceList>>>) => void;
}

/** What this device remembers of the spaces. Signing out clears it (`signOutCleanup.ts`). */
export const useSpaceStore = create<SpaceStore>()(
  persist(
    (set) => ({
      open: null,
      lastThreads: {},
      known: {},
      setOpen: (open) => set((state) => (sameSpace(state.open, open) ? state : { open })),
      readThread: (space, threadRef) =>
        set((state) => {
          const key = spaceKey(space);
          const last = state.lastThreads[key];
          return last?.threadId === threadRef.threadId &&
            last.environmentId === threadRef.environmentId
            ? state
            : { lastThreads: { ...state.lastThreads, [key]: threadRef } };
        }),
      keep: (known) => set({ known }),
    }),
    {
      name: "yunoo:spaces:v1",
      storage: createJSONStorage(() =>
        accountStorage(
          resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
        ),
      ),
    },
  ),
);
