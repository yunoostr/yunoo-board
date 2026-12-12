import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  mergeUpdateManifests,
  parseUpdateManifest,
  serializeUpdateManifest,
  type UpdateManifest,
} from "./lib/update-manifest.ts";

export type UpdateManifestPlatform = "mac" | "win";

function getPlatformLabel(platform: UpdateManifestPlatform): string {
  return platform === "mac" ? "macOS" : "Windows";
}

export function parsePlatformUpdateManifest(
  platform: UpdateManifestPlatform,
  raw: string,
  sourcePath: string,
): UpdateManifest {
  return parseUpdateManifest(raw, sourcePath, getPlatformLabel(platform));
}

export function mergePlatformUpdateManifests(
  platform: UpdateManifestPlatform,
  primary: UpdateManifest,
  secondary: UpdateManifest,
): UpdateManifest {
  return mergeUpdateManifests(primary, secondary, getPlatformLabel(platform));
}

export function serializePlatformUpdateManifest(
  platform: UpdateManifestPlatform,
  manifest: UpdateManifest,
): string {
  return serializeUpdateManifest(manifest, {
    platformLabel: getPlatformLabel(platform),
  });
}

export const mergeUpdateManifestFiles = Effect.fn("mergeUpdateManifestFiles")(function* (
  platform: UpdateManifestPlatform,
  primaryPathArg: string,
  secondaryPathArg: string,
  outputPathArg: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const primaryPath = path.resolve(primaryPathArg);
  const secondaryPath = path.resolve(secondaryPathArg);
  const outputPath = path.resolve(outputPathArg);

  const primaryManifest = parsePlatformUpdateManifest(
    platform,
    yield* fs.readFileString(primaryPath),
    primaryPath,
  );
  const secondaryManifest = parsePlatformUpdateManifest(
    platform,
    yield* fs.readFileString(secondaryPath),
    secondaryPath,
  );
  const merged = mergePlatformUpdateManifests(platform, primaryManifest, secondaryManifest);

  yield* fs.writeFileString(outputPath, serializePlatformUpdateManifest(platform, merged));
});
