import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { LEGACY_DESKTOP_USER_DATA_DIRS } from "@yunoo/shared/legacyBrand";

import * as DesktopPreReadyFileSystem from "./DesktopPreReadyFileSystem.ts";
import { clearStaleGpuCaches, resolveUserDataPath } from "./DesktopUserData.ts";

const V1 = LEGACY_DESKTOP_USER_DATA_DIRS.v1Production;

it.effect.each([LEGACY_DESKTOP_USER_DATA_DIRS.v1Unnamed, V1])(
  "preserves Windows credential keys from %s without copying browser databases",
  (sourceName) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-profile-" });
      const source = path.join(directory, sourceName);
      const destination = path.join(directory, "yunoo");
      const state = '{"os_crypt":{"encrypted_key":"test-encrypted-key"}}';
      yield* fs.makeDirectory(path.join(directory, V1), { recursive: true });
      yield* fs.makeDirectory(path.join(source, "IndexedDB"), { recursive: true });
      yield* fs.writeFileString(path.join(source, "Local State"), state);
      yield* fs.writeFileString(path.join(source, "IndexedDB", "LOCK"), "V1 owns this database");
      yield* resolveUserDataPath({
        appDataDirectory: directory,
        isDevelopment: false,
        platform: "win32",
      });
      assert.equal(yield* fs.readFileString(path.join(destination, "Local State")), state);
      assert.equal(yield* fs.readFileString(path.join(source, "Local State")), state);
      assert.isFalse(yield* fs.exists(path.join(destination, "IndexedDB")));
      yield* fs.writeFileString(path.join(destination, "Local State"), "existing V2 state");
      yield* resolveUserDataPath({
        appDataDirectory: directory,
        isDevelopment: false,
        platform: "win32",
      });
      assert.equal(
        yield* fs.readFileString(path.join(destination, "Local State")),
        "existing V2 state",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "copies the profile from before the rename once, so the Local Storage import still finds it",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-renamed-profile-" });
      const renamed = path.join(directory, LEGACY_DESKTOP_USER_DATA_DIRS.production);
      const leveldb = path.join("Local Storage", "leveldb", "000003.log");
      yield* fs.makeDirectory(path.join(renamed, "Local Storage", "leveldb"), { recursive: true });
      yield* fs.makeDirectory(path.join(renamed, "GPUCache"), { recursive: true });
      yield* fs.writeFileString(path.join(renamed, leveldb), "origin keys");
      yield* fs.writeFileString(path.join(renamed, "SingletonLock"), "running app");
      // The same synchronous FileSystem the app resolves userData with before Electron is ready.
      const resolve = resolveUserDataPath({
        appDataDirectory: directory,
        isDevelopment: false,
        platform: "darwin",
      }).pipe(Effect.provide(DesktopPreReadyFileSystem.layer));

      const userData = yield* resolve;
      assert.equal(userData, path.join(directory, "yunoo"));
      assert.equal(yield* fs.readFileString(path.join(userData, leveldb)), "origin keys");
      assert.isFalse(yield* fs.exists(path.join(userData, "SingletonLock")));
      assert.isFalse(yield* fs.exists(path.join(userData, "GPUCache")));
      assert.equal(yield* fs.readFileString(path.join(renamed, leveldb)), "origin keys");

      yield* fs.writeFileString(path.join(renamed, leveldb), "written by the old app later");
      yield* resolve;
      assert.equal(yield* fs.readFileString(path.join(userData, leveldb)), "origin keys");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const gpuCacheDirectories = [
  "GPUCache",
  "GrShaderCache",
  "ShaderCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GPUPersistentCache",
];

it.effect.each([{ profile: "written by Electron 44.10.0", marker: "44.10.0" }])(
  "clears GPU caches $profile once when Electron 44.10.1 starts",
  ({ marker }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const userDataPath = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-v2-gpu-cache-" });
      for (const name of gpuCacheDirectories) {
        yield* fs.makeDirectory(path.join(userDataPath, name), { recursive: true });
        yield* fs.writeFileString(path.join(userDataPath, name, "data_0"), "44.10.0 shaders");
      }
      yield* fs.makeDirectory(path.join(userDataPath, "Local Storage"), { recursive: true });
      yield* fs.writeFileString(path.join(userDataPath, "Local Storage", "LOCK"), "profile");
      yield* fs.writeFileString(path.join(userDataPath, "Local State"), "profile");
      if (marker !== undefined) {
        yield* fs.writeFileString(path.join(userDataPath, "gpu-cache-electron-version"), marker);
      }

      yield* clearStaleGpuCaches({ userDataPath, electronVersion: "44.10.1" });

      const survivingCaches: Array<string> = [];
      for (const name of gpuCacheDirectories) {
        if (yield* fs.exists(path.join(userDataPath, name))) survivingCaches.push(name);
      }
      assert.deepStrictEqual(survivingCaches, []);
      assert.equal(
        yield* fs.readFileString(path.join(userDataPath, "Local Storage", "LOCK")),
        "profile",
      );
      assert.equal(yield* fs.readFileString(path.join(userDataPath, "Local State")), "profile");

      yield* fs.makeDirectory(path.join(userDataPath, "GPUCache"));
      yield* fs.writeFileString(path.join(userDataPath, "GPUCache", "data_0"), "44.10.1 shaders");
      yield* clearStaleGpuCaches({ userDataPath, electronVersion: "44.10.1" });
      assert.equal(
        yield* fs.readFileString(path.join(userDataPath, "GPUCache", "data_0")),
        "44.10.1 shaders",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
