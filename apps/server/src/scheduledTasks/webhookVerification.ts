import type { ScheduledTaskWebhookSignature } from "@yunoo/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Result from "effect/Result";

const utf8 = (value: string) => new TextEncoder().encode(value);

/** Compares hashes so the comparison does not leak either string's length. */
export const constantTimeEquals = Effect.fn("webhookVerification.constantTimeEquals")(function* (
  a: string,
  b: string,
) {
  const digest = yield* Digest.Digest;
  const [left, right] = yield* Effect.all([
    digest.digest(Digest.sha256, utf8(a)),
    digest.digest(Digest.sha256, utf8(b)),
  ]);
  return Mac.timingSafeEqual(left, right);
});

export const verifyWebhookSignature = Effect.fn("webhookVerification.verifyWebhookSignature")(
  function* (input: {
    readonly signature: ScheduledTaskWebhookSignature;
    readonly secret: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: Uint8Array;
  }) {
    const received = input.headers[input.signature.header.toLowerCase()];
    if (received === undefined) return false;
    const value = received.trim();
    const prefix = input.signature.prefix;
    if (prefix !== "" && !value.toLowerCase().startsWith(prefix.toLowerCase())) return false;
    const candidate = value.slice(prefix.length);
    const tag =
      input.signature.encoding === "hex"
        ? Hex.decode(candidate.toLowerCase())
        : Base64.decode(candidate);
    if (Result.isFailure(tag)) return false;
    const mac = yield* Mac.Mac;
    return yield* Mac.key(Mac.hmacSha256, utf8(input.secret)).pipe(
      Effect.flatMap((key) => mac.verify(key, tag.success, input.body)),
      Effect.orElseSucceed(() => false),
    );
  },
);

/** How far a signed time may be from now, as Stripe and Standard Webhooks both advise. */
const SIGNED_TIME_TOLERANCE_MS = 5 * 60_000;

const isRecent = (seconds: string, nowMs: number) =>
  /^\d{1,12}$/.test(seconds) &&
  Math.abs(nowMs - Number(seconds) * 1000) <= SIGNED_TIME_TOLERANCE_MS;

const signedBody = (prefix: string, body: Uint8Array) => {
  const head = utf8(prefix);
  const signed = new Uint8Array(head.length + body.length);
  signed.set(head);
  signed.set(body, head.length);
  return signed;
};

/** Whether one of `tags` signs `body` with `key`: a service sends two while its key changes. */
const anySigns = Effect.fnUntraced(function* (
  key: Uint8Array,
  tags: ReadonlyArray<Result.Result<Uint8Array, Error>>,
  body: Uint8Array,
) {
  const mac = yield* Mac.Mac;
  return yield* Mac.key(Mac.hmacSha256, key).pipe(
    Effect.flatMap((made) =>
      Effect.forEach(tags, (tag) =>
        Result.isFailure(tag) ? Effect.succeed(false) : mac.verify(made, tag.success, body),
      ),
    ),
    Effect.map((signed) => signed.includes(true)),
    Effect.orElseSucceed(() => false),
  );
});

/**
 * Whether a call is signed with `secret` the way its service signs: Stripe
 * (https://docs.stripe.com/webhooks#verify-manually) and Standard Webhooks
 * (https://www.standardwebhooks.com) sign a time with the body, and a time too far from now is
 * refused; GitHub signs the body alone.
 */
export const verifyKnownSignature = Effect.fn("webhookVerification.verifyKnownSignature")(
  function* (input: {
    readonly secret: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: Uint8Array;
    readonly nowMs: number;
  }) {
    const { headers, body, nowMs, secret } = input;
    const stripe = headers["stripe-signature"];
    if (stripe !== undefined) {
      const parts = stripe.split(",").map((part) => part.trim());
      const valuesOf = (name: string) =>
        parts.flatMap((part) => (part.startsWith(`${name}=`) ? [part.slice(name.length + 1)] : []));
      const time = valuesOf("t")[0] ?? "";
      if (!isRecent(time, nowMs)) return false;
      return yield* anySigns(
        utf8(secret),
        valuesOf("v1").map((value) => Hex.decode(value.toLowerCase())),
        signedBody(`${time}.`, body),
      );
    }
    const standard = headers["webhook-signature"];
    if (standard !== undefined) {
      const id = headers["webhook-id"] ?? "";
      const time = headers["webhook-timestamp"] ?? "";
      if (id === "" || !isRecent(time, nowMs)) return false;
      const key = Base64.decode(secret.replace(/^whsec_/, ""));
      if (Result.isFailure(key)) return false;
      return yield* anySigns(
        key.success,
        standard
          .split(" ")
          .flatMap((part) => (part.startsWith("v1,") ? [Base64.decode(part.slice(3))] : [])),
        signedBody(`${id}.${time}.`, body),
      );
    }
    return yield* verifyWebhookSignature({
      signature: { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=" },
      secret,
      headers,
      body,
    });
  },
);
