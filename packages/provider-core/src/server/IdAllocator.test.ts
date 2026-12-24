import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@yunoo/contracts";

import { derive, isBotsProviderSession } from "./IdAllocator.ts";

it("names the bots' account in a shared session's id, so it never matches the owner's", () => {
  const providerInstanceId = ProviderInstanceId.make("codex");
  const owner = derive.providerSession({ providerInstanceId, asBots: false });
  const bots = derive.providerSession({ providerInstanceId, asBots: true });
  assert.notStrictEqual(owner, bots);
  assert.isFalse(isBotsProviderSession(owner));
  assert.isTrue(isBotsProviderSession(bots));
});
