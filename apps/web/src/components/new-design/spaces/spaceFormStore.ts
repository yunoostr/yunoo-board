import type { SpaceRef } from "@yunoo/client-runtime/state/open-space";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { create } from "zustand";

/** The window that makes or changes a space: what it opens on. */
export type SpaceForm =
  | {
      readonly kind: "new";
      /** Where to make it, with the bot it was asked for; the person's own choice without one. */
      readonly bot?: { readonly environmentId: EnvironmentId; readonly id: BotId };
    }
  | { readonly kind: "edit"; readonly space: SpaceRef };

export const useSpaceFormStore = create<{
  /** Null keeps the window closed. */
  readonly form: SpaceForm | null;
  readonly show: (form: SpaceForm | null) => void;
}>((set) => ({ form: null, show: (form) => set({ form }) }));
