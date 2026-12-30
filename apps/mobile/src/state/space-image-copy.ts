import type { EnvironmentId, SpaceImage } from "@yunoo/contracts";

import { refreshAssetUrl } from "./assets";

const TIMEOUT_MS = 60_000;

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(new Error("The image could not be read.")));
    reader.readAsDataURL(blob);
  });

/** The picture of a space as its machine holds it, to send to another one; null when out of reach. */
export async function readSpaceImage(
  environmentId: EnvironmentId,
  image: SpaceImage,
): Promise<string | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const url = await refreshAssetUrl(environmentId, { _tag: "space-image", image }, abort.signal);
    if (url === null) return null;
    const response = await fetch(url, { signal: abort.signal });
    return response.ok ? await asDataUrl(await response.blob()) : null;
  } catch {
    // The next change of either machine, or its return, brings another try.
    return null;
  } finally {
    clearTimeout(timer);
  }
}
