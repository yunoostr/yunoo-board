import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  Bot,
  BOT_ACCESSORIES,
  BOT_COLORS,
  BOT_LAYOUT_MAX_BOTS,
  BOT_LAYOUT_MAX_GROUPS,
  BotGroupId,
  BotId,
  BotLayout,
  botMailIdFromThreadMessage,
  botMailThreadMessageId,
  BotMessageId,
  BotYunooPicture,
  BotSkillName,
  YUNOO_ACCESSORIES,
  YUNOO_COLORS,
} from "./bots.ts";

const isSkillName = Schema.is(BotSkillName);

it("accepts a slug up to 64 characters and nothing that could leave the skills folder", () => {
  assert.isTrue(isSkillName("code-review"));
  assert.isTrue(isSkillName("a".repeat(64)));
  assert.isFalse(isSkillName("a".repeat(65)));
  for (const refused of ["..", "../etc", "a/b", "a\\b", "Review", "a_b", " a", ""]) {
    assert.isFalse(isSkillName(refused), refused);
  }
});

it("reads a bot message id out of a thread message id, and returns null for one that is not valid", () => {
  const id = BotMessageId.make("message-1");
  assert.equal(botMailIdFromThreadMessage(botMailThreadMessageId(id)), id);
  assert.isNull(botMailIdFromThreadMessage("message-1"));
  assert.isNull(botMailIdFromThreadMessage("bot-mail:"));
  assert.isNull(botMailIdFromThreadMessage(`bot-mail:${"a".repeat(129)}`));
});

it("reads the old blue of a bot picture as sky blue and keeps the other colors", () => {
  const decode = Schema.decodeUnknownSync(BotYunooPicture);
  const picture = { kind: "yunoo", accessory: "glasses" };
  assert.equal(decode({ ...picture, color: "#5b7cf6" }).color, "#38a8f5");
  assert.equal(decode({ ...picture, color: "#38a8f5" }).color, "#38a8f5");
  assert.equal(decode({ ...picture, color: "#3fb8a1" }).color, "#3fb8a1");
});

// What 0.7 can read: another color or accessory, and it lists the bot as broken.
const PictureIn07 = Schema.Struct({
  kind: Schema.Literal("yunoo"),
  color: Schema.Literals([
    "#38a8f5",
    "#3fb8a1",
    "#f08a3c",
    "#e05a9c",
    "#8b5cf6",
    "#6cbf5c",
    "#e5534b",
    "#e9e4da",
    "#5b7cf6",
  ]),
  accessory: Schema.Literals(["glasses", "headphones", "hardhat", "magnifier", "beret"]),
});

it("writes every look so that 0.7 still reads the bot, and reads it back whole", () => {
  const decode = Schema.decodeUnknownSync(BotYunooPicture);
  const encode = Schema.encodeSync(BotYunooPicture);
  const decode07 = Schema.decodeUnknownSync(PictureIn07);
  for (const color of BOT_COLORS) {
    for (const accessory of BOT_ACCESSORIES) {
      const look = { shape: "drop", color, accessory };
      const picture = decode({ kind: "yunoo", color: "#38a8f5", accessory: "glasses", look });
      assert.deepEqual(picture.look, look);
      const written = encode(picture);
      const { kind, color: nearest, accessory: nearestAccessory } = picture;
      assert.deepEqual(decode07(written), {
        kind,
        color: nearest,
        accessory: nearestAccessory,
      });
      if (YUNOO_COLORS.some((known) => known === color)) assert.equal(nearest, color);
      if (YUNOO_ACCESSORIES.some((known) => known === accessory)) {
        assert.equal(nearestAccessory, accessory);
      }
      assert.deepEqual(decode(written), picture);
    }
  }
  const { color, accessory } = decode({ kind: "yunoo", color: "#c9b5f8", accessory: "cap" });
  assert.deepEqual([color, accessory], ["#8b5cf6", "hardhat"]);
});

it("keeps a value it does not know as it was written, and leaves a known picture alone", () => {
  const decode = Schema.decodeUnknownSync(BotYunooPicture);
  const known = { kind: "yunoo", color: "#e05a9c", accessory: "beret" };
  assert.deepEqual<object>(decode(known), known);
  // Written by hand where only known values go.
  assert.deepEqual<object>(decode({ ...known, color: "teal", accessory: null }), {
    kind: "yunoo",
    color: "#38a8f5",
    accessory: "glasses",
    look: { color: "teal", accessory: null },
  });
  // Written by a newer version, with its own nearest values and a part this one never heard of.
  const newer = { ...known, look: { shape: "star", color: "#010203", pattern: ["dots", 3] } };
  assert.deepEqual<object>(decode(newer), newer);
  // A look that is not one says nothing.
  for (const look of ["drop", 3, null, ["drop"]]) {
    assert.deepEqual<object>(decode({ ...known, look }), known);
  }
});

it("bounds the lists of a bot layout", () => {
  const isLayout = Schema.is(BotLayout);
  const bots = (count: number) =>
    Array.from({ length: count }, (_, index) => BotId.make(`bot-${index}`));
  const group = (index: number, botIds = bots(0)) => ({
    id: BotGroupId.make(`group-${index}`),
    name: "Dev",
    botIds,
  });
  assert.isTrue(isLayout({ ungrouped: bots(BOT_LAYOUT_MAX_BOTS), groups: [] }));
  assert.isFalse(isLayout({ ungrouped: bots(BOT_LAYOUT_MAX_BOTS + 1), groups: [] }));
  assert.isFalse(isLayout({ ungrouped: [], groups: [group(0, bots(BOT_LAYOUT_MAX_BOTS + 1))] }));
  const groups = (count: number) => Array.from({ length: count }, (_, index) => group(index));
  assert.isTrue(isLayout({ ungrouped: [], groups: groups(BOT_LAYOUT_MAX_GROUPS) }));
  assert.isFalse(isLayout({ ungrouped: [], groups: groups(BOT_LAYOUT_MAX_GROUPS + 1) }));
});

it("reads a bot.json without mergesAlone as a bot that may not merge alone", () => {
  const decode = Schema.decodeUnknownSync(Bot);
  const file = {
    id: "arthur",
    name: "Arthur",
    role: "",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [],
    model: null,
    effort: null,
    permissions: "full-access",
    skills: [],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  assert.isFalse(decode(file).mergesAlone);
  assert.isTrue(decode({ ...file, mergesAlone: true }).mergesAlone);
});
