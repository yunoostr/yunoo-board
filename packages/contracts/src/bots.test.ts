import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  Bot,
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
  assert.throws(() => decode({ ...picture, color: "#000000" }));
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
