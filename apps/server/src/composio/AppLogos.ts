import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerConfig from "../config.ts";
import { readCapped } from "../mcp/McpServerIcons.ts";
import * as ComposioClient from "./ComposioClient.ts";

const MAX_LOGO_BYTES = 200 * 1024;
const MAX_REDIRECTS = 2;
const FETCH_TIMEOUT = Duration.seconds(10);
// A page of the catalog asks for dozens of logos at once.
const MAX_FETCHES = 8;
const KEPT_FOR = Duration.days(30);
const RETRY_AFTER = Duration.minutes(10);
// One reading of the catalog serves every logo of a page, whether it came or not.
const CATALOG_KEPT_FOR = Duration.minutes(1);
// The catalog comes from outside, and the slug names a file here.
const SAFE_SLUG = /^[a-z0-9_-]{1,100}$/;

export interface AppLogo {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
}

/**
 * The logos of Composio's apps, fetched by the server and kept on disk: the browser never contacts
 * Composio, and a logo seen once shows without network.
 */
export class AppLogos extends Context.Service<
  AppLogos,
  {
    /** Null for an app outside the catalog, or whose logo cannot be had now. */
    readonly read: (slug: string) => Effect.Effect<AppLogo | null>;
  }
>()("yunoo/composio/AppLogos") {}

const startsWith = (bytes: Uint8Array, text: string, at = 0) =>
  [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

/** The type its first bytes give away; the host's own word for it is not trusted. */
export const logoMimeType = (bytes: Uint8Array): string | null => {
  if (startsWith(bytes, "\u0089PNG")) return "image/png";
  if (startsWith(bytes, "\u00ff\u00d8\u00ff")) return "image/jpeg";
  if (startsWith(bytes, "GIF8")) return "image/gif";
  if (startsWith(bytes, "RIFF") && startsWith(bytes, "WEBP", 8)) return "image/webp";
  const head = new TextDecoder().decode(bytes.subarray(0, 2048)).trimStart();
  return head.startsWith("<") && /<svg[\s>]/i.test(head) && !/<html[\s>]/i.test(head)
    ? "image/svg+xml"
    : null;
};

/** Composio's own hosts only: another could name an address of the private network. */
const allowed = (url: URL) =>
  url.protocol === "https:" && url.port === "" && url.hostname.endsWith(".composio.dev");

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const composio = yield* ComposioClient.ComposioClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const directory = path.join(stateDir, "app-logos");
  const fetching = yield* Semaphore.make(MAX_FETCHES);
  /** When a logo that could not be had may be asked for again. */
  const missing = new Map<string, number>();
  const listing = yield* Semaphore.make(1);
  let catalog: {
    readonly until: number;
    readonly apps: ReadonlyArray<ComposioClient.ComposioApp>;
  } = { until: 0, apps: [] };
  /** The catalog, asked for by one logo at a time: an outage is not asked again for each of them. */
  const apps = listing.withPermits(1)(
    Effect.gen(function* () {
      if ((yield* Clock.currentTimeMillis) < catalog.until) return catalog.apps;
      const read = yield* composio.apps.pipe(
        // Without a key that works nothing was waited for, and one may be saved any moment.
        Effect.catchIf(
          (error) => error.reason === "no-key" || error.reason === "rejected-key",
          () => Effect.succeed(null),
        ),
        Effect.orElseSucceed((): ReadonlyArray<ComposioClient.ComposioApp> => []),
      );
      if (read === null) return [];
      const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(CATALOG_KEPT_FOR);
      catalog = { until, apps: read };
      return read;
    }),
  );

  const download = Effect.fn("AppLogos.download")(
    function* (address: string) {
      let url = new URL(address);
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        if (!allowed(url)) return null;
        // No key: logos are public, and this host is not the one it belongs to.
        const response = yield* http
          .execute(HttpClientRequest.get(url.toString()))
          .pipe(
            Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
            Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          );
        const { location } = response.headers;
        if (response.status >= 300 && response.status < 400 && location !== undefined) {
          yield* readCapped(response.stream, 0).pipe(Effect.ignore);
          if (!URL.canParse(location, url.href)) return null;
          url = new URL(location, url.href);
          continue;
        }
        if (response.status !== 200) {
          yield* readCapped(response.stream, 0).pipe(Effect.ignore);
          return null;
        }
        const bytes = yield* readCapped(response.stream, MAX_LOGO_BYTES);
        return bytes !== undefined && logoMimeType(bytes) !== null ? bytes : null;
      }
      return null;
    },
    Effect.timeout(FETCH_TIMEOUT),
    Effect.orElseSucceed(() => null),
  );

  const save = (file: string, bytes: Uint8Array) =>
    fileSystem.makeDirectory(directory, { recursive: true }).pipe(
      // Under another name first, so a stop never leaves half a logo.
      Effect.andThen(fileSystem.makeTempFile({ directory, prefix: "download-" })),
      Effect.flatMap((temporary) =>
        fileSystem.writeFile(temporary, bytes).pipe(
          Effect.andThen(fileSystem.rename(temporary, file)),
          Effect.onError(() => fileSystem.remove(temporary, { force: true }).pipe(Effect.ignore)),
        ),
      ),
      Effect.ignore,
    );

  const read = Effect.fn("AppLogos.read")(function* (slug: string) {
    if (!SAFE_SLUG.test(slug)) return null;
    const file = path.join(directory, slug);
    const now = yield* Clock.currentTimeMillis;
    const kept = yield* Effect.all({
      bytes: fileSystem.readFile(file),
      info: fileSystem.stat(file),
    }).pipe(Effect.option);
    const known = Option.map(kept, ({ bytes, info }) => ({
      bytes,
      readAt: Option.match(info.mtime, { onNone: () => 0, onSome: (time) => time.getTime() }),
    }));
    const answer = (bytes: Uint8Array | null): AppLogo | null => {
      const mimeType = bytes === null ? null : logoMimeType(bytes);
      return bytes === null || mimeType === null ? null : { bytes, mimeType };
    };
    const old = Option.getOrNull(known);
    if (old !== null && now - old.readAt < Duration.toMillis(KEPT_FOR)) return answer(old.bytes);
    if (now < (missing.get(slug) ?? 0)) return answer(old?.bytes ?? null);

    const app = (yield* apps).find((candidate) => candidate.slug === slug);
    // Not remembered: any name can be asked for.
    if (app === undefined) return answer(old?.bytes ?? null);
    const fresh = app.logo === null ? null : yield* fetching.withPermits(1)(download(app.logo));
    if (fresh === null) {
      missing.set(slug, now + Duration.toMillis(RETRY_AFTER));
      return answer(old?.bytes ?? null);
    }
    missing.delete(slug);
    yield* save(file, fresh);
    return answer(fresh);
  });

  return AppLogos.of({ read });
});

export const layer = Layer.effect(AppLogos, make);
