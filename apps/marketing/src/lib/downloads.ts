import type { Platform } from "./platform";
import type { Release, ReleaseAsset } from "./releases";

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
