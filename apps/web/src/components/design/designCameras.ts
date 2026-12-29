import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { resolveStorage } from "~/lib/storage";
import { accountStorage } from "~/signedOut";

import type { DesignCamera } from "./designView";

/**
 * Where each page is looked at, and which page each file is open on. Kept on this device: two
 * windows would otherwise fight over one position.
 */
const STORAGE_KEY = "yunoo:design-view:v1";
const KEPT = 200;
/** A gesture is over once nothing moved for this long. */
const SETTLE_MS = 150;

const SavedCamera = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  zoom: Schema.Finite.check(Schema.isGreaterThan(0)),
});
/** Oldest first. */
const SavedViews = Schema.Struct({
  cameras: Schema.Array(Schema.Tuple([Schema.String, SavedCamera])),
  pages: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
});
type SavedViews = typeof SavedViews.Type;
const decodeViews = Schema.decodeSync(Schema.fromJsonString(SavedViews));
const NO_VIEWS: SavedViews = { cameras: [], pages: [] };

const storage = () =>
  accountStorage(resolveStorage(typeof window === "undefined" ? undefined : window.localStorage));

/** Unreadable or refused, the storage only costs the position: the canvas opens on everything. */
function readViews(): SavedViews {
  try {
    const saved = storage().getItem(STORAGE_KEY);
    return typeof saved === "string" ? decodeViews(saved) : NO_VIEWS;
  } catch {
    return NO_VIEWS;
  }
}

const put = <A>(entries: ReadonlyArray<readonly [string, A]>, key: string, value: A) =>
  [...entries.filter(([known]) => known !== key), [key, value] as const].slice(-KEPT);

/** Read again first, so another window's positions are kept. */
function saveViews(change: (views: SavedViews) => SavedViews) {
  try {
    void storage().setItem(STORAGE_KEY, JSON.stringify(change(readViews())));
  } catch {
    // Full or refused: the view still works, and is not there next time.
  }
}

export interface DesignCameraStore {
  /** Null until the page was looked at: the canvas then shows all of it. */
  readonly get: () => DesignCamera | null;
  /** True between the first movement of a gesture and its end. */
  readonly isMoving: () => boolean;
  /** `saved: false` for a view nobody chose. */
  readonly set: (camera: DesignCamera, options?: { readonly saved: boolean }) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function makeCameraStore(key: string): DesignCameraStore {
  let camera = readViews().cameras.find(([known]) => known === key)?.[1] ?? null;
  let settling: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of listeners) listener();
  };
  return {
    get: () => camera,
    isMoving: () => settling !== null,
    set: (next, options) => {
      camera = next;
      if (options?.saved !== false) {
        if (settling !== null) clearTimeout(settling);
        settling = setTimeout(() => {
          settling = null;
          saveViews((views) => ({ ...views, cameras: put(views.cameras, key, next) }));
          tell();
        }, SETTLE_MS);
      }
      tell();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const stores = new Map<string, DesignCameraStore>();
/** The page's camera, the same one for as long as the app is open. `key` names page and server. */
export function designCamera(key: string): DesignCameraStore {
  let store = stores.get(key);
  if (store === undefined) stores.set(key, (store = makeCameraStore(key)));
  return store;
}

const shownPages = new Map<string, string | null>();
const pageListeners = new Set<() => void>();
const subscribePages = (listener: () => void) => {
  pageListeners.add(listener);
  return () => pageListeners.delete(listener);
};
function readShownPage(fileKey: string): string | null {
  let page = shownPages.get(fileKey);
  if (page === undefined) {
    page = readViews().pages.find(([known]) => known === fileKey)?.[1] ?? null;
    shownPages.set(fileKey, page);
  }
  return page;
}

/** The page this file was last open on, on this device. It may be gone since. */
export const useShownDesignPage = (fileKey: string): string | null =>
  useSyncExternalStore(subscribePages, () => readShownPage(fileKey));

export function showDesignPage(fileKey: string, pageId: string) {
  shownPages.set(fileKey, pageId);
  saveViews((views) => ({ ...views, pages: put(views.pages, fileKey, pageId) }));
  for (const listener of pageListeners) listener();
}
