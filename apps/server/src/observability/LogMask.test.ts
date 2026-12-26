// @effect-diagnostics nodeBuiltinImport:off
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { WITHHELD } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import { redactCauseCredentials } from "@yunoo/shared/observability";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as LogMask from "./LogMask.ts";

const STORED = "planted-stored-9f27c1d4";
const ADDRESS = "planted-address-5a63e8b0";
const UNKNOWN = "planted-unknown-c1d4e8b0";

/** The lines logged by `program`. */
const linesOf = <E, R>(program: Effect.Effect<void, E, R>) => {
  const lines: Array<string> = [];
  return program.pipe(
    Effect.provide(
      Logger.layer([Logger.make(({ message }) => void lines.push(JSON.stringify(message)))], {
        mergeWithExisting: false,
      }),
    ),
    Effect.as(lines),
  );
};

const store = Effect.fnUntraced(function* (name: string, secret: string) {
  const { secretsDir } = yield* ServerConfig.ServerConfig;
  const files = yield* FileSystem.FileSystem;
  yield* files.makeDirectory(secretsDir, { recursive: true });
  yield* files.writeFileString((yield* Path.Path).join(secretsDir, `${name}.bin`), secret);
});

it.layer(NodeServices.layer)("the mask of a server that starts", (it) => {
  const layerHome = ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-log-mask-" });

  it.effect("knows the stored secrets from the first line, and says nothing when all is read", () =>
    Effect.gen(function* () {
      const none = yield* LogMask.makeServer;
      assert.strictEqual(none.text(STORED), STORED);
      assert.deepStrictEqual(yield* linesOf(none.warn), []);
      yield* store("held", STORED);
      const mask = yield* LogMask.makeServer;
      assert.strictEqual(mask.text(`a ${STORED} b`), `a ${WITHHELD} b`);
      assert.deepStrictEqual(yield* linesOf(mask.warn), []);
    }).pipe(Effect.provide(layerHome)),
  );

  it.effect("starts with the secrets it can read, and says once that some are missing", () =>
    Effect.gen(function* () {
      yield* store("held", STORED);
      const { secretsDir } = yield* ServerConfig.ServerConfig;
      const files = yield* FileSystem.FileSystem;
      yield* files.makeDirectory(`${secretsDir}/unreadable-one.bin`);
      const mask = yield* LogMask.makeServer;
      assert.strictEqual(mask.text(STORED), WITHHELD);
      const lines = yield* linesOf(mask.warn);
      assert.strictEqual(lines.length, 1);
      assert.include(lines[0], "could not be read");
      assert.notInclude(lines[0], "unreadable-one");
    }).pipe(Effect.provide(layerHome)),
  );

  it.effect("waits a second at most for a folder that does not answer", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem;
      const asked = yield* Deferred.make<void>();
      const starting = yield* LogMask.makeServer.pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...files,
          readDirectory: () => Effect.andThen(Deferred.succeed(asked, undefined), Effect.never),
        }),
        Effect.forkChild,
      );
      yield* Deferred.await(asked);
      yield* TestClock.adjust("1 second");
      const mask = yield* Fiber.join(starting);
      assert.strictEqual((yield* linesOf(mask.warn)).length, 1);
    }).pipe(Effect.provide(layerHome)),
  );

  it.effect("withholds what the database says until every secret is known", () =>
    Effect.gen(function* () {
      const mask = yield* LogMask.LogMask;
      const said = `near "${ADDRESS}": syntax error`;
      mask.databaseSaid(said);
      assert.strictEqual(mask.text(`failed: ${said}`), `failed: ${WITHHELD}`);
      mask.set((text) => text, false);
      assert.strictEqual(mask.text(`failed: ${said}`), `failed: ${WITHHELD}`);
      mask.set((text) => text.replaceAll(ADDRESS, WITHHELD), true);
      assert.strictEqual(mask.text(said), `near "${WITHHELD}": syntax error`);
    }).pipe(Effect.provide(LogMask.layer)),
  );

  it.effect(
    "withholds a whole sentence of the database, with a known secret in it or another",
    () =>
      Effect.gen(function* () {
        yield* store("held", STORED);
        const mask = yield* LogMask.makeServer;
        const longer = `bad row: ${STORED} / ${UNKNOWN}`;
        mask.databaseSaid("bad row");
        mask.databaseSaid(longer);
        assert.strictEqual(mask.text(`failed: ${longer}`), `failed: ${WITHHELD}`);
        // An error masked once already, for whoever asked, then logged.
        const answered = longer.replace(STORED, WITHHELD);
        assert.notInclude(mask.text(answered), UNKNOWN);
        mask.set((text) => text.replaceAll(ADDRESS, WITHHELD), false);
        const other = `no row: ${ADDRESS} / ${UNKNOWN}`;
        mask.databaseSaid(other);
        assert.strictEqual(mask.text(other), WITHHELD);
        assert.notInclude(mask.text(other.replace(ADDRESS, WITHHELD)), UNKNOWN);
      }).pipe(Effect.provide(layerHome)),
  );

  it.effect("withholds a sentence of the database however a log or a trace writes it", () =>
    Effect.gen(function* () {
      yield* store("held", STORED);
      const mask = yield* LogMask.makeServer;
      const said = `near "${STORED}" it's\n\tthe 'value' ?wsTicket=1 "${UNKNOWN}"\nin a row`;
      mask.databaseSaid(said);
      const error = new Error("The start failed", { cause: new Error(said) });
      const written = {
        json: JSON.stringify({ said }),
        twice: JSON.stringify(JSON.stringify({ said })),
        inspected: NodeUtil.inspect({ said }),
        nested: NodeUtil.inspect(error),
        cause: Cause.pretty(Cause.fail(error)),
      };
      for (const [name, text] of Object.entries(written)) {
        assert.include(text, UNKNOWN, name);
        assert.notInclude(mask.text(text), UNKNOWN, name);
        assert.include(mask.text(text), WITHHELD, name);
      }
      const logged = redactCauseCredentials(Cause.fail(error), mask.text);
      assert.notInclude(Cause.pretty(logged), UNKNOWN);
    }).pipe(Effect.provide(layerHome)),
  );

  it.effect("tells what the database says once the folder and the database are read", () =>
    Effect.gen(function* () {
      yield* store("held", STORED);
      const mask = yield* LogMask.makeServer;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE workflow_hooks (token TEXT)`;
      yield* sql`INSERT INTO workflow_hooks VALUES (${ADDRESS})`;
      const full = "database or disk is full";
      const said = `near "${ADDRESS}" and "${STORED}": syntax error`;
      mask.databaseSaid(full);
      mask.databaseSaid(said);
      assert.strictEqual(mask.text(full), WITHHELD);
      yield* mask.readDatabase(sql);
      assert.strictEqual(mask.text(full), full);
      assert.strictEqual(mask.text(said), `near "${WITHHELD}" and "${WITHHELD}": syntax error`);
      // Whoever reads the secrets again says since whether one is missing.
      mask.set((text) => text, false);
      assert.strictEqual(mask.text(full), WITHHELD);
    }).pipe(
      Effect.provide(Layer.merge(layerHome, NodeSqliteClient.layer({ filename: ":memory:" }))),
    ),
  );

  it.effect("a folder that cannot be read again leaves what was known, and says less", () =>
    Effect.gen(function* () {
      yield* store("held", STORED);
      const { secretsDir } = yield* ServerConfig.ServerConfig;
      const files = yield* FileSystem.FileSystem;
      const mask = yield* LogMask.makeServer;
      yield* mask.readDatabase(yield* SqlClient.SqlClient);
      const full = "database or disk is full";
      mask.databaseSaid(full);
      assert.strictEqual(mask.text(full), full);
      yield* files.remove(secretsDir, { recursive: true });
      yield* files.writeFileString(secretsDir, "no longer a folder");
      yield* mask.refresh;
      assert.strictEqual(mask.text(STORED), WITHHELD);
      assert.strictEqual(mask.text(full), WITHHELD);
    }).pipe(
      Effect.provide(Layer.merge(layerHome, NodeSqliteClient.layer({ filename: ":memory:" }))),
    ),
  );

  it.effect("withholds the secrets from what ends the server", () =>
    Effect.gen(function* () {
      const masked = LogMask.withheldFrom((text) => text.replaceAll(STORED, WITHHELD));
      const failed = yield* Effect.exit(masked(Effect.die(new Error(`no ${STORED}`))));
      const started = yield* Deferred.make<void>();
      const running = yield* Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.ensuring(Effect.die(new Error(`no ${STORED}`))),
        masked,
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      yield* Fiber.interrupt(running);
      for (const exit of [failed, yield* Fiber.await(running)]) {
        if (exit._tag === "Success") return assert.fail("It did not end on a failure.");
        assert.include(Cause.pretty(exit.cause), `no ${WITHHELD}`);
        assert.notInclude(Cause.pretty(exit.cause), STORED);
      }
    }),
  );

  it.effect("says that a database could not be read, without its words", () =>
    Effect.gen(function* () {
      const mask = yield* LogMask.LogMask;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE workflow_hooks (token TEXT)`;
      yield* sql`INSERT INTO workflow_hooks VALUES (${ADDRESS})`;
      assert.deepStrictEqual(yield* linesOf(mask.readDatabase(sql)), []);
      assert.strictEqual(mask.text(ADDRESS), WITHHELD);
      yield* sql`DROP TABLE workflow_hooks`;
      // Opens, but cannot be read: the table that holds its rows is missing.
      yield* sql`CREATE VIRTUAL TABLE workflow_hooks USING fts5(token, content='elsewhere')`;
      const lines = yield* linesOf(mask.readDatabase(sql));
      assert.strictEqual(lines.length, 1);
      assert.include(lines[0], "could not be read yet");
      assert.notInclude(lines[0], "elsewhere");
      // What was known stays so.
      assert.strictEqual(mask.text(ADDRESS), WITHHELD);
    }).pipe(
      Effect.provide(Layer.merge(LogMask.layer, NodeSqliteClient.layer({ filename: ":memory:" }))),
    ),
  );
});
