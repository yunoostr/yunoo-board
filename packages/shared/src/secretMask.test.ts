// @effect-diagnostics nodeBuiltinImport:off
import * as NodeVM from "node:vm";

import { assert, it } from "@effect/vitest";
import { WITHHELD } from "@yunoo/contracts";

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

it("masking takes a time proportional to the size of the text", () => {
  const mask = secretMask([SECRET, "another-5a63", String.raw`C:\\part\\9f27`]);
  const singles = [...String.raw`\%u250c{+"a `];
  const pairs = singles.flatMap((first) => singles.map((second) => first + second));
  const nearly = Object.values(escaped).map((written) => written.slice(0, -1));
  for (const [size, units] of [
    [1 << 17, [...singles, ...pairs, ...nearly]],
    [1 << 20, [...singles, ...nearly]],
  ] as const) {
    for (const unit of units) {
      const text = `${unit.repeat(Math.ceil(size / unit.length))}%`;
      const work = () => [mask.text(text), mask.cut(text, size / 2)];
      // A limit that stops the work itself, some 50 times what the longest text takes.
      NodeVM.runInNewContext("work()", { work }, { timeout: 4_000 });
    }
  }
});

it("the parts of a text are masked as the whole they make", () => {
  const mask = secretMask([SECRET]);
  for (const written of Object.values(escaped)) {
    for (let at = 1; at < written.length; at++) {
      const parts = [`a ${written.slice(0, at)}`, `${written.slice(at)} b\n`, "c"];
      const shown = mask.parts(parts, false);
      assert.strictEqual(shown.length, parts.length);
      assert.strictEqual(shown.join(""), `a ${WITHHELD} b\nc`, `cut at ${at}`);
    }
  }
  assert.deepStrictEqual(mask.parts(["a", "", "b\n"], false), ["a", "", "b\n"]);
  assert.deepStrictEqual(mask.parts([], true), []);
});

it("the parts of a text that began before them, or stopped short, hold no part of a secret", () => {
  const mask = secretMask([SECRET]);
  assert.strictEqual(mask.parts([SECRET.slice(6), "\nkept"], true).join(""), "\nkept");
  // With no end of line, what is left out has a limit.
  const endless = mask.parts([SECRET.slice(6), "x".repeat(20_000)], true).join("");
  assert.match(endless, /^x{10000,}$/);
  for (const written of Object.values(escaped)) {
    const [shown] = mask.parts([`kept ${written.slice(0, 9)}`], false);
    assert.strictEqual(shown, `kept ${WITHHELD}`);
  }
  assert.deepStrictEqual(mask.parts(["a pla"], false), ["a pla"]);
});
