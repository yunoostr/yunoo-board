// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as NodeWorkerThreads from "node:worker_threads";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { WITHHELD } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as SqlClient from "effect/sql/SqlClient";
import { vi } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as LogMask from "../observability/LogMask.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerOwnership from "../serverOwnership.ts";
import { migrationManifest, runMigrations } from "./Migrations.ts";
import * as SqlitePersistence from "./Sqlite.ts";

const workerData = vi.hoisted((): Array<unknown> => []);

vi.mock("node:worker_threads", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeWorkerThreads>();
  class RecordedWorker extends actual.Worker {
    constructor(...args: ConstructorParameters<typeof actual.Worker>) {
      super(...args);
      workerData.push(args[1]?.workerData);
    }
  }
  return { ...actual, Worker: RecordedWorker };
});

it.effect("upgrades an existing database on a read-write worker connection", () => {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-sqlite-upgrade-"));
  const dbPath = NodePath.join(tempDir, "state.sqlite");

  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA journal_mode = WAL;`;
      yield* runMigrations({ toMigrationInclusive: 81 });
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
    const startedBefore = workerData.length;

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
      `;
      assert.deepStrictEqual(
        rows.map((row) => [row.migration_id, row.name] as const),
        migrationManifest,
      );
    }).pipe(
      Effect.provide(
        SqlitePersistence.layerFromPath(dbPath).pipe(Layer.provide(NodeServices.layer)),
      ),
    );
    assert.deepInclude(workerData.slice(startedBefore), {
      filename: dbPath,
      readOnly: false,
      requireWal: false,
      allowExtension: false,
      prepareCacheSize: 200,
      settings: [],
    });
  }).pipe(
    Effect.ensuring(Effect.sync(() => NodeFS.rmSync(tempDir, { recursive: true, force: true }))),
  );
});

const ownYunooHome = Effect.fn(function* () {
  const { serverRuntimeStatePath } = yield* ServerConfig.ServerConfig;
  // An empty home, so no boot service installed on this machine is read.
  const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  yield* ServerOwnership.acquireServerOwnership(serverRuntimeStatePath).pipe(
    Effect.provide(ProcessRunner.layer),
    Effect.provideService(HostProcess.HomeDirectory, home),
    Effect.provideService(HostProcess.Environment, {}),
  );
});

const migrateTo = (toMigrationInclusive?: number) =>
  Effect.gen(function* () {
    const { dbPath } = yield* ServerConfig.ServerConfig;
    yield* runMigrations({ toMigrationInclusive }).pipe(
      Effect.provide(NodeSqliteClient.layer({ filename: dbPath })),
    );
  });

const latestRecordedMigrationId = Effect.gen(function* () {
  const { dbPath } = yield* ServerConfig.ServerConfig;
  const rows = yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{ readonly id: number }>`
      SELECT MAX(migration_id) AS id FROM effect_sql_migrations
    `;
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
  return rows[0]?.id;
});

const layerYunooHome = ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-sqlite-cli-" });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("layerCliConfig", (it) => {
  it.effect("does not migrate a yunoo home a running server owns", () =>
    Effect.gen(function* () {
      const recorded = Math.max(...migrationManifest.map(([id]) => id)) - 1;
      yield* migrateTo(recorded);
      yield* ownYunooHome();

      const opened = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerCliConfig),
        Effect.result,
      );

      assert.equal(yield* latestRecordedMigrationId, recorded);
      assert.equal(opened._tag, "Failure");
      if (opened._tag === "Failure") {
        assert.instanceOf(opened.failure, SqlitePersistence.ServerOwnsDatabaseError);
      }
    }).pipe(Effect.scoped, Effect.provide(layerYunooHome)),
  );

  it.effect("opens a current yunoo home while a running server owns it", () =>
    Effect.gen(function* () {
      yield* migrateTo();
      yield* ownYunooHome();

      yield* Effect.void.pipe(Effect.provide(SqlitePersistence.layerCliConfig));
    }).pipe(Effect.scoped, Effect.provide(layerYunooHome)),
  );
});

/** Opens the database at `dbPath` as the server does: how it ended, the mask then, its warnings. */
const opened = (dbPath: string) =>
  Effect.gen(function* () {
    const logs = yield* LogMask.LogMask;
    const warnings: Array<string> = [];
    const logger = Logger.make(({ logLevel, message }) => {
      if (logLevel === "Warn") warnings.push(JSON.stringify(message));
    });
    const exit = yield* Effect.void.pipe(
      Effect.provide(SqlitePersistence.layerFromPath(dbPath)),
      Effect.exit,
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
    );
    return { exit, text: logs.text, warnings };
  }).pipe(Effect.provide(LogMask.layer));

it.layer(NodeServices.layer)("the secrets of a database being opened", (it) => {
  const TOKEN = "planted-address-5a63e8b0";

  it.effect("are withheld before an older one is migrated, even when that fails", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem;
      const dbPath = `${yield* files.makeTempDirectoryScoped()}/state.sqlite`;
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA journal_mode = WAL;`;
        yield* runMigrations({ toMigrationInclusive: 57 });
        yield* sql`CREATE TABLE workflow_hooks (token TEXT)`;
        yield* sql`INSERT INTO workflow_hooks VALUES (${TOKEN})`;
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
      const { exit, text, warnings } = yield* opened(dbPath);
      assert.deepStrictEqual(warnings, []);
      assert.strictEqual(text(`start ${TOKEN}`), `start ${WITHHELD}`);
      if (exit._tag === "Success") return assert.fail("The migration did not fail.");
      // All was read: why it failed is told.
      assert.include(text(Cause.pretty(exit.cause)), "table workflow_hooks already exists");
    }).pipe(Effect.scoped),
  );

  it.effect("change nothing of how a missing or a damaged one opens", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem;
      const directory = yield* files.makeTempDirectoryScoped();
      const missing = yield* opened(`${directory}/new/state.sqlite`);
      assert.strictEqual(missing.exit._tag, "Success");
      assert.deepStrictEqual(missing.warnings, []);

      const damaged = `${directory}/damaged.sqlite`;
      yield* files.writeFileString(damaged, `not a database ${TOKEN}`.repeat(100));
      const { exit, text, warnings } = yield* opened(damaged);
      assert.strictEqual(warnings.length, 1);
      assert.include(warnings[0], "could not be read yet to mask them");
      assert.include(warnings[0], "SQLITE_NOTADB");
      assert.notInclude(warnings[0], "damaged");
      const alone = yield* Effect.void.pipe(
        Effect.provide(SqlitePersistence.layerFromPath(damaged)),
        Effect.exit,
      );
      assert.strictEqual(exit._tag, "Failure");
      assert.strictEqual(alone._tag, "Failure");
      if (exit._tag === "Success" || alone._tag === "Success") return;
      const said = (cause: Cause.Cause<{ readonly message: string }>) =>
        Cause.prettyErrors(cause).map(({ message }) => message);
      assert.deepStrictEqual(said(exit.cause), said(alone.cause));
      const [instructions = ""] = said(exit.cause);
      assert.include(instructions, "To recover, quit Yunoo");
      assert.strictEqual(text(instructions), instructions);
      assert.include(Cause.pretty(alone.cause), "file is not a database");
      assert.notInclude(text(Cause.pretty(exit.cause)), "file is not a database");
    }).pipe(Effect.scoped),
  );
});
