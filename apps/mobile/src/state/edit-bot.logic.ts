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
