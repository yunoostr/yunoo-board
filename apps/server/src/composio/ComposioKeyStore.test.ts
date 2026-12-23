import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Another program writes the item, as a bot would.
import * as NodeChildProcess from "node:child_process";
import { assert } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

const onMac = HostProcess.Platform.defaultValue() === "darwin";

const store = (platform: NodeJS.Platform) =>
  ComposioKeyStore.layer.pipe(
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-composio-key-" })),
    Layer.provide(Layer.succeed(HostProcess.Platform, platform)),
    Layer.provideMerge(NodeServices.layer),
  );

/** Every file of the data directory that holds the key. */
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

it.effect("keeps the key in a file only the owner reads, without a keychain", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.ComposioKeyStore;
    const fileSystem = yield* FileSystem.FileSystem;
    assert.isTrue(Option.isNone(yield* keys.read));
    yield* keys.write("fake-composio-key-1");
    yield* keys.write("fake-composio-key-2");
    assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key-2"));

    const [file, ...others] = yield* filesWith("fake-composio-key-2");
    assert.deepStrictEqual(others, []);
    if (HostProcess.Platform.defaultValue() !== "win32") {
      assert.strictEqual((yield* fileSystem.stat(file!)).mode & 0o077, 0);
    }

    yield* keys.remove;
    yield* keys.remove;
    assert.isTrue(Option.isNone(yield* keys.read));
    assert.deepStrictEqual(yield* filesWith("fake-composio-key"), []);
  }).pipe(Effect.provide(store("linux"))),
);

it.effect.runIf(onMac)("keeps the key in the keychain and nowhere in the data directory", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.ComposioKeyStore;
    yield* Effect.addFinalizer(() => Effect.ignore(keys.remove));

    assert.isTrue(Option.isNone(yield* keys.read));
    yield* keys.write("fake-composio-key-1");
    yield* keys.write("fake-composio-key-2");
    assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key-2"));
    assert.deepStrictEqual(yield* filesWith("fake-composio-key"), []);

    yield* keys.remove;
    yield* keys.remove;
    assert.isTrue(Option.isNone(yield* keys.read));
  }).pipe(Effect.scoped, Effect.provide(store("darwin"))),
);

it.effect.runIf(onMac)("moves a key the keychain could not take into it, leaving no copy", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.ComposioKeyStore;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    yield* Effect.addFinalizer(() => Effect.ignore(keys.remove));
    // What a write leaves while the keychain is locked.
    yield* secrets.set("composio-api-key", new TextEncoder().encode("fake-composio-key-3"));

    assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key-3"));
    assert.deepStrictEqual(yield* filesWith("fake-composio-key"), []);
    assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key-3"));
  }).pipe(Effect.scoped, Effect.provide(store("darwin"))),
);

it.effect.runIf(onMac)("refuses, without a prompt, an item another program wrote", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.ComposioKeyStore;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const security = (...args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync("security", [...args, "-s", "Yunoo Composio", "-a", baseDir]);
    yield* Effect.acquireRelease(
      Effect.sync(() => security("add-generic-password", "-w", "fake-composio-key")),
      () => Effect.sync(() => security("delete-generic-password")),
    );
    const error = yield* Effect.flip(keys.read);
    assert.strictEqual(error.reason, "denied");
  }).pipe(Effect.scoped, Effect.provide(store("darwin"))),
);
