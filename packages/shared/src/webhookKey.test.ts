import { assert, it } from "@effect/vitest";

import { isWebhookKeyTooShort } from "./webhookKey.ts";

it("a signing key counts sixteen characters, its prefix left out", () => {
  const key = "0123456789abcdef";
  for (const long of [key, `whsec_${key}`]) assert.isFalse(isWebhookKeyTooShort(long), long);
  for (const short of ["k", key.slice(1), `whsec_${key.slice(1)}`, `  ${key.slice(1)}  `]) {
    assert.isTrue(isWebhookKeyTooShort(short), short);
  }
});
