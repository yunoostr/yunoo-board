import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { BotSkillName } from "./bots.ts";

const isSkillName = Schema.is(BotSkillName);

it("accepts a slug up to 64 characters and nothing that could leave the skills folder", () => {
  assert.isTrue(isSkillName("code-review"));
  assert.isTrue(isSkillName("a".repeat(64)));
  assert.isFalse(isSkillName("a".repeat(65)));
  for (const refused of ["..", "../etc", "a/b", "a\\b", "Review", "a_b", " a", ""]) {
    assert.isFalse(isSkillName(refused), refused);
  }
});
