import type { ScheduledTaskWebhookSignature } from "@yunoo/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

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

/** How far the clock of a service may be from this server's. */
const CLOCK_TOLERANCE_MS = 60_000;

/**
 * Linear dates a call in its body, in milliseconds: https://linear.app/developers/webhooks
 * Another service may use the same name for seconds.
 */
const decodeDatedBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ webhookTimestamp: Schema.Finite })),
);

/** In milliseconds this is 1973, so a smaller time of a call is in seconds. */
const SMALLEST_MILLISECONDS = 100_000_000_000;

/** Headers that give, in seconds, when a service sent a call. */
const SENT_AT_HEADERS = ["webhook-timestamp", "svix-timestamp", "x-slack-request-timestamp"];

/**
 * When a service says it sent a call, or null when it does not say. The body comes first: a
 * signature over the body alone covers that time, and not one in a header.
 */
const sentAtMs = (headers: Readonly<Record<string, string>>, bodyText: string): number | null => {
  const dated = decodeDatedBody(bodyText);
  if (Option.isSome(dated)) {
    const { webhookTimestamp } = dated.value;
    return webhookTimestamp < SMALLEST_MILLISECONDS ? webhookTimestamp * 1000 : webhookTimestamp;
  }
  const stripe = /(?:^|,)\s*t=(\d+)/.exec(headers["stripe-signature"] ?? "")?.[1];
  const seconds = [stripe, ...SENT_AT_HEADERS.map((name) => headers[name]?.trim())].find(
    (value) => value !== undefined && /^\d{1,12}$/.test(value),
  );
  return seconds === undefined ? null : Number(seconds) * 1000;
};

/** Whether a call was sent over `maxAgeMinutes` ago. One that says no time is never too old. */
export const isOlderThan = (
  request: { readonly headers: Readonly<Record<string, string>>; readonly bodyText: string },
  maxAgeMinutes: number,
  nowMs: number,
): boolean => {
  const sentAt = sentAtMs(request.headers, request.bodyText);
  return sentAt !== null && nowMs - sentAt > maxAgeMinutes * 60_000 + CLOCK_TOLERANCE_MS;
};

const signedBody = (prefix: string, body: Uint8Array) => {
  const head = utf8(prefix);
  const signed = new Uint8Array(head.length + body.length);
  signed.set(head);
  signed.set(body, head.length);
  return signed;
};

/** Many more than the two or three a service sends while its key changes. */
const SIGNATURES_AT_MOST = 20;

/**
 * Whether one of `tags` signs `body` with `key`: a service sends several while its key changes.
 * The body is signed once, whatever their number.
 */
const anySigns = Effect.fnUntraced(function* (
  key: Uint8Array,
  tags: ReadonlyArray<Result.Result<Uint8Array, Error>>,
  body: Uint8Array,
) {
  const mac = yield* Mac.Mac;
  return yield* Mac.key(Mac.hmacSha256, key).pipe(
    Effect.flatMap((made) => mac.sign(made, body)),
    Effect.map((signature) =>
      tags
        .slice(0, SIGNATURES_AT_MOST)
        .some((tag) => Result.isSuccess(tag) && Mac.timingSafeEqual(signature, tag.success)),
    ),
    Effect.orElseSucceed(() => false),
  );
});

/**
 * Whether a call is signed with `secret` the way its service signs: Stripe, Standard Webhooks
 * and Svix sign a time with the body, and one too far from now is refused; GitHub the body alone.
 * https://docs.stripe.com/webhooks#verify-manually https://www.standardwebhooks.com https://docs.svix.com/receiving/verifying-payloads/how-manual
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
    const names = headers["webhook-signature"] === undefined ? "svix" : "webhook";
    const standard = headers[`${names}-signature`];
    if (standard !== undefined) {
      const id = headers[`${names}-id`] ?? "";
      const time = headers[`${names}-timestamp`] ?? "";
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
