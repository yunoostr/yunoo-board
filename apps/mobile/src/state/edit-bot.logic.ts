import type { BotEdit } from "./bot-look.logic";

/** `refused` by the server: nothing was written. Otherwise nobody knows. */
export type BotWrite =
  | { readonly status: "ok" }
  | { readonly status: "failed"; readonly refused: boolean };

export type BotEditOutcome =
  | { readonly status: "saved" }
  /** `profileSaved`: the name and the role went through, the face did not. */
  | {
      readonly status: "failed";
      readonly refused: boolean;
      readonly profileSaved: boolean;
    };

/**
 * What a failed save leaves the person with. `refused`: the bot is as it was before the first try.
 * `refused-after-change`: this try wrote nothing, but an earlier one did, or may have.
 */
type BotEditNotice =
  | "refused"
  | "refused-after-change"
  | "unanswered"
  | "face-refused"
  | "face-unanswered";

/** What is known of the tries to save, until the screen closes. */
interface BotEditTries {
  /** A try wrote the name and the role. */
  readonly profileSaved: boolean;
  /** A try got no answer: what it sent may be saved. */
  readonly unanswered: boolean;
  /** Of the last try; null once the person goes on. */
  readonly notice: BotEditNotice | null;
}

export const NO_EDIT_TRIES: BotEditTries = {
  profileSaved: false,
  unanswered: false,
  notice: null,
};

export function afterEditTry(
  before: BotEditTries,
  edit: BotEdit,
  outcome: Extract<BotEditOutcome, { status: "failed" }>,
): BotEditTries {
  const unanswered = before.unanswered || !outcome.refused;
  const onlyFaceLeft = outcome.profileSaved || (before.profileSaved && edit.profile === undefined);
  const notice = onlyFaceLeft
    ? unanswered
      ? "face-unanswered"
      : "face-refused"
    : !outcome.refused
      ? "unanswered"
      : before.profileSaved || before.unanswered
        ? "refused-after-change"
        : "refused";
  return { profileSaved: before.profileSaved || outcome.profileSaved, unanswered, notice };
}

/** Saves the name and the role, then the face: two calls, and the second waits for the first. */
export async function saveBotEdit(
  deps: {
    readonly update: (profile: NonNullable<BotEdit["profile"]>) => Promise<BotWrite>;
    readonly setPicture: (picture: NonNullable<BotEdit["picture"]>) => Promise<BotWrite>;
  },
  { profile, picture }: BotEdit,
): Promise<BotEditOutcome> {
  if (profile !== undefined) {
    const written = await deps.update(profile);
    if (written.status === "failed") return { ...written, profileSaved: false };
  }
  if (picture !== undefined) {
    const written = await deps.setPicture(picture);
    if (written.status === "failed") return { ...written, profileSaved: profile !== undefined };
  }
  return { status: "saved" };
}
