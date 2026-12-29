import { create } from "zustand";
import type { EnvironmentId } from "@yunoo/contracts";
import type { BotLook } from "@yunoo/shared/botLook";

export interface BotDraft extends BotLook {
  readonly name: string;
  readonly role: string;
  /** The imported picture as a data URL, shown instead of the look; null without one. */
  readonly photo: string | null;
  /** Null until the user picks one: the default environment applies meanwhile. */
  readonly environmentId: EnvironmentId | null;
}

/** The bot being typed on the "New bot" page, shared with the sidebar's draft row. */
export const useBotDraftStore = create<{
  draft: BotDraft | null;
  set: (draft: BotDraft | null) => void;
}>((set) => ({ draft: null, set: (draft) => set({ draft }) }));
