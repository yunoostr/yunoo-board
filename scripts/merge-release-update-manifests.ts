#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off - hashes release files with node:crypto, as electron-builder does.

import * as NodeCrypto from "node:crypto";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { parseUpdateManifest } from "./lib/update-manifest.ts";
import { mergeUpdateManifestFiles } from "./merge-update-manifests.ts";

export class ReleaseUpdateManifestError extends Schema.TaggedError<ReleaseUpdateManifestError>()(
  "ReleaseUpdateManifestError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

const isReleaseUpdateManifestError = Schema.is(ReleaseUpdateManifestError);

const MERGES = [
  {
    platform: "mac",
    primary: "latest-mac.yml",
    secondary: "latest-mac-x64.yml",
    output: "latest-mac.yml",
  },
  {
    platform: "win",
    primary: "latest-win-x64.yml",
    secondary: "latest-win-arm64.yml",
    output: "latest.yml",
  },
] as const;

const BUILT_MANIFESTS = [
  "latest-mac.yml",
  "latest-mac-x64.yml",
  "latest-win-x64.yml",
  "latest-win-arm64.yml",
  "latest-linux.yml",
];

export const RELEASE_UPDATE_MANIFESTS = ["latest-mac.yml", "latest.yml", "latest-linux.yml"];

export const mergeReleaseUpdateManifestFiles = Effect.fn("mergeReleaseUpdateManifestFiles")(
  function* (releaseDirArg: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const releaseDir = path.resolve(releaseDirArg);
    const manifests = (yield* fs.readDirectory(releaseDir)).filter((name) => name.endsWith(".yml"));

    const missing = BUILT_MANIFESTS.filter((name) => !manifests.includes(name));
    if (missing.length > 0) {
      return yield* new ReleaseUpdateManifestError({
        reason: `Manifestes de mise à jour incomplets : ${missing.join(", ")}`,
      });
    }
    const unexpected = manifests.filter((name) => !BUILT_MANIFESTS.includes(name));
    if (unexpected.length > 0) {
      return yield* new ReleaseUpdateManifestError({
        reason: `Manifestes de mise à jour inattendus : ${unexpected.join(", ")}`,
      });
    }

    for (const merge of MERGES) {
      yield* mergeUpdateManifestFiles(
        merge.platform,
        path.join(releaseDir, merge.primary),
        path.join(releaseDir, merge.secondary),
        path.join(releaseDir, merge.output),
      );
      for (const source of [merge.primary, merge.secondary]) {
        if (source !== merge.output) yield* fs.remove(path.join(releaseDir, source));
      }
    }
  },
);

export const verifyReleaseUpdateManifests = Effect.fn("verifyReleaseUpdateManifests")(function* (
  releaseDirArg: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const releaseDir = path.resolve(releaseDirArg);

  for (const name of RELEASE_UPDATE_MANIFESTS) {
    const manifest = parseUpdateManifest(
      yield* fs.readFileString(path.join(releaseDir, name)),
      name,
      name,
    );
    for (const file of manifest.files) {
      const filePath = path.join(releaseDir, file.url);
      const matches =
        path.dirname(filePath) === releaseDir &&
        (yield* fs.exists(filePath)) &&
        NodeCrypto.createHash("sha512")
          .update(yield* fs.readFile(filePath))
          .digest("base64") === file.sha512;
      if (!matches) {
        return yield* new ReleaseUpdateManifestError({
          reason: `${name} : ${file.url} absent ou sha512 différent`,
        });
      }
    }
  }
});

const command = Command.make(
  "merge-release-update-manifests",
  {
    releaseDir: Argument.String("release-dir").pipe(
      Argument.withDescription("Directory holding every release file."),
    ),
    verify: Flag.Boolean("verify").pipe(
      Flag.withDescription("Check each manifest entry against its file instead of merging."),
      Flag.withDefault(false),
    ),
  },
  ({ releaseDir, verify }) =>
    (verify
      ? verifyReleaseUpdateManifests(releaseDir)
      : mergeReleaseUpdateManifestFiles(releaseDir)
    ).pipe(
      Effect.tapError((error) =>
        isReleaseUpdateManifestError(error)
          ? Console.log(`::error::${error.message}`)
          : Effect.void,
      ),
    ),
).pipe(
  Command.withDescription(
    "Merge the per-architecture update manifests of a release into latest-mac.yml and latest.yml, or verify them.",
  ),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
