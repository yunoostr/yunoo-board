import { type Bot, BotId, IsoDateTime } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { applyBotEvent, yunooCharacterFileName } from "./bots.ts";

const decodeBotId = Schema.decodeSync(BotId);
const decodeIso = Schema.decodeSync(IsoDateTime);

const bot = (id: string, createdAt: string, name = id): Bot => ({
  id: decodeBotId(id),
  name,
  role: "",
  picture: { kind: "yunoo", color: "#5b7cf6", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  createdAt: decodeIso(createdAt),
  updatedAt: decodeIso(createdAt),
});

describe("applyBotEvent", () => {
  const arthur = bot("arthur", "2026-12-10T09:00:00.000Z");
  const thomas = bot("thomas", "2026-12-10T10:00:00.000Z");

  it("keeps bots oldest first through every kind of event", () => {
    const first = applyBotEvent([], {
      type: "snapshot",
      list: { bots: [thomas, arthur], broken: [] },
    });
    expect(first.map((entry) => entry.id)).toEqual(["arthur", "thomas"]);

    const renamed = applyBotEvent(first, {
      type: "upserted",
      bot: bot("arthur", "2026-12-10T09:00:00.000Z", "Art"),
    });
    expect(renamed.map((entry) => entry.name)).toEqual(["Art", "thomas"]);

    const added = applyBotEvent(renamed, {
      type: "upserted",
      bot: bot("camille", "2026-12-10T08:00:00.000Z"),
    });
    expect(added.map((entry) => entry.id)).toEqual(["camille", "arthur", "thomas"]);

    const removed = applyBotEvent(added, { type: "removed", id: arthur.id });
    expect(removed.map((entry) => entry.id)).toEqual(["camille", "thomas"]);
  });
});

describe("yunooCharacterFileName", () => {
  it("names a file of the shared characters folder", () => {
    expect(yunooCharacterFileName({ kind: "yunoo", color: "#e05a9c", accessory: "hardhat" })).toBe(
      "hardhat-e05a9c.svg",
    );
  });
});
