import { isElectron } from "../env";
import { chunkComponent, defineChunk } from "../lib/chunk";

/** The desktop app hosts previews as webviews; a browser never fetches this. */
const host = isElectron ? defineChunk(() => import("./ElectronBrowserHost")) : null;

export const ElectronBrowserHost = host
  ? chunkComponent(host, (module) => module.ElectronBrowserHost)
  : () => null;

export function startElectronBrowserHost(): void {
  void host?.load().then(
    (module) => module.startElectronBrowserHost(),
    // A failed load reloads the page, or leaves previews out as the host itself does.
    () => undefined,
  );
}
