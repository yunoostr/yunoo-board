import * as Mime from "effect/http/Mime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { type HttpClientResponse, HttpServerResponse } from "effect/http";

import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as BuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import { MEDIA_HEAD_BYTES, opensAsBinaryMedia, opensAsSvg } from "./mediaSignature.ts";

const FORWARDED_REQUEST_HEADERS = [
  "range",
  "if-range",
  "if-none-match",
  "if-modified-since",
] as const;
const FORWARDED_304_RESPONSE_HEADERS = ["etag", "last-modified"] as const;
const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
] as const;
const MEDIA_CONTENT_TYPE_PATTERN = /^(?:image|video|audio)\/[\w!#$&^.+-]+$/i;
const SVG_CONTENT_TYPE = "image/svg+xml";
// An SVG is a document: same policy the asset route gives a workspace SVG, so one embedded in a
// body cannot run script against this origin.
const SVG_CONTENT_SECURITY_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

const NO_STORE = "private, no-store";

/**
 * How long the upstream still lets its bytes be reused. Bytes that can never change may be kept
 * for the signed URL's whole life unless the upstream forbids storing them; anything else is kept
 * no longer than the upstream's `max-age` less the age the bytes already had when they arrived,
 * and not at all when it says nothing.
 */
function upstreamFreshSeconds(
  responseHeaders: Readonly<Record<string, string | undefined>>,
  immutable: boolean,
  elapsedSeconds: number,
): number {
  const directives = (responseHeaders["cache-control"] ?? "")
    .toLowerCase()
    .split(",")
    .map((part) => part.trim());
  if (directives.some((part) => part === "no-store" || part === "no-cache")) return 0;
  if (immutable) return Number.POSITIVE_INFINITY;
  const maxAge = directives
    .map((part) => /^max-age=(\d+)$/u.exec(part)?.[1])
    .find((value) => value !== undefined);
  if (maxAge === undefined) return 0;
  const age = Number(responseHeaders.age ?? 0);
  // An unreadable Age means the age is unknown, so nothing is fresh.
  return Number.isFinite(age) && age >= 0 ? Number(maxAge) - age - elapsedSeconds : 0;
}

/** The first bytes of a response, and its whole stream with them put back. */
const peekHead = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
  const pull = yield* Stream.toPull(response.stream);
  const rest = Stream.fromPull(Effect.succeed(pull));
  const chunks: Array<Uint8Array> = [];
  let length = 0;
  yield* rest.pipe(
    Stream.takeUntil((chunk) => {
      chunks.push(chunk);
      length += chunk.length;
      return length >= MEDIA_HEAD_BYTES;
    }),
    Stream.runDrain,
  );
  const head = new Uint8Array(Math.min(length, MEDIA_HEAD_BYTES));
  let at = 0;
  for (const chunk of chunks) {
    if (at >= head.length) break;
    head.set(chunk.subarray(0, head.length - at), at);
    at += chunk.length;
  }
  return { head, stream: Stream.concat(Stream.fromIterable(chunks), rest) };
});

/** Whether a response starts where its file does; a player that seeks asks for a later part. */
const startsAtFirstByte = (response: HttpClientResponse.HttpClientResponse) =>
  response.status !== 206 || /^bytes 0-/u.test(response.headers["content-range"] ?? "");

export const sourceControlMediaResponse = Effect.fn(
  "SourceControlMediaResponse.sourceControlMediaResponse",
)(function* (
  asset: {
    readonly url: string;
    readonly cwd: string;
    readonly repository?: string;
    readonly anonymous?: boolean;
    readonly expiresAt: number;
  },
  requestHeaders: Record<string, string | undefined>,
) {
  const requestedAt = yield* Clock.currentTimeMillis;
  const headers: Record<string, string> = {
    "cache-control": NO_STORE,
    "x-content-type-options": "nosniff",
  };
  const media = sourceControlDefinitions.mediaUrl(asset.url);
  if (media === null) return HttpServerResponse.empty({ status: 404, headers });
  const drivers = yield* BuiltInDrivers.SourceControlDrivers;
  const fetchMedia = (yield* drivers.get(media.definition.kind))?.fetchMedia;
  if (fetchMedia === undefined) {
    return HttpServerResponse.empty({ status: 404, headers });
  }
  const forwarded: Record<string, string> = {};
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = requestHeaders[name];
    if (value !== undefined) forwarded[name] = value;
  }
  // Clients that predate `repository` fall back to the repository checked out at `cwd`.
  let repository = asset.repository;
  if (repository === undefined && asset.anonymous !== true) {
    const identities = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
    const identity = yield* identities.resolve(asset.cwd);
    if (identity?.provider === media.definition.kind && identity.owner && identity.name) {
      repository = `${identity.owner}/${identity.name}`;
    }
  }
  const source = {
    url: asset.url,
    ...(repository === undefined ? {} : { repository }),
    ...(asset.anonymous === true ? { anonymous: true } : {}),
  };
  const response = yield* fetchMedia({ ...source, headers: forwarded });
  if (response === null) return HttpServerResponse.empty({ status: 502, headers });
  // It carries none of the upstream entity headers: a `content-length` with no body behind it
  // holds the connection open until the browser gives up on it.
  if (response.status >= 400) {
    return HttpServerResponse.empty({
      status: response.status >= 500 ? 502 : response.status,
      headers,
    });
  }
  const cacheControlFor = (receivedAt: number) => {
    const maxAge = Math.floor(
      Math.min(
        (asset.expiresAt - receivedAt) / 1000,
        upstreamFreshSeconds(
          response.headers,
          media.immutable === true,
          Math.ceil((receivedAt - requestedAt) / 1000),
        ),
      ),
    );
    return maxAge > 0 ? `private, max-age=${maxAge}` : NO_STORE;
  };
  if (response.status === 304) {
    for (const name of FORWARDED_304_RESPONSE_HEADERS) {
      const value = response.headers[name];
      if (value !== undefined) headers[name] = value;
    }
    headers["cache-control"] = cacheControlFor(yield* Clock.currentTimeMillis);
    return HttpServerResponse.empty({ status: 304, headers });
  }
  const upstreamType =
    response.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const contentType = MEDIA_CONTENT_TYPE_PATTERN.test(upstreamType)
    ? upstreamType
    : Option.getOrElse(Mime.getType(media.fileName), () => "").toLowerCase();
  if (!MEDIA_CONTENT_TYPE_PATTERN.test(contentType)) {
    return HttpServerResponse.empty({ status: 415, headers });
  }
  // A name or a type is only a claim: `.ts` is a video's and a TypeScript file's. The bytes tell.
  const isMedia = (head: Uint8Array) =>
    opensAsBinaryMedia(head) || (contentType === SVG_CONTENT_TYPE && opensAsSvg(head));
  const { head, stream } = yield* peekHead(response);
  if (!startsAtFirstByte(response) || !isMedia(head)) {
    // A part of a file, even its first two bytes, does not tell: its opening does.
    const opening =
      response.status === 206
        ? yield* fetchMedia({
            ...source,
            headers: { range: `bytes=0-${MEDIA_HEAD_BYTES - 1}` },
          })
        : null;
    // The host failed to answer, which says nothing of the file.
    if (
      response.status === 206 &&
      (opening === null || opening.status === 429 || opening.status >= 500)
    ) {
      return HttpServerResponse.empty({ status: 502, headers });
    }
    if (
      opening === null ||
      (opening.status !== 200 && opening.status !== 206) ||
      !startsAtFirstByte(opening) ||
      !isMedia((yield* peekHead(opening)).head)
    ) {
      return HttpServerResponse.empty({ status: 415, headers });
    }
  }
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = response.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  headers["content-type"] = contentType;
  // Measured after the upstream answered: a slow upstream uses up both lifetimes.
  headers["cache-control"] = cacheControlFor(yield* Clock.currentTimeMillis);
  if (contentType === SVG_CONTENT_TYPE) {
    headers["content-security-policy"] = SVG_CONTENT_SECURITY_POLICY;
  }
  return HttpServerResponse.stream(stream, {
    status: response.status,
    headers,
    contentType,
  });
});
