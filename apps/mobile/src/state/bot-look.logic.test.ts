import type { BotYunooPicture } from "@yunoo/contracts";
import { type BotLook, EVERY_BOT_LOOK_PART, randomBotLook } from "@yunoo/shared/botLook";
import { describe, expect, it } from "vite-plus/test";

import { botLookPartsOf, editedBot, lookWithin } from "./bot-look.logic";

const server = (serverVersion: string, botLooks?: boolean) => ({
  serverVersion,
  capabilities: { repositoryIdentity: true, ...(botLooks === undefined ? {} : { botLooks }) },
});
const old = botLookPartsOf(server("0.7.1"));
const lila = {
  kind: "yunoo",
  color: "#8b5cf6",
  accessory: "glasses",
  look: { shape: "drop", color: "#c9b5f8", accessory: "crown" },
} satisfies BotYunooPicture;
const bot = { name: "Lila", role: "Travel", picture: lila };
const photo = { ...bot, picture: { kind: "image", file: "avatar.png" } as const };

describe("a server older than the shapes", () => {
  it("is told by its version, unless it says it keeps every look", () => {
    expect(old.shapes).toEqual(["round"]);
    expect(botLookPartsOf(server("0.8.0"))).toBe(EVERY_BOT_LOOK_PART);
    expect(botLookPartsOf(server("0.1.15", true))).toBe(EVERY_BOT_LOOK_PART);
  });

  it("is only offered what it keeps, by hand as at random", () => {
    const look: BotLook = { shape: "hand", color: "#f3cb3e", accessory: "none" };
    expect(lookWithin(old, look)).toEqual({
      shape: "round",
      color: "#f08a3c",
      accessory: "glasses",
    });
    for (let n = 0; n < 50; n += 1) {
      const next = randomBotLook({ current: look, taken: [], parts: old, random: Math.random });
      expect(lookWithin(old, next)).toEqual(next);
    }
  });
});

describe("editedBot", () => {
  it("has nothing to save until something differs from the bot", () => {
    for (const draft of [
      { look: null },
      { name: " Lila ", role: "Travel", look: { shape: "drop" } },
    ] as const) {
      expect(editedBot(bot, draft, EVERY_BOT_LOOK_PART).edit).toBeNull();
    }
  });

  it("sends only what was changed, and keeps an accessory this version cannot draw", () => {
    const { edit } = editedBot(bot, { role: "Maps", look: { shape: "ears" } }, EVERY_BOT_LOOK_PART);
    expect(edit).toEqual({
      profile: { role: "Maps" },
      picture: { kind: "yunoo", color: "#8b5cf6", accessory: "glasses", look: { shape: "ears" } },
    });
  });

  it("keeps a photo through a new name, until a face is picked", () => {
    const renamed = editedBot(photo, { name: "Lou", look: null }, EVERY_BOT_LOOK_PART);
    expect(renamed).toMatchObject({ keepsPhoto: true, edit: { profile: { name: "Lou" } } });
    expect(renamed.edit).not.toHaveProperty("picture");
    // The face it opens on counts once it is picked: the photo goes.
    const drawn = editedBot(photo, { look: { shape: "round" } }, EVERY_BOT_LOOK_PART);
    expect(drawn.keepsPhoto).toBe(false);
    expect(drawn.edit?.picture).toMatchObject({ kind: "yunoo", look: drawn.look });
  });
});
