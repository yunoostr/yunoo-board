// @effect-diagnostics-next-line nodeBuiltinImport:off -- Node's HMAC is an independent oracle for the Effect implementation.
import * as NodeCrypto from "node:crypto";

import * as PlatformNodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { verifyKnownSignature, verifyWebhookSignature } from "./webhookVerification.ts";

const body = new TextEncoder().encode('{"action":"opened"}');
const secret = "shared-secret";
const hmac = () => NodeCrypto.createHmac("sha256", secret).update(body);

describe("verifyWebhookSignature", () => {
  const github = { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=" } as const;

  it.effect("rejects a tampered body, a wrong secret, a missing header and a missing prefix", () =>
    Effect.gen(function* () {
      const valid = `sha256=${hmac().digest("hex")}`;
      const tampered = new TextEncoder().encode('{"action":"closed"}');
      assert.isFalse(
        yield* verifyWebhookSignature({
          signature: github,
          secret,
          headers: { "x-hub-signature-256": valid },
          body: tampered,
        }),
      );
      assert.isFalse(
        yield* verifyWebhookSignature({
          signature: github,
          secret: "other",
          headers: { "x-hub-signature-256": valid },
          body,
        }),
      );
      assert.isFalse(
        yield* verifyWebhookSignature({ signature: github, secret, headers: {}, body }),
      );
      assert.isFalse(
        yield* verifyWebhookSignature({
          signature: github,
          secret,
          headers: { "x-hub-signature-256": hmac().digest("hex") },
          body,
        }),
      );
    }).pipe(Effect.provide(PlatformNodeCrypto.layerMac)),
  );

  it.effect("accepts a hex signature with its prefix and a base64 signature without one", () =>
    Effect.gen(function* () {
      assert.isTrue(
        yield* verifyWebhookSignature({
          signature: github,
          secret,
          headers: { "x-hub-signature-256": `sha256=${hmac().digest("hex").toUpperCase()}` },
          body,
        }),
      );
      assert.isTrue(
        yield* verifyWebhookSignature({
          signature: { header: "X-Signature", encoding: "base64", prefix: "" },
          secret,
          headers: { "x-signature": hmac().digest("base64") },
          body,
        }),
      );
    }).pipe(Effect.provide(PlatformNodeCrypto.layerMac)),
  );
});

describe("verifyKnownSignature", () => {
  const nowMs = Date.UTC(2026, 11, 24, 9);
  const now = nowMs / 1000;
  const text = new TextDecoder().decode(body);
  const tagOf = (key: string | Buffer, signed: string) =>
    NodeCrypto.createHmac("sha256", key).update(signed);
  const stripe = (time: number, key = secret) => ({
    "stripe-signature": `t=${time},v1=${"0".repeat(64)},v1=${tagOf(key, `${time}.${text}`).digest("hex")},v0=00`,
  });
  const key = Buffer.from("a key of standard webhooks");
  const standard = (time: number, id = "msg_1", by = key) => ({
    "webhook-id": "msg_1",
    "webhook-timestamp": String(time),
    "webhook-signature": `v1a,AAAA v1,${tagOf(by, `${id}.${time}.${text}`).digest("base64")}`,
  });
  const whsec = `whsec_${key.toString("base64")}`;

  it.effect.each<[string, string, Record<string, string>, boolean]>([
    ["GitHub", secret, { "x-hub-signature-256": `sha256=${hmac().digest("hex")}` }, true],
    [
      "GitHub, another key",
      "x",
      { "x-hub-signature-256": `sha256=${hmac().digest("hex")}` },
      false,
    ],
    ["no signature", secret, {}, false],
    ["Stripe", secret, stripe(now - 299), true],
    ["Stripe, another key", secret, stripe(now, "x"), false],
    ["Stripe, too old", secret, stripe(now - 301), false],
    ["Stripe, in the future", secret, stripe(now + 301), false],
    [
      "Stripe, no time",
      secret,
      { "stripe-signature": stripe(now)["stripe-signature"].slice(13) },
      false,
    ],
    ["Standard Webhooks", whsec, standard(now + 299), true],
    ["Standard Webhooks, another id", whsec, standard(now, "msg_2"), false],
    ["Standard Webhooks, too old", whsec, standard(now - 301), false],
    ["Standard Webhooks, in the future", whsec, standard(now + 301), false],
    ["Standard Webhooks, an empty key", "whsec_", standard(now, "msg_1", Buffer.alloc(0)), false],
  ])("%s", ([, given, headers, valid]) =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* verifyKnownSignature({ secret: given, headers, body, nowMs }),
        valid,
      );
    }).pipe(Effect.provide(PlatformNodeCrypto.layerMac)),
  );
});
