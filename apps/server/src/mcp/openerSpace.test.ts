import { assert, it } from "@effect/vitest";
import { BotId, SpaceId } from "@yunoo/contracts";

import { openerSpace } from "./openerSpace.ts";

it("gives a thread's space to what it opens, unless a bot says it", () => {
  const spaceId = SpaceId.make("shop");
  assert.deepStrictEqual(openerSpace({ spaceId }), { spaceId });
  assert.deepStrictEqual(openerSpace({ spaceId, botId: BotId.make("hugo") }), {});
  assert.deepStrictEqual(openerSpace({}), {});
  assert.deepStrictEqual(openerSpace(undefined), {});
});
