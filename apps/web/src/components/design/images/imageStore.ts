/**
 * The image files that this page has read, by what is in them, and who shows them. How they come in is
 * not said here: the app asks the server (`imageFiles.ts`), a phone hands them over.
 */
import { readDesignImage } from "@yunoo/shared/designImage";
import * as Result from "effect/Result";
import { useSyncExternalStore } from "react";

import { entriesOf } from "../designPaint";
import type { DesignTree } from "../designTree";
import type { DesignSize } from "../designView";

export interface DesignImageFile {
  readonly url: string;
  readonly blob: Blob;
  /** As it is seen. */
  readonly size: DesignSize;
  /** Its file says how to turn it, which not every app reads. */
  readonly isTurned: boolean;
}
type Held = DesignImageFile | "loading" | "failed";

export const heldImages = new Map<string, Held>();
const listeners = new Set<() => void>();
export const putImage = (asset: string, file: Held) => {
  heldImages.set(asset, file);
  for (const listener of listeners) listener();
};
export const subscribeImages = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const imageFileOf = (asset: string) => {
  const file = heldImages.get(asset);
  return typeof file === "object" ? file : null;
};

/** Null until it is there. */
export const useImageFile = (asset: string): DesignImageFile | null =>
  useSyncExternalStore(subscribeImages, () => imageFileOf(asset));
export const useIsImageLost = (asset: string): boolean =>
  useSyncExternalStore(subscribeImages, () => heldImages.get(asset) === "failed");

/** Keeps the bytes of a file under its name. Null when they are no image. */
export function keepImage(asset: string, bytes: Uint8Array<ArrayBuffer>): DesignImageFile | null {
  const known = imageFileOf(asset);
  if (known !== null) return known;
  const read = readDesignImage(bytes);
  if (Result.isFailure(read)) return null;
  const { mimeType, width, height, isTurned } = read.success;
  const blob = new Blob([bytes], { type: mimeType });
  const file = { url: URL.createObjectURL(blob), blob, size: { width, height }, isTurned };
  putImage(asset, file);
  return file;
}

/** The images an element paints, hidden fills left out. */
export function imagesOf({
  type,
  props,
}: DesignTree["top"][number]["element"]): ReadonlyArray<string> {
  const fills = entriesOf(props.fills)
    .filter(({ isHidden, settings }) => !isHidden && settings.kind === "image")
    .map(({ settings }) => settings.asset);
  return [...(type === "image" ? [props.asset] : []), ...fills].filter(
    (asset) => typeof asset === "string",
  );
}

const shownBy = new Map<string, ReadonlySet<string>>();
/**
 * Says which images `owner` shows from now on, until what it returns is called. Past `mostKept` bytes,
 * those that nobody shows are let go.
 */
export function showImages(owner: string, assets: ReadonlyArray<string>, mostKept: number) {
  shownBy.set(owner, new Set(assets));
  const files = [...heldImages].flatMap(([asset, file]) =>
    typeof file === "object" ? [[asset, file] as const] : [],
  );
  let bytes = files.reduce((sum, [, { blob }]) => sum + blob.size, 0);
  const shown = [...shownBy.values()];
  for (const [asset, { url, blob }] of files) {
    if (bytes <= mostKept) break;
    if (shown.some((each) => each.has(asset))) continue;
    bytes -= blob.size;
    heldImages.delete(asset);
    URL.revokeObjectURL(url);
  }
  return () => {
    shownBy.delete(owner);
  };
}
