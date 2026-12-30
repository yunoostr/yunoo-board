import {
  BOT_PHOTO_FIT,
  createProjectFaviconCache as createSharedProjectFaviconCache,
  createProjectFaviconImageLoader,
  PROJECT_FAVICON_MAX_DATA_URL_LENGTH,
  PROJECT_FAVICON_THUMBNAIL_SIZE,
  type ProjectFaviconEntry,
  type ThumbnailFit,
  thumbnailSizes,
} from "@yunoo/client-runtime/project-favicon-cache";
import { readImageDimensions } from "@yunoo/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as MobileDatabase from "../persistence/mobile-database";

const CACHE_KIND = "project-favicon";
const CACHE_SCHEMA_VERSION = 1;

let database: MobileDatabase.MobileDatabase["Service"] | undefined;

export function attachProjectFaviconDatabase(service: MobileDatabase.MobileDatabase["Service"]) {
  database = service;
}

interface SourceImage {
  readonly url: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

const runDatabase = <A, E>(
  use: (database: MobileDatabase.MobileDatabase["Service"]) => Effect.Effect<A, E>,
) =>
  database
    ? Effect.runPromise(use(database))
    : Promise.reject(new Error("Project icon storage is not attached."));

/**
 * Shrinks a photo from the bytes already here: loading it by its URL would leave copies in the
 * image cache, which outlive the machine. WebP keeps a see-through photo light on both systems.
 */
async function downscaleBotPhoto(image: SourceImage, signal: AbortSignal) {
  const [{ ImageManipulator, SaveFormat }, { File }] = await Promise.all([
    import("expo-image-manipulator"),
    import("expo-file-system"),
  ]);
  const source = `data:${image.mimeType};base64,${Base64.encode(image.bytes)}`;
  const photo = await ImageManipulator.manipulate(source).renderAsync();
  try {
    const isTall = photo.width < photo.height;
    for (const size of thumbnailSizes(BOT_PHOTO_FIT, isTall ? photo.width : photo.height)) {
      signal.throwIfAborted();
      const small = await ImageManipulator.manipulate(photo)
        .resize(isTall ? { width: size } : { height: size })
        .renderAsync();
      try {
        const saved = await small.saveAsync({
          format: SaveFormat.WEBP,
          compress: 0.85,
          base64: true,
        });
        new File(saved.uri).delete();
        const dataUrl = `data:image/webp;base64,${saved.base64 ?? ""}`;
        if (saved.base64 && dataUrl.length <= PROJECT_FAVICON_MAX_DATA_URL_LENGTH) return dataUrl;
      } finally {
        small.release();
      }
    }
  } finally {
    photo.release();
  }
  throw new Error("Bot photo thumbnail exceeds the cache limit.");
}

const downscale = (image: SourceImage, signal: AbortSignal, fit: ThumbnailFit) =>
  fit === BOT_PHOTO_FIT ? downscaleBotPhoto(image, signal) : downscaleProjectFavicon(image, signal);

/** expo-image encodes only through disk cache; remove the temporary frame after reading bytes. */
export async function downscaleProjectFavicon(
  image: { readonly url: string },
  signal: AbortSignal,
) {
  const [{ Image }, { File }] = await Promise.all([
    import("expo-image"),
    import("expo-file-system"),
  ]);
  for (const size of [PROJECT_FAVICON_THUMBNAIL_SIZE, PROJECT_FAVICON_THUMBNAIL_SIZE / 2]) {
    signal.throwIfAborted();
    const decoded = await Image.loadAsync(image.url, { maxWidth: size, maxHeight: size });
    const cacheKey = `yunoo-favicon-thumbnail:${size}:${image.url}`;
    try {
      signal.throwIfAborted();
      if (decoded.width > size || decoded.height > size) {
        throw new Error("Project icon was not resized.");
      }
      await Image.writeToCacheAsync(decoded, cacheKey);
      const path = await Image.getCachePathAsync(cacheKey);
      if (!path) throw new Error("Project icon thumbnail was not written.");
      const file = new File(path.startsWith("file:") ? path : `file://${path}`);
      try {
        if (file.size > PROJECT_FAVICON_MAX_DATA_URL_LENGTH) continue;
        const base64 = await file.base64();
        // SDWebImage chooses JPEG for opaque images and PNG for transparency; Glide always writes PNG.
        const mimeType = base64.startsWith("/9j/")
          ? "image/jpeg"
          : base64.startsWith("iVBORw0KGgo")
            ? "image/png"
            : null;
        if (!mimeType) throw new Error("Unsupported project icon thumbnail encoding.");
        const dataUrl = `data:${mimeType};base64,${base64}`;
        if (dataUrl.length <= PROJECT_FAVICON_MAX_DATA_URL_LENGTH) return dataUrl;
      } finally {
        file.delete();
      }
    } finally {
      decoded.release();
    }
  }
  throw new Error("Project icon thumbnail exceeds the cache limit.");
}

const decodeKeptPhoto = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ botId: Schema.String, dataUrl: Schema.String }),
      Schema.Struct({ spaceImage: Schema.String, dataUrl: Schema.String }),
    ]),
  ),
);

/** A kept photo that is no image would show a hole for good: without it, it downloads again. */
function isDamagedPhoto(payload: string) {
  const photo = decodeKeptPhoto(payload);
  if (Option.isNone(photo)) return false;
  const { dataUrl } = photo.value;
  const bytes = Base64.decode(dataUrl.slice(dataUrl.indexOf(",") + 1));
  return Result.isFailure(bytes) || readImageDimensions(bytes.success) === null;
}

export const projectFaviconDatabaseCache = createSharedProjectFaviconCache({
  storage: {
    list: () =>
      runDatabase((database) =>
        database.listCache(CACHE_KIND).pipe(
          Effect.map((payloads) =>
            payloads.flatMap((payload): Array<unknown> => {
              try {
                return isDamagedPhoto(payload) ? [] : [JSON.parse(payload)];
              } catch {
                return [];
              }
            }),
          ),
        ),
      ),
    put: (key, entry: ProjectFaviconEntry) =>
      runDatabase((database) =>
        database.saveCache(
          entry.environmentId,
          CACHE_KIND,
          key,
          CACHE_SCHEMA_VERSION,
          JSON.stringify(entry),
        ),
      ),
    remove: (key, entry) =>
      runDatabase((database) => database.removeCache(entry.environmentId, CACHE_KIND, key)),
  },
  load: createProjectFaviconImageLoader({ downscale }),
});
