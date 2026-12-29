import { create } from "zustand";
import type { EnvironmentId, YUNOO_COLORS, BOT_ACCESSORIES } from "@yunoo/contracts";

export interface BotDraft {
  readonly name: string;
  readonly role: string;
  readonly color: (typeof YUNOO_COLORS)[number];
  readonly accessory: (typeof BOT_ACCESSORIES)[number];
  /** Null until the user picks one: the default environment applies meanwhile. */
  readonly environmentId: EnvironmentId | null;
}

/** The bot being typed on the "New bot" page, shared with the sidebar's draft row. */
export const useBotDraftStore = create<{
  draft: BotDraft | null;
  set: (draft: BotDraft | null) => void;
}>((set) => ({ draft: null, set: (draft) => set({ draft }) }));
