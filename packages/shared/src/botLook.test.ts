import type { BotYunooPicture } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type BotLook, botLookOf, botPictureOf, changeBotLook, keepBotLook } from "./botLook.ts";

const lila = {
  kind: "yunoo",
  color: "#8b5cf6",
  accessory: "glasses",
  look: { shape: "drop", color: "#c9b5f8", accessory: "none" },
} satisfies BotYunooPicture;

describe("botLookOf", () => {
  it("reads the real look, and a bot without one as round", () => {
    expect(botLookOf(lila)).toEqual({ shape: "drop", color: "#c9b5f8", accessory: "none" });
    expect(botLookOf({ kind: "yunoo", color: "#e5534b", accessory: "beret" })).toEqual({
      shape: "round",
      color: "#e5534b",
      accessory: "beret",
    });
  });

  it("falls back on what every version knows for a value it does not know", () => {
    expect(botLookOf({ ...lila, look: { shape: "star", color: 3, accessory: "crown" } })).toEqual({
      shape: "round",
      color: "#8b5cf6",
      accessory: "glasses",
    });
  });
});

it("writes a newer accessory beside the nearest one every version knows", () => {
  const picture = botPictureOf({ color: "#38a8f5", accessory: "cap" });
  expect(picture).toMatchObject({ accessory: "hardhat", look: { accessory: "cap" } });
  expect(botLookOf(picture).accessory).toBe("cap");
  expect(botPictureOf({ color: "#38a8f5", accessory: "beret" })).not.toHaveProperty("look");
});

it("writes a look every version can read, and reads the same one back", () => {
  const look: BotLook = { shape: "pigtails", color: "#f3cb3e", accessory: "none" };
  const picture = botPictureOf(look);
  expect(picture).toMatchObject({ color: "#f08a3c", accessory: "glasses", look });
  expect(botLookOf(picture)).toEqual(look);
});

describe("keepBotLook", () => {
  const { look: _look, ...fromOldApp } = lila;

  it("keeps the look when an older app sends back what it was shown", () => {
    expect(keepBotLook(lila, fromOldApp)).toEqual(lila);
  });

  it("takes only what the person changed in an older app", () => {
    expect(keepBotLook(lila, { ...fromOldApp, accessory: "beret" })).toEqual({
      ...lila,
      accessory: "beret",
      look: { shape: "drop", color: "#c9b5f8" },
    });
    expect(keepBotLook(lila, { ...fromOldApp, color: "#e5534b" })).toEqual({
      ...lila,
      color: "#e5534b",
      look: { shape: "drop", accessory: "none" },
    });
  });

  it("takes a choice that says it is one, even when it is the nearest value", () => {
    const next = keepBotLook(lila, { ...fromOldApp, look: { accessory: "glasses" } });
    expect(botLookOf(next)).toEqual({ shape: "drop", color: "#c9b5f8", accessory: "glasses" });
  });

  it("keeps a value of a newer version through a change", () => {
    const newer = { ...lila, look: { shape: "star", pattern: "dots" } } satisfies BotYunooPicture;
    expect(keepBotLook(newer, { ...fromOldApp, color: "#e5534b" }).look).toEqual(newer.look);
  });
});

describe("changeBotLook", () => {
  it("changes the parts a person picked, the nearest value to the old one included", () => {
    const sent = changeBotLook(lila, { color: "#8b5cf6" });
    expect(sent).toEqual({ ...lila, look: { color: "#8b5cf6" } });
    expect(botLookOf(keepBotLook(lila, sent))).toEqual({
      shape: "drop",
      color: "#8b5cf6",
      accessory: "none",
    });
  });

  it("gives an older version a color and an accessory it knows", () => {
    expect(changeBotLook(lila, { color: "#f3cb3e", accessory: "cap" })).toMatchObject({
      color: "#f08a3c",
      accessory: "hardhat",
    });
  });

  it("leaves a shape and a color this version cannot draw", () => {
    const newer = {
      ...lila,
      look: { shape: "star", color: "#123456" },
    } satisfies BotYunooPicture;
    expect(keepBotLook(newer, changeBotLook(newer, { accessory: "beret" })).look).toEqual({
      ...newer.look,
      accessory: "beret",
    });
  });
});
