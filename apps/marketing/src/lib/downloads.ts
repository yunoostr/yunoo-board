import { detectPlatform, type Platform } from "./platform";
import { type Release, type ReleaseAsset, RELEASES_URL } from "./releases";

export const INSTALLERS = [
  "arm64.dmg",
  "x64.dmg",
  "x64.exe",
  "arm64.exe",
  "x86_64.AppImage",
  "amd64.deb",
] as const;

export type Installer = (typeof INSTALLERS)[number];
export type View = "mac" | "win" | "linux" | "none";

export const PRIMARY_INSTALLER = {
  mac: "arm64.dmg",
  win: "x64.exe",
  linux: "x86_64.AppImage",
} as const satisfies Record<Exclude<View, "none">, Installer>;

// The browser cannot tell Apple silicon from Intel, so a Mac gets the arm64 build
// and a link to the x64 one. The release only ships x64 desktop builds for Linux.
export function viewFor(platform: Platform | null): View {
  if (platform?.os === "mac" || platform?.os === "win") return platform.os;
  if (platform?.os === "linux" && platform.arch !== "arm64") return "linux";
  return "none";
}

export function installerAssets(release: Release): Partial<Record<Installer, ReleaseAsset>> {
  const found: Partial<Record<Installer, ReleaseAsset>> = {};
  for (const installer of INSTALLERS) {
    const asset = release.assets?.find((candidate) => candidate.name.endsWith(`-${installer}`));
    if (asset) found[installer] = asset;
  }
  return found;
}

/** The address of an installer, or the releases page when the release lacks it. */
export const installerUrl = (
  name: string | undefined,
  assets: Partial<Record<Installer, ReleaseAsset>>,
): string => {
  const installer = INSTALLERS.find((candidate) => candidate === name);
  return (installer && assets[installer]?.browser_download_url) ?? RELEASES_URL;
};

export function linkInstallers(
  root: ParentNode,
  assets: Partial<Record<Installer, ReleaseAsset>>,
): void {
  for (const link of root.querySelectorAll<HTMLAnchorElement>("a[data-asset]")) {
    link.href = installerUrl(link.dataset.asset, assets);
  }
}

/**
 * Inline script that writes the visitor's system on `<html data-os>` before the first paint, so the
 * right download button never replaces another one. It carries its own copy of both functions.
 */
export const viewScript = (): string =>
  `document.documentElement.dataset.os=(${viewFor.toString()})((${detectPlatform.toString()})(navigator.userAgent,navigator.maxTouchPoints))`;
