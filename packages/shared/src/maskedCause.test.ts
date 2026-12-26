// @effect-diagnostics nodeBuiltinImport:off
import * as NodeVM from "node:vm";

import { assert, it } from "@effect/vitest";
import { WITHHELD } from "@yunoo/contracts";
import * as Cause from "effect/Cause";

import { maskedCause } from "./maskedCause.ts";

const SECRET = "planted-9f27c1d4";
const masked = <Value extends object>(value: Value, mark = "withheld") => {
  const cause = maskedCause((text) => text.replaceAll(SECRET, mark), Cause.fail(value));
  const [reason] = cause.reasons;
  return reason?._tag === "Fail" ? reason.error : undefined;
};

it("an address an error holds is masked, and stays an address", () => {
  const plain = { url: new URL("https://example.com/a?b=c") };
  assert.strictEqual(masked(plain), plain);
  const url = masked({ url: new URL(`https://example.com/a?key=${SECRET}`) })?.url;
  assert.instanceOf(url, URL);
  assert.strictEqual(url?.href, "https://example.com/a?key=withheld");
  const host = masked({ url: new URL(`https://${SECRET}.example.com/`) })?.url;
  assert.strictEqual(String(host), "https://withheld.example.com/");
  // No address can have such a name: it is given as a text.
  const { url: named } = masked({ url: new URL(`https://${SECRET}.example.com/`) }, WITHHELD) ?? {};
  assert.strictEqual(String(named), `https://${WITHHELD}.example.com/`);
});

it("what an error says only once it is sent is masked, and the rest of it is kept", () => {
  // @effect-diagnostics-next-line extendsNativeError:off - mimics an error of a library
  class Refused extends Error {
    readonly #answer: string;
    readonly status = 401;
    constructor(answer: string) {
      super("refused");
      this.#answer = answer;
    }
    toJSON() {
      return { status: this.status, answer: this.#answer };
    }
  }
  const plain = new Refused("a plain answer");
  assert.strictEqual(masked(plain), plain);
  const shown = masked(new Refused(`body ${SECRET}`));
  assert.instanceOf(shown, Refused);
  assert.strictEqual(shown?.message, "refused");
  assert.strictEqual(JSON.stringify(shown), '{"status":401,"answer":"body withheld"}');
});

it("the bytes an error holds are given back as they are, however many", () => {
  const failure = { body: new Uint8Array(1 << 22), said: `body ${SECRET}` };
  // The limit stops the work itself, were each byte looked at.
  NodeVM.runInNewContext("work()", { work: () => masked(failure) }, { timeout: 1_000 });
  const shown = masked(failure);
  assert.strictEqual(shown?.body, failure.body);
  assert.strictEqual(shown?.said, "body withheld");
});
