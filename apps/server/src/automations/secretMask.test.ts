import { assert, it } from "@effect/vitest";

import { WITHHELD } from "../scheduledTasks/webhookUrlToken.ts";
import { secretMask } from "./secretMask.ts";

const SECRET = 'planted "9f27/c1d4+e8b0';
const escaped = {
  plain: SECRET,
  json: JSON.stringify(SECRET).slice(1, -1),
  address: encodeURIComponent(SECRET),
};

it("a text is cut through no secret, however it is written there, and near where it was asked", () => {
  const mask = secretMask([SECRET, "another-5a63"]);
  for (const [name, written] of Object.entries(escaped)) {
    const text = `${"-".repeat(100)}${written}${"-".repeat(100)}`;
    for (let at = 0; at <= text.length + 1; at++) {
      const place = mask.cut(text, at);
      const inside = at > 100 && at < 100 + written.length;
      assert.strictEqual(place, inside ? 100 : Math.min(at, text.length), `${name} at ${at}`);
    }
  }
});

it("two secrets that overlap are both left out of a cut", () => {
  const mask = secretMask(["abcdef-123456", "123456-ghijkl"]);
  assert.strictEqual(mask.cut("-- abcdef-123456-ghijkl --", 18), 3);
});

it("a text with escapes that hold no secret stays as it is", () => {
  const mask = secretMask([SECRET, "u0041bcdef12", "100%-sure-1", "clé-secrète-9"]);
  const plain = String.raw`50% of \u00e9 and C:\users\abc%20def + 1`;
  assert.strictEqual(mask.text(plain), plain);
  for (const secret of ["u0041bcdef12", "100%-sure-1", "clé-secrète-9"]) {
    for (const written of [
      secret,
      encodeURIComponent(secret),
      JSON.stringify(secret).slice(1, -1),
      secret.replace(/[^\x20-\x7e]/g, (each) => `\\u00${each.charCodeAt(0).toString(16)}`),
    ]) {
      assert.strictEqual(mask.text(`% ${written}!`), `% ${WITHHELD}!`);
    }
  }
});
