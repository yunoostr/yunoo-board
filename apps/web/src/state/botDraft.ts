import { create } from "zustand";
import type { EnvironmentId, SpaceId } from "@yunoo/contracts";
import type { BotLook } from "@yunoo/shared/botLook";

export interface BotDraft extends BotLook {
  readonly name: string;
  readonly role: string;
  /** The imported picture as a data URL, shown instead of the look; null without one. */
  readonly photo: string | null;
  /** Null until the user picks one: the default environment applies meanwhile. */
  readonly environmentId: EnvironmentId | null;
  /** Null until the user picks one: it is then born in the open space. */
  readonly spaceId: SpaceId | null;
  /** It gets the instructions and the skills of the team lead. */
  readonly fromLead: boolean;
  /** The skills the person turned on or off, by name. */
  readonly pickedSkills: Readonly<Record<string, boolean>>;
  /** The parts of the face the person chose: a template leaves them. */
  readonly chosenLook: Partial<BotLook>;
}

/** The bot being typed on the "New bot" page, shared with the sidebar's draft row. */
export const useBotDraftStore = create<{
  draft: BotDraft | null;
  set: (draft: BotDraft | null) => void;
}>((set) => ({ draft: null, set: (draft) => set({ draft }) }));
