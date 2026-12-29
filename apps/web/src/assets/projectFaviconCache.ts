import {
  createProjectFaviconCache,
  createProjectFaviconImageLoader,
  PROJECT_FAVICON_MAX_DATA_URL_LENGTH,
  type ThumbnailFit,
} from "@yunoo/client-runtime/project-favicon-cache";

import { readSignedOutEnvironmentId } from "../signedOut";

const DATABASE_NAME = "yunoo:project-favicons";
const DATABASE_VERSION = 2;
const STORE_NAME = "images";
let database: Promise<IDBDatabase> | undefined;
let connection: IDBDatabase | undefined;

function forget(db: IDBDatabase) {
  if (connection !== db) return;
  connection = undefined;
  database = undefined;
}

function openDatabase() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.addEventListener("upgradeneeded", () => {
      for (const name of request.result.objectStoreNames) {
        if (name !== STORE_NAME) request.result.deleteObjectStore(name);
      }
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    });
    request.addEventListener("success", () => {
      const db = request.result;
      db.addEventListener("close", () => forget(db));
      // Another tab upgrading or deleting the cache waits on this connection.
      db.addEventListener("versionchange", () => {
        forget(db);
        db.close();
      });
      connection = db;
      database = Promise.resolve(db);
      resolve(db);
    });
    request.addEventListener("error", () => {
      database = undefined;
      reject(request.error);
    });
    // A blocked open stays pending until other tabs close their connections, and a new open
    // would queue behind it. Fail fast meanwhile; its eventual success replaces the rejection.
    request.addEventListener("blocked", () => reject(new Error("Project icon cache is blocked.")));
  }));
}

function completed(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(transaction.error));
    transaction.addEventListener("error", () => reject(transaction.error));
  });
}

async function withStore<A>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<A> | void,
  retry = true,
): Promise<A | undefined> {
  const db = await openDatabase();
  let transaction: IDBTransaction;
  try {
    transaction = db.transaction(STORE_NAME, mode);
  } catch (error) {
    // Browsers can close a connection without a close event.
    if (error instanceof DOMException && error.name === "InvalidStateError") {
      forget(db);
      if (retry) return withStore(mode, use, false);
    }
    throw error;
  }
  const request = use(transaction.objectStore(STORE_NAME));
  await completed(transaction);
  return request?.result;
}

/** An icon is tried at two sizes. A photo gets smaller until it fits. */
function* thumbnailSizes(fit: ThumbnailFit, side: number) {
  if (fit.side === "long") {
    yield fit.size;
    yield fit.size / 2;
    return;
  }
  for (let size = Math.min(fit.size, side); size >= 1; size = Math.floor(size * 0.75)) yield size;
}

function isOpaque(context: CanvasRenderingContext2D) {
  const { data } = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
  for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha] !== 255) return false;
  return true;
}

function encodeThumbnail(context: CanvasRenderingContext2D, fit: ThumbnailFit) {
  const dataUrl = context.canvas.toDataURL("image/webp", 0.85);
  // Safari does not write WebP and answers with a PNG, too heavy for a photo.
  return fit.side === "short" && dataUrl.startsWith("data:image/png") && isOpaque(context)
    ? context.canvas.toDataURL("image/jpeg", 0.85)
    : dataUrl;
}

async function downscaleProjectFavicon(
  image: { readonly mimeType: string; readonly bytes: Uint8Array<ArrayBuffer> },
  signal: AbortSignal,
  fit: ThumbnailFit,
) {
  const bitmap = await createImageBitmap(new Blob([image.bytes], { type: image.mimeType }));
  try {
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    const side = Math[fit.side === "short" ? "min" : "max"](bitmap.width, bitmap.height);
    for (const size of thumbnailSizes(fit, side)) {
      const scale = Math.min(1, size / side);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas is unavailable.");
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const dataUrl = encodeThumbnail(context, fit);
      // A canvas the browser finds too large encodes to an empty "data:,".
      if (
        dataUrl.startsWith("data:image/") &&
        dataUrl.length <= PROJECT_FAVICON_MAX_DATA_URL_LENGTH
      ) {
        return dataUrl;
      }
    }
    throw new Error("Project icon thumbnail exceeds the cache limit.");
  } finally {
    bitmap.close();
  }
}

/** What one launch of the app holds, over the images kept on the device. */
export const openProjectFaviconCache = () =>
  createProjectFaviconCache({
    storage: {
      list: async () => (await withStore("readonly", (store) => store.getAll())) ?? [],
      put: async (key, entry) => {
        await withStore("readwrite", (store) => {
          if (readSignedOutEnvironmentId() !== entry.environmentId) return store.put(entry, key);
        });
      },
      remove: async (key) => {
        await withStore("readwrite", (store) => store.delete(key));
      },
    },
    load: createProjectFaviconImageLoader({ downscale: downscaleProjectFavicon }),
  });

export const projectFaviconCache = openProjectFaviconCache();
