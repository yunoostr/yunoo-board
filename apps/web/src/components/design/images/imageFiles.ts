/**
 * The image files that the open designs show, each fetched once and kept as an address of this page.
 * They are named by what is in them, so one name is one picture, in every design and server.
 */
import { resolveAssetUrl } from "@yunoo/client-runtime/state/assets";
import { executeAtomQuery } from "@yunoo/client-runtime/state/runtime";
import {
  DESIGN_IMAGE_LIMITS,
  type DesignProps,
  type DesignTarget,
  type EnvironmentId,
} from "@yunoo/contracts";
import { readDesignImage } from "@yunoo/shared/designImage";
import * as Result from "effect/Result";
import { useEffect, useEffectEvent, useId, useSyncExternalStore } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { assetEnvironment } from "~/state/assets";
import { readPreparedConnection } from "~/state/session";

import { entriesOf, isSettings } from "../designPaint";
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

const held = new Map<string, Held>();
const listeners = new Set<() => void>();
const put = (asset: string, file: Held) => {
  held.set(asset, file);
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const fileOf = (asset: string) => {
  const file = held.get(asset);
  return typeof file === "object" ? file : null;
};

/** Null until it is there. */
export const useImageFile = (asset: string): DesignImageFile | null =>
  useSyncExternalStore(subscribe, () => fileOf(asset));
export const useIsImageLost = (asset: string): boolean =>
  useSyncExternalStore(subscribe, () => held.get(asset) === "failed");

/** Keeps the bytes of a file under its name. Null when they are no image. */
export function keepImage(asset: string, bytes: Uint8Array<ArrayBuffer>): DesignImageFile | null {
  const known = fileOf(asset);
  if (known !== null) return known;
  const read = readDesignImage(bytes);
  if (Result.isFailure(read)) return null;
  const { mimeType, width, height, isTurned } = read.success;
  const blob = new Blob([bytes], { type: mimeType });
  const file = { url: URL.createObjectURL(blob), blob, size: { width, height }, isTurned };
  put(asset, file);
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
/** Every file that a setting names, an image or a font, hidden or not. */
export const assetsIn = (value: DesignProps | DesignProps[string]): ReadonlyArray<string> =>
  isSettings(value)
    ? Object.entries(value).flatMap(([key, inside]) =>
        key === "asset" && typeof inside === "string" ? [inside] : assetsIn(inside),
      )
    : [];

export interface DesignImageSource {
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
}

async function fetchImage({ environmentId, target }: DesignImageSource, asset: string) {
  const minted = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: { resource: { _tag: "design-asset", target, asset } },
    }),
    { reportFailure: false, refresh: true },
  );
  const connection = readPreparedConnection(environmentId);
  if (minted._tag !== "Success" || connection === null) return null;
  const url = resolveAssetUrl(connection.httpBaseUrl, minted.value.relativeUrl);
  const response = url === null ? null : await fetch(url);
  if (response?.ok !== true) return null;
  return keepImage(asset, new Uint8Array(await response.arrayBuffer()));
}

/** Between two tries, in milliseconds. */
const WAITS = [0, 1000, 4000, 15_000];
/** Where each one was asked for, to ask again. */
const sources = new Map<string, DesignImageSource>();
async function loadImage(source: DesignImageSource, asset: string): Promise<void> {
  sources.set(asset, source);
  put(asset, "loading");
  for (const wait of WAITS) {
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (fileOf(asset) !== null) return;
    if ((await fetchImage(source, asset).catch(() => null)) !== null) return;
  }
  // It may have come another way during the last try.
  if (fileOf(asset) === null) put(asset, "failed");
}
/** Asks again for one that could not be had. */
export function retryImage(asset: string) {
  const source = sources.get(asset);
  if (source !== undefined && held.get(asset) === "failed") void loadImage(source, asset);
}

/** Past this many bytes, those that no open design shows are let go. */
const MOST_KEPT = DESIGN_IMAGE_LIMITS.designBytes / 2;
const shownBy = new Map<string, ReadonlySet<string>>();
function letGo() {
  const files = [...held].flatMap(([asset, file]) =>
    typeof file === "object" ? [[asset, file] as const] : [],
  );
  let bytes = files.reduce((sum, [, { blob }]) => sum + blob.size, 0);
  const shown = [...shownBy.values()];
  for (const [asset, { url, blob }] of files) {
    if (bytes <= MOST_KEPT) return;
    if (shown.some((assets) => assets.has(asset))) continue;
    bytes -= blob.size;
    held.delete(asset);
    URL.revokeObjectURL(url);
  }
}

/** Brings in the images of the page that is shown. */
export function useLoadedImages(source: DesignImageSource | null, tree: DesignTree | null) {
  const owner = useId();
  const assets =
    tree === null ? [] : [...tree.nodes.values()].flatMap(({ element }) => imagesOf(element));
  // None before the server is known: once it is, they are asked for.
  const wanted = source === null ? "" : [...new Set(assets)].sort().join(" ");
  const load = useEffectEvent((asset: string) => {
    const state = held.get(asset);
    if (source !== null && (state === undefined || state === "failed")) {
      void loadImage(source, asset);
    }
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- fetches files for as long as the page that shows them is open
  useEffect(() => {
    const names = wanted === "" ? [] : wanted.split(" ");
    shownBy.set(owner, new Set(names));
    letGo();
    names.forEach(load);
    return () => {
      shownBy.delete(owner);
    };
  }, [owner, wanted]);
}

/** Resolves once each of these is there. Fails when one cannot be had. */
export function whenLoaded(
  assets: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, DesignImageFile>> {
  assets.forEach(retryImage);
  return new Promise((resolve, reject) => {
    const look = () => {
      const files = assets.map((asset) => [asset, held.get(asset)] as const);
      const isLost = files.some(([, file]) => file === undefined || file === "failed");
      const found = files.flatMap(([asset, file]) =>
        typeof file === "object" ? [[asset, file] as const] : [],
      );
      if (!isLost && found.length < files.length) return;
      stop();
      if (isLost) reject(new Error("An image of the drawing could not be loaded"));
      else resolve(new Map(found));
    };
    const stop = subscribe(look);
    look();
  });
}
