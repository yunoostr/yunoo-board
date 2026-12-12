// @effect-diagnostics nodeBuiltinImport:off - builds fixture hashes with node:crypto.
import * as NodeCrypto from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  mergeReleaseUpdateManifestFiles,
  verifyReleaseUpdateManifests,
} from "./merge-release-update-manifests.ts";

const BUILT = {
  "latest-mac.yml": "yunoo-0.3.0-arm64.zip",
  "latest-mac-x64.yml": "yunoo-0.3.0-x64.zip",
  "latest-win-x64.yml": "yunoo-0.3.0-x64.exe",
  "latest-win-arm64.yml": "yunoo-0.3.0-arm64.exe",
  "latest-linux.yml": "yunoo-0.3.0-x86_64.AppImage",
};

const sha512 = (contents: string) =>
  NodeCrypto.createHash("sha512").update(contents).digest("base64");

const manifest = (fileName: string, hash = sha512(fileName)) => `version: 0.3.0
files:
  - url: ${fileName}
    sha512: ${hash}
    size: ${fileName.length}
    blockMapSize: 42
path: ${fileName}
sha512: ${hash}
releaseDate: '2026-12-12T00:00:00.000Z'
`;

const writeRelease = Effect.fn(function* (manifests: ReadonlyArray<keyof typeof BUILT>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "merge-release-update-manifests-" });
  for (const name of manifests) {
    yield* fs.writeFileString(path.join(dir, BUILT[name]), BUILT[name]);
    yield* fs.writeFileString(path.join(dir, name), manifest(BUILT[name]));
  }
  return dir;
});

const failureMessage = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (error instanceof Error ? error.message : String(error))),
  );

const ALL = Object.keys(BUILT) as ReadonlyArray<keyof typeof BUILT>;

it.layer(NodeServices.layer)("merge release update manifests", (it) => {
  it.effect("merges both architectures into latest-mac.yml and latest.yml", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* writeRelease(ALL);

      yield* mergeReleaseUpdateManifestFiles(dir);
      yield* verifyReleaseUpdateManifests(dir);

      const manifests = (yield* fs.readDirectory(dir)).filter((name) => name.endsWith(".yml"));
      assert.deepStrictEqual(manifests.toSorted(), [
        "latest-linux.yml",
        "latest-mac.yml",
        "latest.yml",
      ]);
      const mac = yield* fs.readFileString(path.join(dir, "latest-mac.yml"));
      const win = yield* fs.readFileString(path.join(dir, "latest.yml"));
      assert.equal((mac.match(/- url:/g) ?? []).length, 2);
      assert.include(mac, "yunoo-0.3.0-arm64.zip");
      assert.include(mac, "yunoo-0.3.0-x64.zip");
      assert.include(mac, "blockMapSize: 42");
      assert.equal((win.match(/- url:/g) ?? []).length, 2);
      assert.include(win, "yunoo-0.3.0-x64.exe");
      assert.include(win, "yunoo-0.3.0-arm64.exe");
    }),
  );

  it.effect("names the missing manifest", () =>
    Effect.gen(function* () {
      const dir = yield* writeRelease(ALL.filter((name) => name !== "latest-win-arm64.yml"));

      assert.equal(
        yield* failureMessage(mergeReleaseUpdateManifestFiles(dir)),
        "Manifestes de mise à jour incomplets : latest-win-arm64.yml",
      );
    }),
  );

  it.effect("refuses a manifest it does not know", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* writeRelease(ALL);
      yield* fs.writeFileString(path.join(dir, "beta-mac.yml"), manifest("beta.zip"));

      assert.equal(
        yield* failureMessage(mergeReleaseUpdateManifestFiles(dir)),
        "Manifestes de mise à jour inattendus : beta-mac.yml",
      );
    }),
  );

  it.effect("refuses an entry whose sha512 does not match its file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* writeRelease(ALL);
      yield* mergeReleaseUpdateManifestFiles(dir);
      const latest = path.join(dir, "latest.yml");
      const contents = yield* fs.readFileString(latest);
      yield* fs.writeFileString(
        latest,
        contents.replace(sha512("yunoo-0.3.0-arm64.exe"), sha512("tampered")),
      );

      assert.equal(
        yield* failureMessage(verifyReleaseUpdateManifests(dir)),
        "latest.yml : yunoo-0.3.0-arm64.exe absent ou sha512 différent",
      );
    }),
  );

  it.effect("refuses an entry whose file is missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* writeRelease(ALL);
      yield* mergeReleaseUpdateManifestFiles(dir);
      yield* fs.remove(path.join(dir, "yunoo-0.3.0-x86_64.AppImage"));

      assert.equal(
        yield* failureMessage(verifyReleaseUpdateManifests(dir)),
        "latest-linux.yml : yunoo-0.3.0-x86_64.AppImage absent ou sha512 différent",
      );
    }),
  );
});
