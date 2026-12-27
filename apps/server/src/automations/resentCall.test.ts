import { assert, describe, it } from "@effect/vitest";

import { resentParts } from "./resentCall.ts";

interface Said {
  readonly query?: string;
  readonly headers?: Record<string, string>;
}

const same = (first: Said, second: Said, signatureHeader?: string) => {
  const parts = ({ query = "", headers = {} }: Said) =>
    resentParts({ method: "POST", query, headers }, signatureHeader).join("\n");
  return parts(first) === parts(second);
};

describe("resentParts", () => {
  it("sets aside what a second sending of the same call changes", () => {
    const resent: ReadonlyArray<readonly [Said, Said]> = [
      [
        { headers: { "x-slack-signature": "v0=a", "x-slack-request-timestamp": "1" } },
        {
          headers: {
            "x-slack-signature": "v0=b",
            "x-slack-request-timestamp": "2",
            "x-slack-retry-num": "1",
            "x-slack-retry-reason": "http_timeout",
          },
        },
      ],
      [
        { headers: { "webhook-id": "m", "webhook-signature": "v1,a", "webhook-timestamp": "1" } },
        { headers: { "webhook-id": "m", "webhook-signature": "v1,b", "webhook-timestamp": "2" } },
      ],
      [
        { headers: { "stripe-signature": "t=1,v1=a" } },
        { headers: { "stripe-signature": "t=2,v1=b" } },
      ],
      [{ query: "a=1&timestamp=1&sign=x" }, { query: "a=1&timestamp=2&sign=y" }],
      [
        { headers: { date: "Thu, 24 Dec 2026 09:00:00 GMT" } },
        { headers: { date: "Thu, 24 Dec 2026 09:00:09 GMT" } },
      ],
      [
        { headers: { "cf-ray": "1", "x-forwarded-for": "192.0.2.1", traceparent: "1" } },
        { headers: { "cf-ray": "2", "x-forwarded-for": "192.0.2.2", traceparent: "2" } },
      ],
      // Relays add their headers in the order they please.
      [{ headers: { a: "1", b: "2" } }, { headers: { b: "2", a: "1" } }],
    ];
    for (const [first, second] of resent) {
      assert.isTrue(same(first, second), JSON.stringify(first));
    }
    assert.isTrue(same({ headers: { "x-seal": "1" } }, { headers: { "x-seal": "2" } }, "X-Seal"));
  });

  it("keeps all that can tell two calls apart", () => {
    const slack = { "x-slack-signature": "v0=a", "x-slack-request-timestamp": "1" };
    for (const name of [
      "x-event-key",
      "x-device-token",
      "x-acme-unknown",
      "user-agent",
      "authorization",
      "x-payment-attempt",
      "x-failed-login-attempts",
      "x-forwarded-email",
      "x-signature-request-id",
      "cf-event",
      "cf-webhook-auth",
      // With no signature beside it, it can be when the event happened.
      "x-timestamp",
      "x-slack-request-timestamp",
    ]) {
      assert.isFalse(same({ headers: { [name]: "1" } }, { headers: { [name]: "2" } }), name);
    }
    // Two names too common to say what one of them signs.
    assert.isFalse(
      same(
        { headers: { "x-signature": "a", "x-timestamp": "1" } },
        { headers: { "x-signature": "b", "x-timestamp": "2" } },
      ),
    );
    for (const name of ["nonce", "signature_request_id", "event_time", "start_time", "timestamp"]) {
      const [first, second] = [{ query: `${name}=1` }, { query: `${name}=2` }];
      assert.isFalse(same(first, second), name);
      assert.isFalse(same({ ...first, headers: slack }, { ...second, headers: slack }), name);
    }
    assert.isFalse(same({ query: "sig=a&event_time=1" }, { query: "sig=b&event_time=2" }));
    assert.isFalse(same({ query: "a=1&b=2" }, { query: "b=2&a=1" }));
    assert.isFalse(same({ query: "a: 1" }, { headers: { a: "1" } }));
  });
});
