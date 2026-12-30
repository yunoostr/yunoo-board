import { BotId, EnvironmentId, SpaceImage } from "@yunoo/contracts";
import { mediaMimeType } from "@yunoo/shared/mediaPreview";
import {
  getProjectFaviconCacheKey,
  getProjectFaviconResourceKey,
  isProjectFaviconFallbackUrl,
} from "@yunoo/shared/projectFavicon";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isEnvironmentAccessEnded } from "./connection/endedAccess.ts";

export const PROJECT_FAVICON_THUMBNAIL_SIZE = 96;
/** How small a kept image is made: `size` pixels on its long side, or on its short one. */
export interface ThumbnailFit {
  readonly size: number;
  readonly side: "long" | "short";
}
const PROJECT_FAVICON_FIT: ThumbnailFit = { size: PROJECT_FAVICON_THUMBNAIL_SIZE, side: "long" };
/**
 * Sharp on a double-density screen up to 96 px, the largest the picture of a bot or of a space is
 * drawn. Its frame is filled by the short side.
 */
export const BOT_PHOTO_FIT: ThumbnailFit = { size: 192, side: "short" };
/** An icon is tried at two sizes. A photo gets smaller until it fits. */
export function* thumbnailSizes(fit: ThumbnailFit, side: number) {
  if (fit.side === "long") {
    yield fit.size;
    yield fit.size / 2;
    return;
  }
  for (let size = Math.min(fit.size, side); size >= 1; size = Math.floor(size * 0.75)) yield size;
}
export const PROJECT_FAVICON_MAX_DATA_URL_LENGTH = 32 * 1024;
const PROJECT_FAVICON_MAX_SOURCE_BYTES = 4 * 1024 * 1024;
export const PROJECT_FAVICON_CACHE_MAX_BYTES = 1024 * 1024;
export const PROJECT_FAVICON_CACHE_MAX_ENTRIES = 128;

export interface ProjectFaviconTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly faviconPath?: string | null | undefined;
}

/** A bot's picture, kept with the icons: the same limits, and gone with its environment. */
export interface BotPhotoTarget {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  /** The bot's `updatedAt`: tells pictures apart for a server that does not name their revision. */
  readonly updatedAt: string;
}

/** A space's picture. Its name says what is in it, so a kept one is never out of date. */
export interface SpaceImageTarget {
  readonly environmentId: EnvironmentId;
  readonly spaceImage: SpaceImage;
}

type ImageTarget = ProjectFaviconTarget | BotPhotoTarget | SpaceImageTarget;

const ImageDataUrl = Schema.String.check(
  Schema.isMaxLength(PROJECT_FAVICON_MAX_DATA_URL_LENGTH),
  Schema.isPattern(
    /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/]+={0,2}$/,
  ),
);
const Entry = Schema.Union([
  Schema.Struct({
    environmentId: EnvironmentId,
    cwd: Schema.String,
    faviconPath: Schema.NullOr(Schema.String),
    revision: Schema.String,
    dataUrl: ImageDataUrl,
  }),
  Schema.Struct({
    environmentId: EnvironmentId,
    botId: BotId,
    revision: Schema.String,
    dataUrl: ImageDataUrl,
  }),
  Schema.Struct({
    environmentId: EnvironmentId,
    spaceImage: SpaceImage,
    revision: Schema.String,
    dataUrl: ImageDataUrl,
  }),
]);
export type ProjectFaviconEntry = typeof Entry.Type;
const decodeEntry = Schema.decodeUnknownOption(Entry);
const isImageDataUrl = Schema.is(ImageDataUrl);

function keyFor(
  target: ProjectFaviconTarget | Omit<BotPhotoTarget, "updatedAt"> | SpaceImageTarget,
) {
  if ("spaceImage" in target) {
    return JSON.stringify([target.environmentId, "space", target.spaceImage]);
  }
  return "botId" in target
    ? JSON.stringify([target.environmentId, "bot", target.botId, "photo"])
    : getProjectFaviconResourceKey(target.environmentId, target.cwd, target.faviconPath);
}

/** Never holds the signed part of the URL. */
function revisionFor(target: ImageTarget, url: string) {
  if ("spaceImage" in target) return target.spaceImage;
  return "botId" in target
    ? (/\/(v[0-9a-f]{64})-[^/]*$/.exec(url)?.[1] ?? target.updatedAt)
    : getProjectFaviconCacheKey(target.environmentId, target.cwd, url);
}

export interface ProjectFaviconStorage {
  readonly list: () => Promise<ReadonlyArray<unknown>>;
  readonly put: (key: string, entry: ProjectFaviconEntry) => Promise<void>;
  readonly remove: (key: string, entry: ProjectFaviconEntry) => Promise<void>;
}

async function readBounded(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) {
    const bytes = new Uint8Array<ArrayBuffer>(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) return null;
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) return null;
      chunks.push(value);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array<ArrayBuffer>(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Larger bitmaps go through the platform downscaler; larger SVGs stay remote because rasterizing
 * them without intrinsic dimensions is unreliable.
 */
export function createProjectFaviconImageLoader(input: {
  readonly fetch?: typeof fetch;
  readonly downscale: (
    image: {
      readonly url: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array<ArrayBuffer>;
    },
    signal: AbortSignal,
    fit: ThumbnailFit,
  ) => Promise<string>;
}) {
  const fetchImpl = input.fetch ?? globalThis.fetch;
  return async (
    url: string,
    signal: AbortSignal,
    fit: ThumbnailFit = PROJECT_FAVICON_FIT,
  ): Promise<string | null> => {
    const response = await fetchImpl(url, { signal });
    if (!response.ok) throw new Error(`Project icon request failed with ${response.status}.`);
    const contentType = response.headers
      .get("content-type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    const mimeType = contentType?.startsWith("image/") ? contentType : mediaMimeType(url);
    if (!mimeType) throw new Error("Project icon has no image type.");
    const bytes = await readBounded(response, PROJECT_FAVICON_MAX_SOURCE_BYTES);
    signal.throwIfAborted();
    if (!bytes) return null;
    const dataUrl = `data:${mimeType};base64,${Base64.encode(bytes)}`;
    if (isImageDataUrl(dataUrl)) return dataUrl;
    if (mimeType === "image/svg+xml") return null;
    try {
      return await input.downscale({ url, mimeType, bytes }, signal, fit);
    } catch (error) {
      // The new photo arrived, so the kept one is out of date. A project's icon keeps its last copy.
      if (fit !== BOT_PHOTO_FIT || signal.aborted) throw error;
      return null;
    }
  };
}

export function createProjectFaviconCache(input: {
  readonly storage: ProjectFaviconStorage;
  readonly load: (url: string, signal: AbortSignal, fit?: ThumbnailFit) => Promise<string | null>;
}) {
  const entries = new Map<string, ProjectFaviconEntry>();
  const environmentRevisions = new Map<EnvironmentId, number>();
  /** How often each bot photo was forgotten. */
  const forgotten = new Map<string, number>();
  let generation = 0;
  let hydration: Promise<void> | undefined;
  let clearing: Promise<void> | undefined;
  const pending = new Set<Promise<void>>();

  const persist = (operation: () => Promise<void>) => {
    const task: Promise<void> = operation()
      .catch(() => {})
      .finally(() => pending.delete(task));
    pending.add(task);
  };

  const remove = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    persist(() => input.storage.remove(key, entry));
  };

  const trim = () => {
    let bytes = 0;
    for (const entry of entries.values()) bytes += entry.dataUrl.length;
    while (
      entries.size > PROJECT_FAVICON_CACHE_MAX_ENTRIES ||
      bytes > PROJECT_FAVICON_CACHE_MAX_BYTES
    ) {
      const oldest = entries.entries().next().value;
      if (!oldest) break;
      bytes -= oldest[1].dataUrl.length;
      remove(oldest[0]);
    }
  };

  const hydrate = () =>
    (hydration ??= (async () => {
      const records = await input.storage.list();
      const loaded = [...entries];
      for (const record of records) {
        const entry = decodeEntry(record);
        if (Option.isNone(entry)) continue;
        const key = keyFor(entry.value);
        if (!forgotten.has(key)) entries.set(key, entry.value);
        else if (!entries.has(key)) persist(() => input.storage.remove(key, entry.value));
      }
      // Icons loaded while storage was failing are newer than their saved copies.
      for (const [key] of loaded) entries.delete(key);
      for (const [key, entry] of loaded) entries.set(key, entry);
      trim();
    })().catch(() => (hydration = undefined)));

  const peek = (target: ImageTarget) => entries.get(keyFor(target))?.dataUrl ?? null;

  /** The bot shows no photo any more: its last one must not come back when it gets another. */
  const forgetBotPhoto = (target: Pick<BotPhotoTarget, "environmentId" | "botId">) => {
    const key = keyFor(target);
    // Also read by a load under way, and by the first read of the storage.
    forgotten.set(key, (forgotten.get(key) ?? 0) + 1);
    remove(key);
  };

  const resolve = async (
    target: ImageTarget,
    url: string | null,
    signal: AbortSignal,
  ): Promise<string | null> => {
    await clearing;
    const startGeneration = generation;
    const startRevision = environmentRevisions.get(target.environmentId) ?? 0;
    const key = keyFor(target);
    const startForgotten = forgotten.get(key);
    await hydrate();
    if (signal.aborted || url === null) return peek(target);
    if (isProjectFaviconFallbackUrl(url)) {
      remove(key);
      return null;
    }
    const revision = revisionFor(target, url);
    const cached = entries.get(key);
    if (cached) {
      entries.delete(key);
      entries.set(key, cached);
      if (cached.revision === revision) return cached.dataUrl;
    }
    try {
      const dataUrl = await ("cwd" in target
        ? input.load(url, signal)
        : input.load(url, signal, BOT_PHOTO_FIT));
      if (
        signal.aborted ||
        isEnvironmentAccessEnded(target.environmentId) ||
        startGeneration !== generation ||
        startForgotten !== forgotten.get(key) ||
        startRevision !== (environmentRevisions.get(target.environmentId) ?? 0)
      ) {
        return peek(target);
      }
      if (isImageDataUrl(dataUrl)) {
        const entry = {
          environmentId: target.environmentId,
          ...("cwd" in target
            ? { cwd: target.cwd, faviconPath: target.faviconPath || null }
            : "botId" in target
              ? { botId: target.botId }
              : { spaceImage: target.spaceImage }),
          revision,
          dataUrl,
        };
        entries.set(key, entry);
        persist(() => input.storage.put(key, entry));
        trim();
        return dataUrl;
      }
      if (cached && entries.get(key) === cached) remove(key);
      return url;
    } catch {}
    return peek(target) ?? url;
  };

  const flush = async () => {
    await Promise.all(pending);
  };

  // A download that started before the clear sees the revision change and is discarded;
  // one that starts during the clear waits for it, so it cannot repopulate storage.
  const clear = async (environmentId?: EnvironmentId) => {
    if (environmentId === undefined) generation += 1;
    else
      environmentRevisions.set(environmentId, (environmentRevisions.get(environmentId) ?? 0) + 1);
    const previous = clearing;
    const task = (async () => {
      await previous;
      await hydrate();
      for (const [key, entry] of entries) {
        if (environmentId === undefined || entry.environmentId === environmentId) remove(key);
      }
      await flush();
    })().finally(() => {
      if (clearing === task) clearing = undefined;
    });
    clearing = task;
    await task;
  };

  return {
    hydrate,
    peek,
    resolve,
    forgetBotPhoto,
    clearEnvironment: (environmentId: EnvironmentId) => clear(environmentId),
    clearAll: () => clear(),
    flush,
  };
}

export type ProjectFaviconCache = ReturnType<typeof createProjectFaviconCache>;
