import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AutomationId, type ManagedPolicyDocument } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Automations from "./Automations.ts";
import { automationsLeaveLabs } from "./automationsLeaveLabs.ts";

/** A yunoo home on disk, with automations as Labs left them off. */
const makeHome = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fileSystem.realPath(yield* fileSystem.makeTempDirectoryScoped());
  const settingsPath = path.join(home, "userdata", "settings.json");
  yield* fileSystem.makeDirectory(path.dirname(settingsPath), { recursive: true });
  const sql = NodeSqliteClient.layer({ filename: path.join(home, "userdata", "state.sqlite") });
  yield* runMigrations().pipe(Effect.provide(sql));
  return {
    settingsPath,
    fileSystem,
    write: <A, E>(change: Effect.Effect<A, E, SqlClient.SqlClient>) => Effect.provide(change, sql),
    /** Whether automations are on, on a server that started, and what it says goes on with them. */
    boot: (policy?: ManagedPolicyDocument) =>
      Effect.gen(function* () {
        yield* automationsLeaveLabs;
        const { getSettings } = yield* ServerSettings.ServerSettingsService;
        const { held } = yield* Automations.Automations;
        return { isOn: (yield* getSettings).automationsEnabled, held: yield* held };
      }).pipe(
        Effect.provide(
          Automations.layer.pipe(
            Layer.provideMerge(ServerSettings.layer),
            Layer.provide(ServerSecretStore.layer),
            Layer.provideMerge(ManagedPolicy.layerTest(policy)),
            Layer.provideMerge(sql),
            Layer.provide(SecureRandom.layerWebCrypto),
            Layer.provideMerge(ServerConfig.layerTest(home, home)),
            Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
          ),
          { local: true },
        ),
      ),
  };
});

const scenario = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  test.pipe(Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)), Effect.scoped);

const NOW = "2026-12-28T00:00:00.000Z";
const automation = (id: string, on: { enabled: number; version: number | null }) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      INSERT INTO automations (
        automation_id, name, enabled, published_version, draft_json, draft_revision,
        draft_updated_at, created_at, updated_at
      ) VALUES (
        ${id}, ${`Named ${id}`}, ${on.enabled}, ${on.version}, '{}', 0, ${NOW}, ${NOW}, ${NOW}
      )
    `,
  );
const run = (id: string, workflow: string, endedAt: string | null, status = "waiting") =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      INSERT INTO workflow_runs (
        run_id, workflow, version, engine_tag, idempotency_key, title, status, started_at,
        updated_at, ended_at
      ) VALUES (
        ${id}, ${workflow}, 1, ${`${workflow}@1`}, ${id}, ${id}, ${status}, ${NOW}, ${NOW},
        ${endedAt}
      )
    `,
  );
const asTask = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      INSERT INTO automation_tasks (automation_id, task_id, created_by, creation_source)
      VALUES (${id}, ${`task-${id}`}, 'person', 'client')
    `,
  );

it.effect("turns automations on where that starts nothing, and they stay on", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      // A draft, one that is paused, a task that runs either way, and runs that are over.
      yield* home.write(
        Effect.all([
          automation("draft", { enabled: 1, version: null }),
          automation("paused", { enabled: 0, version: 1 }),
          automation("task", { enabled: 1, version: 1 }),
          asTask("task"),
          run("task-run", "automation:task", null),
          run("over", "automation:paused", NOW),
          run("code", "release", null),
        ]),
      );
      const { isOn, held } = yield* home.boot();
      assert.isTrue(isOn);
      assert.deepStrictEqual(held, {
        active: [],
        unfinishedRuns: 0,
        pausedRuns: 0,
        waitingStarts: 0,
        pausing: { active: 2, underWay: 0, waiting: 1 },
      });
      yield* home.write(automation("mine", { enabled: 1, version: 1 }));
      assert.isTrue((yield* home.boot()).isOn);
    }),
  ),
);

it.effect("leaves them off, start after start, while one is on, and says which", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.write(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* automation("mine", { enabled: 1, version: 2 });
          yield* sql`
            INSERT INTO automation_held_starts (
              automation_id, start_key, trigger_json, watched, held_at
            ) VALUES ('mine', 'a', '{}', '', ${NOW})
          `;
        }),
      );
      const stopped = {
        isOn: false,
        held: {
          active: [{ id: AutomationId.make("mine"), name: "Named mine" }],
          unfinishedRuns: 0,
          pausedRuns: 0,
          waitingStarts: 1,
          pausing: { active: 1, underWay: 0, waiting: 0 },
        },
      };
      assert.deepEqual(yield* home.boot(), stopped);
      assert.deepEqual(yield* home.boot(), stopped);
    }),
  ),
);

it.effect("leaves them off while a run of a paused one is unfinished", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.write(
        Effect.all([
          automation("paused", { enabled: 0, version: 1 }),
          run("waits", "automation:paused", null),
        ]),
      );
      const { isOn, held } = yield* home.boot();
      assert.isFalse(isOn);
      assert.strictEqual(held.unfinishedRuns, 1);
    }),
  ),
);

it.effect("leaves them off while a run that stopped before the end can be resumed", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.write(run("failed", "automation:gone", null, "paused"));
      const { isOn, held } = yield* home.boot();
      assert.isFalse(isOn);
      assert.deepEqual([held.unfinishedRuns, held.pausedRuns], [0, 1]);
    }),
  ),
);

it.effect("leaves them off where an organization does, and once it no longer does, not", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      const policy: ManagedPolicyDocument = {
        schemaVersion: 1,
        organization: "Acme",
        settings: { automationsEnabled: { value: false, locked: true } },
      };
      assert.isFalse((yield* home.boot(policy)).isOn);
      assert.isTrue((yield* home.boot()).isOn);
    }),
  ),
);

it.effect("writes nothing over a settings file it cannot read", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      const broken = '{ "automationsEnabled": tr';
      yield* home.fileSystem.writeFileString(home.settingsPath, broken);
      assert.isFalse((yield* home.boot()).isOn);
      assert.strictEqual(yield* home.fileSystem.readFileString(home.settingsPath), broken);
    }),
  ),
);
