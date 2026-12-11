import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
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
