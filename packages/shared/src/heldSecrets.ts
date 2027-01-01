import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { secretMask } from "./secretMask.ts";
import { isWebhookKeyTooShort, withoutKeyPrefix } from "./webhookKey.ts";

const CREDENTIAL_NAME =
  /^(authorization|proxy-authorization|cookie|set-cookie)$|token|secret|signature|key|password|auth|credential|hmac|jwt|assertion/i;

export const isCredentialName = (name: string) => CREDENTIAL_NAME.test(name);

/** Shorter, a value is as likely a word of the text as the secret. */
const SHORTEST = 8;
/** A long secret, such as a private key, is looked for by pieces: a part of it is one too. */
const PIECE = 64;

const piecesOf = (secret: string): ReadonlyArray<string> =>
  secret.split(/[\r\n\t]+/).flatMap((line) => {
    const pieces: Array<string> = [];
    for (let at = 0; at < line.length; at += PIECE) pieces.push(line.slice(at, at + PIECE));
    const last = pieces.at(-1);
    if (pieces.length > 1 && last !== undefined && last.length < SHORTEST) {
      pieces.splice(-2, 2, `${pieces.at(-2)}${last}`);
    }
    return pieces.map((piece) => piece.trim()).filter((piece) => piece.length >= SHORTEST);
  });

const textOf = (bytes: Uint8Array) => {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // Random bytes that happen to decode: a signing key, which no text holds as such.
    return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text) ? null : text;
  } catch {
    return null;
  }
};

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/** The last word of the names that say whose a credential is, or where it is used. */
const PUBLIC_WORDS: ReadonlySet<string> = new Set(
  (
    "account at audience client domain email endpoint environment expires host hostname id ids " +
    "issuer kind label login mode name org organization project provider region resource scope " +
    "scopes site subject team tenant type uri url user username version workspace"
  ).split(" "),
);
const isPublicName = (name: string) =>
  PUBLIC_WORDS.has(
    name
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .at(-1) ?? "",
  );

/** Where a credential is exchanged, such as `tokenEndpoint`: shown, unless it holds one itself. */
const isEndpoint = (name: string, value: Schema.Json): value is string =>
  /endpoint$/i.test(name) && typeof value === "string" && /^https?:\/\/[^\s@?#]+$/i.test(value);

/** The parts of an address too long to be words, or that no word is written as. */
const secretSegments = (address: string) =>
  address
    .split("/")
    .slice(3)
    .filter((part) => part.length >= 24 || (part.length >= 12 && /\d/.test(part)));

/** Words, a date, an email or the address of a site: what a text can hold without a secret. */
const ORDINARY = [
  /^(?:\p{Lu}?\p{Ll}{1,20}|\p{Lu}{1,20})(?:[\s_.,:/-]+(?:\p{Lu}?\p{Ll}{1,20}|\p{Lu}{1,20}))*$/u,
  /^\d{4}-\d\d-\d\d(?:T[\d:.]+Z?)?$/,
  /^[^\s@:/]+@[^\s@:/]+$/,
  /^(?:[a-z]+:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?\/?$/,
];

/** `certain`: a name says it is one. `unsure`: no name says what it is. */
type Named = "certain" | "unsure" | "public";

/** The secrets in a stored credential, however deep: not its account or its address. */
const credentialsOf = (value: Schema.Json, named: Named): ReadonlyArray<string> => {
  if (typeof value === "string") {
    if (/^\s*["[{]/.test(value)) {
      const inner = decodeJson(value);
      if (Option.isSome(inner)) return credentialsOf(inner.value, named);
    }
    const secret =
      named === "certain" ||
      (named === "unsure" && !ORDINARY.some((ordinary) => ordinary.test(value)));
    return secret ? [value] : [];
  }
  if (Array.isArray(value)) return value.flatMap((each) => credentialsOf(each, named));
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, each]) => {
    if (isEndpoint(name, each)) {
      const segments = secretSegments(each);
      return segments.length === 0 ? [] : [each, ...segments];
    }
    const own = isCredentialName(name) ? "certain" : isPublicName(name) ? "public" : named;
    return credentialsOf(each, own);
  });
};

/** `Bearer`, `Basic` or `token`, as a header puts it before the secret. */
const SCHEME = /^(?:bearer|basic|token)\s+/i;

/** What a header or a variable holds, without the scheme: a text can hold the rest alone. */
const withoutScheme = (secret: string): ReadonlyArray<string> => {
  const scheme = SCHEME.exec(secret.trim())?.[0];
  if (scheme === undefined) return [secret];
  const rest = secret.trim().slice(scheme.length);
  if (!/^basic/i.test(scheme)) return [rest];
  // The password in it is one by itself too.
  const pair = Result.getOrElse(Base64.decodeString(rest), () => "");
  return [rest, pair.slice(pair.indexOf(":") + 1)];
};

const BOT_SECRET = "bot-secret-";
/** The name a bot's key is stored under. */
export const botSecretFile = (valueId: string) => `${BOT_SECRET}${valueId}`;

/** The secrets in what the server keeps in a file of its secrets folder. */
export const storedSecretsOf = (bytes: Uint8Array, fileName = ""): ReadonlyArray<string> => {
  const text = textOf(bytes);
  if (text === null) return [];
  // A bot's key is one whole, whatever its text looks like.
  if (fileName.startsWith(BOT_SECRET)) return [text, ...withoutScheme(text)];
  const json = decodeJson(text);
  const held = Option.isNone(json)
    ? [text]
    : typeof json.value === "string"
      ? credentialsOf(json.value, "certain")
      : typeof json.value === "object" && json.value !== null
        ? credentialsOf(json.value, "unsure")
        : [text];
  return held.flatMap(withoutScheme);
};

/** The files of the secrets folder that hold one. */
export const isStoredSecret = (fileName: string) => fileName.endsWith(".bin");

/** The columns of the server's database that hold a secret. An older one lacks some of them. */
export const SECRET_COLUMNS = {
  automation_hooks: ["token", "signing_key"],
  workflow_hooks: ["token"],
  automation_tasks: ["webhook_token", "webhook_secret"],
  scheduled_tasks: ["webhook_token", "webhook_secret"],
} as const;

/** What `secrets` are looked for by, in the order a mask takes them. */
export const secretPieces = (secrets: ReadonlyArray<string>): ReadonlyArray<string> =>
  // The longest first, so one that holds another is withheld whole.
  [
    ...new Set(
      secrets
        // The rest of a short one, saved before those were refused, can be a word of the text.
        .flatMap((each) => (isWebhookKeyTooShort(each) ? [each] : [each, withoutKeyPrefix(each)]))
        .flatMap(piecesOf),
    ),
  ].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));

export const maskOfSecrets = (secrets: ReadonlyArray<string>) => secretMask(secretPieces(secrets));
