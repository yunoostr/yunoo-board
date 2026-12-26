// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { WITHHELD } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { TestConsole } from "effect/testing";
import { vi } from "vite-plus/test";

import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopObservability from "./DesktopObservability.ts";
import * as DesktopSecretMask from "./DesktopSecretMask.ts";

const STORED = "planted-stored-9f27c1d4";
const ADDRESS = "planted-address-5a63e8b0";

const store = (stateDir: string, name: string, secret: string) => {
  const directory = NodePath.join(stateDir, "secrets");
  NodeFS.mkdirSync(directory, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(directory, `${name}.bin`), secret);
};

const databaseOf = (stateDir: string) => NodePath.join(stateDir, "statev2.sqlite");

/** The addresses a server of before kept: later columns and tables are not there yet. */
const writeAddress = (file: string, token: string) => {
  const database = new NodeSqlite.DatabaseSync(file);
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("CREATE TABLE IF NOT EXISTS workflow_hooks (hook_id TEXT, token TEXT)");
  database.prepare("INSERT INTO workflow_hooks VALUES ('hook', ?)").run(token);
  return database;
};

/** The app beside a server whose folder and database `prepare` leaves in `stateDir`. */
const withApp = <A, E>(
  prepare: (stateDir: string) => void,
  use: (
    stateDir: string,
  ) => Effect.Effect<
    A,
    E,
    DesktopSecretMask.DesktopSecretMask | DesktopObservability.DesktopBackendOutputLogFactory
  >,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-desktop-mask-" });
    const stateDir = NodePath.join(home, "userdata");
    NodeFS.mkdirSync(stateDir);
    prepare(stateDir);
    yield* use(stateDir).pipe(
      Effect.provide(
        DesktopObservability.layer.pipe(
          Layer.provideMerge(DesktopSecretMask.layer),
          Layer.provide(
            DesktopEnvironment.layer({
              dirname: "/repo/apps/desktop/dist-electron",
              homeDirectory: home,
              platform: "linux",
              processArch: "x64",
              appVersion: "1.2.3",
              appPath: "/repo",
              isPackaged: false,
              resourcesPath: "/repo/resources",
              runningUnderArm64Translation: false,
            }).pipe(Layer.provide(DesktopConfig.layerTest({ YUNOO_HOME: home }))),
          ),
        ),
      ),
      Effect.scoped,
    );
    const logs = NodePath.join(stateDir, "logs");
    return NodeFS.readdirSync(logs)
      .map((name) => NodeFS.readFileSync(NodePath.join(logs, name), "utf8"))
      .join("\n");
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeHttpClient.layerUndici,
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
      ),
    ),
  );

const bytes = (text: string) => new TextEncoder().encode(text);

it.effect("the app's own logs and traces withhold what the server holds", () =>
  Effect.gen(function* () {
    const logs = yield* withApp(
      (stateDir) => {
        store(stateDir, "first", STORED);
        writeAddress(databaseOf(stateDir), ADDRESS).close();
      },
      () =>
        Effect.logInfo(`opens ${STORED}`).pipe(
          Effect.annotateLogs({ address: `/api/hooks/hook/${ADDRESS}`, kept: "a plain word" }),
          Effect.withSpan("desktop-mask-test", { attributes: { held: STORED } }),
        ),
    );
    const shown = JSON.stringify(yield* TestConsole.logLines);
    for (const text of [logs, shown]) {
      assert.include(text, `opens ${WITHHELD}`);
      assert.include(text, "a plain word");
      assert.notInclude(text, "planted-");
    }
  }),
);

it.effect("a secret stored while the app runs is withheld from its next logs", () =>
  Effect.gen(function* () {
    const clock = vi.spyOn(performance, "now");
    yield* withApp(
      () => {},
      (stateDir) =>
        Effect.gen(function* () {
          const mask = yield* DesktopSecretMask.DesktopSecretMask;
          clock.mockReturnValue(10_000);
          assert.strictEqual(mask.text(STORED), STORED);
          store(stateDir, "later", STORED);
          clock.mockReturnValue(11_000);
          assert.strictEqual(mask.text(STORED), WITHHELD);
        }),
    ).pipe(Effect.ensuring(Effect.sync(() => clock.mockRestore())));
  }),
);

it.effect("a crashed server's output withholds a secret written in two times, and a new one", () =>
  Effect.gen(function* () {
    const logs = yield* withApp(
      () => {},
      (stateDir) =>
        Effect.gen(function* () {
          const factory = yield* DesktopObservability.DesktopBackendOutputLogFactory;
          const output = yield* factory.forInstance("primary");
          yield* output.beginSession({ details: "pid=1" });
          store(stateDir, "added", STORED);
          writeAddress(databaseOf(stateDir), ADDRESS).close();
          yield* output.writeOutputChunk("stdout", bytes(`first ${STORED.slice(0, 12)}`));
          yield* output.writeOutputChunk("stderr", bytes(`Error: at ${ADDRESS}\n`));
          yield* output.writeOutputChunk("stdout", bytes(`${STORED.slice(12)} second\n`));
          yield* output.writeOutputChunk("stdout", bytes(`last ${STORED.slice(0, 15)}`));
          yield* output.persistFailure({ details: "code=1" });
        }),
    );
    for (const kept of ["first ", " second", `Error: at ${WITHHELD}`, `last ${WITHHELD}`]) {
      assert.include(logs, kept);
    }
    assert.notInclude(logs, "planted-");
    assert.notInclude(logs, STORED.slice(12));
  }),
);

it.effect("an endless line is kept within its limit, and says no part of a secret", () =>
  Effect.gen(function* () {
    const logs = yield* withApp(
      (stateDir) => store(stateDir, "held", STORED),
      () =>
        Effect.gen(function* () {
          const factory = yield* DesktopObservability.DesktopBackendOutputLogFactory;
          const output = yield* factory.forInstance("primary");
          yield* output.beginSession({ details: "pid=1" });
          // The limit falls inside the secret: its end is the first that is left.
          const rest = "x".repeat(1024 * 1024 - 10);
          yield* output.writeOutputChunk("stdout", bytes(`${STORED}${rest}`));
          yield* output.persistFailure({ details: "code=1" });
        }),
    );
    assert.isAbove(logs.length, 1_000_000);
    assert.isBelow(logs.length, 1_100_000);
    assert.notInclude(logs, STORED.slice(-10));
  }),
);

it.effect("reading the server's database leaves its folder as it was", () =>
  Effect.gen(function* () {
    const files = (stateDir: string) =>
      NodeFS.readdirSync(stateDir).filter((name) => name.startsWith("statev2"));
    const mask = (stateDir: string, before: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const secretMask = yield* DesktopSecretMask.DesktopSecretMask;
        const [shown] = yield* secretMask.output(
          [{ streamName: "stdout", text: ADDRESS }],
          new Set(),
        );
        assert.deepStrictEqual(files(stateDir), before);
        return shown;
      });
    // Stopped, then killed while its last writes are only in the WAL.
    yield* withApp(
      (stateDir) => writeAddress(databaseOf(stateDir), ADDRESS).close(),
      (stateDir) =>
        Effect.map(mask(stateDir, ["statev2.sqlite"]), (shown) =>
          assert.strictEqual(shown, WITHHELD),
        ),
    );
    yield* withApp(
      (stateDir) => {
        const live = NodePath.join(NodePath.dirname(stateDir), "live.sqlite");
        const database = writeAddress(live, ADDRESS);
        for (const part of ["", "-wal", "-shm"]) {
          NodeFS.copyFileSync(`${live}${part}`, `${databaseOf(stateDir)}${part}`);
        }
        database.close();
      },
      (stateDir) =>
        Effect.map(
          mask(stateDir, ["statev2.sqlite", "statev2.sqlite-shm", "statev2.sqlite-wal"]),
          (shown) => assert.strictEqual(shown, WITHHELD),
        ),
    );
    // None yet: none is made.
    yield* withApp(
      () => {},
      (stateDir) => Effect.map(mask(stateDir, []), (shown) => assert.strictEqual(shown, ADDRESS)),
    );
  }),
);

/** A database whose last writes are beside it, without their index. */
const writeWalAlone = (stateDir: string) => {
  const live = NodePath.join(NodePath.dirname(stateDir), "live.sqlite");
  writeAddress(live, ADDRESS).close();
  const database = writeAddress(live, "planted-later-c1d4e8b0");
  for (const part of ["", "-wal"]) {
    NodeFS.copyFileSync(`${live}${part}`, `${databaseOf(stateDir)}${part}`);
  }
  database.close();
};

it.effect("the app's file says from the start that last writes cannot be read", () =>
  Effect.gen(function* () {
    const logs = yield* withApp(writeWalAlone, () => Effect.void);
    assert.strictEqual(logs.split("could not be read to mask them").length, 2);
  }),
);

it.effect("last writes that cannot be read are said, and what was written before is withheld", () =>
  Effect.gen(function* () {
    const logs = yield* withApp(writeWalAlone, (stateDir) =>
      Effect.gen(function* () {
        const mask = yield* DesktopSecretMask.DesktopSecretMask;
        const [shown] = yield* mask.output([{ streamName: "stdout", text: ADDRESS }], new Set());
        assert.strictEqual(shown, WITHHELD);
        assert.isFalse(NodeFS.existsSync(`${databaseOf(stateDir)}-shm`));
      }).pipe(Effect.withSpan("desktop-mask-wal-test")),
    );
    assert.include(logs, "could not be read to mask them");
  }),
);

it.effect("what ends the app is told without its secrets, or as it is with no mask", () =>
  Effect.gen(function* () {
    const mask = Layer.mock(DesktopSecretMask.DesktopSecretMask)({
      text: (text) => text.replaceAll(STORED, WITHHELD),
      warn: Effect.void,
    });
    const ended = Effect.fnUntraced(function* (
      masks: Layer.Layer<DesktopSecretMask.DesktopSecretMask>,
    ) {
      const started = yield* Deferred.make<void>();
      const running = yield* Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.ensuring(Effect.die(new Error(`stopped by ${STORED}`))),
        DesktopSecretMask.withheldFrom(masks),
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      yield* Fiber.interrupt(running);
      const exit = yield* Fiber.await(running);
      return exit._tag === "Failure" ? Cause.pretty(exit.cause) : "";
    });
    const shown = yield* ended(mask);
    assert.include(shown, `stopped by ${WITHHELD}`);
    assert.notInclude(shown, STORED);
    const unmasked = Layer.effect(DesktopSecretMask.DesktopSecretMask, Effect.die("no mask"));
    assert.include(yield* ended(unmasked), `stopped by ${STORED}`);
  }),
);

it.effect("a database that cannot be read is said, and what was known stays withheld", () =>
  Effect.gen(function* () {
    const logs = yield* withApp(
      (stateDir) => writeAddress(databaseOf(stateDir), ADDRESS).close(),
      (stateDir) =>
        Effect.gen(function* () {
          const mask = yield* DesktopSecretMask.DesktopSecretMask;
          NodeFS.writeFileSync(databaseOf(stateDir), "not a database".repeat(100));
          const [shown] = yield* mask.output([{ streamName: "stdout", text: ADDRESS }], new Set());
          assert.strictEqual(shown, WITHHELD);
        }).pipe(Effect.withSpan("desktop-mask-unread-test")),
    );
    assert.include(logs, "could not be read to mask them");
    assert.notInclude(logs, "not a database");
  }),
);
