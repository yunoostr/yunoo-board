import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { assert } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

const layer = ComposioKeyStore.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-composio-key-" })),
  Layer.provideMerge(NodeServices.layer),
);

/** Every file of the data directory that holds `key`. */
const filesWith = (key: string) =>
  Effect.gen(function* () {
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const found: Array<string> = [];
    for (const file of yield* fileSystem.readDirectory(baseDir, { recursive: true })) {
      const path = `${baseDir}/${file}`;
      if ((yield* fileSystem.stat(path)).type !== "File") continue;
      if ((yield* fileSystem.readFileString(path)).includes(key)) found.push(path);
    }
    return found;
  });

it.effect("keeps the key in one secret file only the owner reads", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.ComposioKeyStore;
    const fileSystem = yield* FileSystem.FileSystem;
    assert.isTrue(Option.isNone(yield* keys.read));
    yield* keys.write("fake-composio-key-1");
    yield* keys.write("fake-composio-key-2");
    assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key-2"));
    const [file, ...others] = yield* filesWith("fake-composio-key");
    assert.deepStrictEqual(others, []);
    if (HostProcess.Platform.defaultValue() !== "win32") {
      assert.strictEqual((yield* fileSystem.stat(file!)).mode & 0o077, 0);
    }
    yield* keys.remove;
    yield* keys.remove;
    assert.isTrue(Option.isNone(yield* keys.read));
    assert.deepStrictEqual(yield* filesWith("fake-composio-key"), []);
  }).pipe(Effect.provide(layer)),
);

it.effect("runs one operation at a time: a removal and a new key never cross", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.ComposioKeyStore;
    yield* Effect.all(
      [keys.write("fake-composio-key-1"), keys.remove, keys.write("fake-composio-key-2")],
      { concurrency: "unbounded" },
    );
    assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key-2"));
  }).pipe(Effect.provide(layer)),
);

it.effect("reads an empty key file as no key", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.ComposioKeyStore;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    yield* secrets.set("composio-api-key", new Uint8Array());
    assert.isTrue(Option.isNone(yield* keys.read));
  }).pipe(Effect.provide(layer)),
);
