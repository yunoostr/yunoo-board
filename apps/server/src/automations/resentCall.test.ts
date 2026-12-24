import { assert, describe, it } from "@effect/vitest";

import { resentParts } from "./resentCall.ts";

const same = (
  first: { readonly query?: string; readonly headers?: Record<string, string> },
  second: typeof first,
  signatureHeader?: string,
) => {
  const parts = ({ query = "", headers = {} }: typeof first) =>
    resentParts({ method: "POST", query, headers }, signatureHeader).join("\n");
  return parts(first) === parts(second);
};

describe("resentParts", () => {
  it("sets aside what a second sending of the same call changes", () => {
    const changed: ReadonlyArray<readonly [string, string, string]> = [
      ["date", "Thu, 24 Dec 2026 09:00:00 GMT", "Thu, 24 Dec 2026 09:00:09 GMT"],
      ["authorization", "Bearer one", "Bearer two"],
      ["x-acme-signature", "one", "two"],
      ["x-forwarded-for", "192.0.2.1", "192.0.2.2"],
      ["cf-ray", "one", "two"],
      ["traceparent", "one", "two"],
      ["x-request-id", "one", "two"],
      ["x-acme-retry-count", "0", "1"],
      ["x-delivery-attempt", "1", "2"],
    ];
    for (const [name, first, second] of changed) {
      assert.isTrue(same({ headers: { [name]: first } }, { headers: { [name]: second } }), name);
    }
    assert.isTrue(same({ headers: { "x-seal": "1" } }, { headers: { "x-seal": "2" } }, "X-Seal"));
    assert.isTrue(same({ query: "a=1&timestamp=1&sign=x" }, { query: "a=1&timestamp=2&sign=y" }));
    // Relays add their headers in the order they please.
    assert.isTrue(same({ headers: { a: "1", b: "2" } }, { headers: { b: "2", a: "1" } }));
  });

  it("keeps all that can tell two calls apart", () => {
    const told: ReadonlyArray<readonly [string, string, string]> = [
      ["x-event-key", "repo:push", "pr:opened"],
      ["x-github-event", "push", "ping"],
      ["x-device-token", "one", "two"],
      ["x-acme-unknown", "one", "two"],
      ["user-agent", "door/1", "door/2"],
      // With no signature beside it, it can be when the event happened.
      ["x-timestamp", "1766566800", "1766566860"],
    ];
    for (const [name, first, second] of told) {
      assert.isFalse(same({ headers: { [name]: first } }, { headers: { [name]: second } }), name);
    }
    for (const [first, second] of [
      ["host=a", "host=b"],
      ["date=2026-12-24", "date=2026-12-25"],
      ["timestamp=1", "timestamp=2"],
      ["token=one", "token=two"],
      ["a=1&b=2", "b=2&a=1"],
    ]) {
      assert.isFalse(same({ query: first ?? "" }, { query: second ?? "" }), first);
    }
    assert.isFalse(same({ query: "a: 1" }, { headers: { a: "1" } }));
  });
});
