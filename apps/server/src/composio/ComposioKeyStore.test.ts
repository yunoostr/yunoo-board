import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Another program writes the item, as a bot would.
import * as NodeChildProcess from "node:child_process";
import { assert } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ComposioKeyStore from "./ComposioKeyStore.ts";

// Writes to the keychain of whoever runs the tests: only when asked, with
// VITE_YUNOO_TEST_KEYCHAIN=1 (`vp test` passes VITE_ variables through).
const realKeychain =
  HostProcess.Platform.defaultValue() === "darwin" && process.env.VITE_YUNOO_TEST_KEYCHAIN === "1";

const services = (platform: NodeJS.Platform) =>
  ServerSecretStore.layer.pipe(
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-composio-key-" })),
    Layer.provideMerge(Layer.succeed(HostProcess.Platform, platform)),
    Layer.provideMerge(NodeServices.layer),
  );

/** A keychain whose answer the test sets: a status, a delay, or no answer at all. */
class FakeKeychain implements ComposioKeyStore.Keychain {
  items = new Map<string, string>();
  status = 0;
  silent = false;
  accounts: Array<string> = [];
  private answer<A>(value: () => A): Promise<A> {
    return this.silent ? new Promise(() => {}) : Promise.resolve(value());
  }
  read = (account: string) =>
    this.answer(() => {
      this.accounts.push(account);
      if (this.status !== 0) return this.status;
      return this.items.get(account) ?? -25300;
    });
  write = (account: string, key: string) =>
    this.answer(() => {
      if (this.status === 0) this.items.set(account, key);
      return this.status;
    });
  remove = (account: string) =>
    this.answer(() => {
      if (this.status !== 0) return this.status;
      return this.items.delete(account) ? 0 : -25300;
    });
}

const withStore = <A, E>(
  keychain: () => Promise<ComposioKeyStore.Keychain>,
  use: (
    store: ComposioKeyStore.ComposioKeyStore["Service"],
  ) => Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | ServerConfig.ServerConfig | ServerSecretStore.ServerSecretStore
  >,
) =>
  ComposioKeyStore.makeWith(keychain).pipe(Effect.flatMap(use), Effect.provide(services("darwin")));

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

it.effect("keeps the key in a file only the owner reads, off macOS", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.makeWith(() => Promise.reject(new Error("unused")));
    const fileSystem = yield* FileSystem.FileSystem;
    assert.strictEqual(yield* keys.keychain, "none");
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
  }).pipe(Effect.provide(services("linux"))),
);

it.effect("keeps the key in the keychain, under the data directory's real path", () => {
  const keychain = new FakeKeychain();
  return withStore(
    () => Promise.resolve(keychain),
    (keys) =>
      Effect.gen(function* () {
        const { baseDir } = yield* ServerConfig.ServerConfig;
        const real = yield* (yield* FileSystem.FileSystem).realPath(baseDir);
        yield* keys.write("fake-composio-key");
        assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key"));
        assert.deepStrictEqual([...keychain.items.keys()], [real]);
        assert.deepStrictEqual(yield* filesWith("fake-composio-key"), []);
        assert.strictEqual(yield* keys.keychain, "ready");
      }),
  );
});

it.effect("never blocks on a keychain that refuses Yunoo", () => {
  const keychain = new FakeKeychain();
  keychain.status = -25293;
  return withStore(
    () => Promise.resolve(keychain),
    (keys) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* keys.keychain, "denied");
        assert.isTrue(Option.isNone(yield* keys.read));
        // Pasted again: it goes to the file, and reads back from it.
        yield* keys.write("fake-composio-key");
        assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key"));
        yield* keys.remove;
        assert.isTrue(Option.isNone(yield* keys.read));
      }),
  );
});

it.effect("waits in the file while the keychain is locked, then moves into it", () => {
  const keychain = new FakeKeychain();
  keychain.status = -25308;
  return withStore(
    () => Promise.resolve(keychain),
    (keys) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* keys.keychain, "locked");
        yield* keys.write("fake-composio-key");
        assert.strictEqual((yield* filesWith("fake-composio-key")).length, 1);
        assert.strictEqual((yield* Effect.flip(keys.remove)).reason, "locked");
        yield* keys.write("fake-composio-key");

        keychain.status = 0;
        assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key"));
        assert.deepStrictEqual(yield* filesWith("fake-composio-key"), []);
        assert.strictEqual(keychain.items.size, 1);
      }),
  );
});

it.effect("falls back to the file when the keychain is silent or does not load", () =>
  Effect.gen(function* () {
    const silent = new FakeKeychain();
    silent.silent = true;
    yield* withStore(
      () => Promise.resolve(silent),
      (keys) =>
        Effect.gen(function* () {
          const writing = yield* keys.write("fake-composio-key").pipe(Effect.forkChild);
          yield* TestClock.adjust("5 seconds");
          yield* Fiber.join(writing);
          assert.strictEqual((yield* filesWith("fake-composio-key")).length, 1);
          const state = yield* keys.keychain.pipe(Effect.forkChild);
          yield* TestClock.adjust("5 seconds");
          assert.strictEqual(yield* Fiber.join(state), "unresponsive");
        }),
    );
    yield* withStore(
      () => Promise.reject(new Error("no native module")),
      (keys) =>
        Effect.gen(function* () {
          yield* keys.write("fake-composio-key");
          assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key"));
          assert.strictEqual(yield* keys.keychain, "unresponsive");
        }),
    );
  }),
);

it.effect("lets no read undo a removal", () => {
  const keychain = new FakeKeychain();
  return withStore(
    () => Promise.resolve(keychain),
    (keys) =>
      Effect.gen(function* () {
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        // A key left in the file: the next read moves it into the keychain.
        yield* secrets.set("composio-api-key", new TextEncoder().encode("fake-composio-key"));
        keychain.silent = true;
        const reading = yield* keys.read.pipe(Effect.forkChild);
        const removing = yield* keys.remove.pipe(Effect.ignore, Effect.forkChild);
        keychain.silent = false;
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(reading);
        yield* Fiber.join(removing);
        assert.isTrue(Option.isNone(yield* keys.read));
        assert.strictEqual(keychain.items.size, 0);
      }),
  );
});

it.effect.runIf(realKeychain)("keeps the key in the real keychain, refusing another program", () =>
  Effect.gen(function* () {
    const keys = yield* ComposioKeyStore.ComposioKeyStore;
    yield* Effect.addFinalizer(() => Effect.ignore(keys.remove));
    yield* keys.write("fake-composio-key-1");
    yield* keys.write("fake-composio-key-2");
    assert.deepStrictEqual(yield* keys.read, Option.some("fake-composio-key-2"));
    assert.deepStrictEqual(yield* filesWith("fake-composio-key"), []);
    yield* keys.remove;
    assert.isTrue(Option.isNone(yield* keys.read));

    const { baseDir } = yield* ServerConfig.ServerConfig;
    const account = yield* (yield* FileSystem.FileSystem).realPath(baseDir);
    const security = (...args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync("security", [...args, "-s", "Yunoo Composio", "-a", account]);
    yield* Effect.acquireRelease(
      Effect.sync(() => security("add-generic-password", "-w", "fake-composio-key")),
      () => Effect.sync(() => security("delete-generic-password")),
    );
    assert.strictEqual(yield* keys.keychain, "denied");
    assert.isTrue(Option.isNone(yield* keys.read));
  }).pipe(
    Effect.scoped,
    Effect.provide(ComposioKeyStore.layer.pipe(Layer.provideMerge(services("darwin")))),
  ),
);
