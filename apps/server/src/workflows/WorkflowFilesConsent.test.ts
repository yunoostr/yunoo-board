import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { ManagedPolicyDocument } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { taskServerLayer } from "../scheduledTasks/testing/taskServer.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkflowFilesConsent from "./WorkflowFilesConsent.ts";
import * as WorkflowFilesConsentWrites from "./WorkflowFilesConsentWrites.ts";
import * as Workflows from "./Workflows.ts";

/** A yunoo home on disk, which servers start on one after another. */
const makeHome = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fileSystem.realPath(yield* fileSystem.makeTempDirectoryScoped());
  const settingsPath = path.join(home, "userdata", "settings.json");
  const workflows = path.join(home, "workflows");
  yield* fileSystem.makeDirectory(path.dirname(settingsPath), { recursive: true });
  yield* fileSystem.makeDirectory(workflows, { recursive: true });
  return {
    fileSystem,
    at: (name: string) => path.join(workflows, name),
    workflows,
    writeSettings: (text: string) => fileSystem.writeFileString(settingsPath, text),
    settingsText: fileSystem
      .readFileString(settingsPath)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("{}"))),
    /** What `use` finds on a server that starts, and is down again after it. */
    boot: <A, E>(
      use: Effect.Effect<
        A,
        E,
        | WorkflowFilesConsent.WorkflowFilesConsent
        | WorkflowFilesConsentWrites.WorkflowFilesConsentWrites
        | ServerSettings.ServerSettingsService
        | SqlClient.SqlClient
      >,
      { policy, env = {} }: { policy?: ManagedPolicyDocument; env?: Record<string, string> } = {},
    ) =>
      Effect.provide(
        Effect.scoped(use),
        WorkflowFilesConsentWrites.layer.pipe(
          Layer.provideMerge(WorkflowFilesConsent.layer),
          Layer.provideMerge(ServerSettings.layer),
          Layer.provide(ServerSecretStore.layer),
          Layer.provide(ManagedPolicy.layerTest(policy)),
          Layer.provideMerge(
            Layer.effectDiscard(runMigrations()).pipe(
              Layer.provideMerge(
                NodeSqliteClient.layer({ filename: path.join(home, "userdata", "state.sqlite") }),
              ),
            ),
          ),
          Layer.provide(ServerConfig.layerTest(home, home)),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
          Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
        ),
        { local: true },
      ),
  };
});

const isAllowed = Effect.flatMap(
  WorkflowFilesConsent.WorkflowFilesConsent,
  (consent) => consent.isAllowed,
);
const review = Effect.flatMap(
  WorkflowFilesConsent.WorkflowFilesConsent,
  (consent) => consent.review,
);
const allow = (digest: string | null) =>
  Effect.flatMap(WorkflowFilesConsentWrites.WorkflowFilesConsentWrites, (writes) =>
    writes.allow(digest ?? ""),
  );
/** What the page does: it shows the files, and the person allows what it shows. */
const readAndAllow = Effect.flatMap(review, ({ digest }) => allow(digest));
const stop = Effect.flatMap(
  WorkflowFilesConsentWrites.WorkflowFilesConsentWrites,
  (writes) => writes.stop,
);

const ON = '{ "workflowsEnabled": true }';

const scenario = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  test.pipe(Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)), Effect.scoped);

it.effect("takes over the setting of before once, and never again after it was stopped", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.writeSettings(ON);
      assert.isTrue(yield* home.boot(isAllowed));
      assert.isTrue(yield* home.boot(isAllowed));

      yield* home.boot(
        Effect.gen(function* () {
          yield* stop;
          assert.isFalse(yield* isAllowed);
        }),
      );
      // Put back in the file by whoever writes there, it lets nothing run.
      yield* home.writeSettings(ON);
      assert.isFalse(yield* home.boot(isAllowed));
      assert.isFalse(yield* home.boot(isAllowed));
    }),
  ),
);

it.effect("a home where workflows were never on is not turned on by its settings file later", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      assert.isFalse(yield* home.boot(isAllowed));
      yield* home.writeSettings(ON);
      assert.isFalse(yield* home.boot(isAllowed));
      // Nor while the server runs.
      yield* home.boot(
        Effect.gen(function* () {
          const settings = yield* ServerSettings.ServerSettingsService;
          yield* settings.updateSettings({ workflowsEnabled: true });
          yield* (yield* WorkflowFilesConsent.WorkflowFilesConsent).refresh;
          assert.isFalse(yield* isAllowed);
        }),
      );
    }),
  ),
);

it.effect("decides nothing on a settings file it cannot read, and takes it over once it can", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.writeSettings('{ "workflowsEnabled": tr');
      yield* home.boot(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          assert.isFalse(yield* isAllowed);
          assert.deepStrictEqual(yield* sql`SELECT * FROM workflow_files_consent`, []);
        }),
      );
      yield* home.writeSettings(ON);
      assert.isTrue(yield* home.boot(isAllowed));
    }),
  ),
);

it.effect("workflows an older version turned off stay off, however its setting reads later", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.writeSettings(ON);
      assert.isTrue(yield* home.boot(isAllowed));
      yield* home.writeSettings("{}");
      assert.isFalse(yield* home.boot(isAllowed));
      yield* home.writeSettings(ON);
      assert.isFalse(yield* home.boot(isAllowed));
    }),
  ),
);

it.effect("an older version finds workflows off, whether they were allowed here or stopped", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.boot(
        Effect.gen(function* () {
          assert.isTrue((yield* readAndAllow).isAllowed);
          assert.isTrue(yield* isAllowed);
        }),
      );
      assert.notInclude(yield* home.settingsText, "workflowsEnabled");
      assert.isTrue(yield* home.boot(isAllowed));

      // Left on by the setting of before, stopping them is what turns it off.
      const upgraded = yield* makeHome;
      yield* upgraded.writeSettings(ON);
      yield* upgraded.boot(stop);
      assert.notInclude(yield* upgraded.settingsText, "workflowsEnabled");
    }),
  ),
);

it.effect(
  "stops here even when the settings file cannot be changed, and says what did not work",
  () =>
    scenario(
      Effect.gen(function* () {
        const home = yield* makeHome;
        yield* home.writeSettings(ON);
        yield* home.boot(
          Effect.gen(function* () {
            assert.isTrue(yield* isAllowed);
            // Read before it broke: writing it now would lose what it holds.
            yield* home.writeSettings("{ broken");
            const failed = yield* Effect.flip(stop);
            assert.match(failed.message, /are stopped, but the settings file could not be changed/);
            assert.isFalse(yield* isAllowed);
          }),
        );
        yield* home.writeSettings(ON);
        assert.isFalse(yield* home.boot(isAllowed));
      }),
    ),
);

it.effect("keeps running what is allowed while its database takes no write", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.writeSettings(ON);
      yield* home.boot(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          for (const write of ["INSERT", "UPDATE"]) {
            yield* sql.unsafe(`
              CREATE TRIGGER no_${write} BEFORE ${write} ON workflow_files_consent
              BEGIN SELECT RAISE(ABORT, 'busy'); END
            `);
          }
          yield* (yield* WorkflowFilesConsent.WorkflowFilesConsent).refresh;
          assert.isTrue(yield* isAllowed);
        }),
      );
      assert.isTrue(yield* home.boot(isAllowed));
    }),
  ),
);

it.effect("shows every file as it is, and what it could not read", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      const { fileSystem, at } = home;
      yield* fileSystem.writeFileString(at("release.ts"), "export default 1;\n");
      yield* fileSystem.writeFileString(at("long.ts"), "x".repeat(150_000));
      yield* fileSystem.writeFileString(at("huge.ts"), "y".repeat(1_200_000));
      yield* fileSystem.writeFileString(at("notes.md"), "Not a workflow.");
      yield* fileSystem.makeDirectory(at("folder.ts"));
      yield* fileSystem.writeFileString(at("..elsewhere"), "linked");
      yield* fileSystem.symlink(at("..elsewhere"), at("linked.ts"));
      yield* fileSystem.symlink(at("nowhere"), at("broken.ts"));

      const shown = yield* home.boot(review);
      assert.deepInclude(shown, {
        isAllowed: false,
        offBy: null,
        directory: home.workflows,
        directoryLinksTo: null,
        single: false,
        unfinishedRuns: 0,
      });
      assert.deepStrictEqual(
        shown.files.map((file) => ({ ...file, source: file.source?.length ?? null })),
        [
          { name: "broken.ts", linksTo: at("nowhere"), source: null, isCut: false },
          { name: "folder.ts", linksTo: null, source: null, isCut: false },
          { name: "huge.ts", linksTo: null, source: 100_000, isCut: true },
          { name: "linked.ts", linksTo: at("..elsewhere"), source: 6, isCut: false },
          { name: "long.ts", linksTo: null, source: 100_000, isCut: true },
          { name: "release.ts", linksTo: null, source: 18, isCut: false },
        ],
      );
    }),
  ),
);

const changes: Record<
  string,
  (home: Effect.Success<typeof makeHome>) => Effect.Effect<void, PlatformError>
> = {
  "a file changed": ({ fileSystem, at }) => fileSystem.writeFileString(at("a.ts"), "other"),
  "a long file changed past what is shown": ({ fileSystem, at }) =>
    fileSystem.writeFileString(at("long.ts"), `${"x".repeat(150_000)}!`),
  "a file came": ({ fileSystem, at }) => fileSystem.writeFileString(at("b.ts"), ""),
  "a file went": ({ fileSystem, at }) => fileSystem.remove(at("a.ts")),
  "a link leads elsewhere": ({ fileSystem, at }) =>
    Effect.andThen(
      fileSystem.remove(at("link.ts")),
      fileSystem.symlink(at("two.txt"), at("link.ts")),
    ),
  "a file cannot be read any more": ({ fileSystem, at }) =>
    Effect.andThen(fileSystem.remove(at("a.ts")), fileSystem.makeDirectory(at("a.ts"))),
};

it.effect.each(Object.keys(changes))(
  "allows nothing when %s between what was read and the click",
  (what) =>
    scenario(
      Effect.gen(function* () {
        const home = yield* makeHome;
        const { fileSystem, at } = home;
        yield* fileSystem.writeFileString(at("a.ts"), "one");
        yield* fileSystem.writeFileString(at("long.ts"), "x".repeat(150_001));
        yield* fileSystem.writeFileString(at("one.txt"), "same");
        yield* fileSystem.writeFileString(at("two.txt"), "same");
        yield* fileSystem.symlink(at("one.txt"), at("link.ts"));
        yield* home.boot(
          Effect.gen(function* () {
            const read = yield* review;
            yield* changes[what]!(home);
            const answer = yield* allow(read.digest);
            assert.isFalse(answer.isAllowed);
            assert.notStrictEqual(answer.digest, read.digest);
            assert.isFalse(yield* isAllowed);
            // The answer is what to read next.
            assert.isTrue((yield* allow(answer.digest)).isAllowed);
          }),
        );
      }),
    ),
);

it.effect("a folder that cannot be listed is not shown as empty, and cannot be allowed", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.fileSystem.remove(home.workflows, { recursive: true });
      const missing = yield* home.boot(review);
      assert.isNotNull(missing.digest);
      yield* home.fileSystem.writeFileString(home.workflows, "a file in its place");
      yield* home.boot(
        Effect.gen(function* () {
          assert.isNull((yield* review).digest);
          assert.isFalse((yield* allow("")).isAllowed);
        }),
      );
    }),
  ),
);

it.effect("the consent is of one folder: a server pointed at another asks again", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.boot(readAndAllow);
      const elsewhere = {
        env: { YUNOO_WORKFLOWS: yield* home.fileSystem.makeTempDirectoryScoped() },
      };
      assert.isFalse(yield* home.boot(isAllowed, elsewhere));
      assert.isTrue(yield* home.boot(isAllowed));
      yield* home.boot(readAndAllow, elsewhere);
      assert.isTrue(yield* home.boot(isAllowed, elsewhere));
      assert.isFalse(yield* home.boot(isAllowed));
    }),
  ),
);

const locked = (value: boolean): { policy: ManagedPolicyDocument } => ({
  policy: {
    schemaVersion: 1,
    organization: "Example Corp",
    settings: { workflowsEnabled: { value, locked: true } },
  },
});

it.effect("an organization that locks workflows off stops them, and nobody can allow them", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.boot(readAndAllow);
      yield* home.boot(
        Effect.gen(function* () {
          assert.isFalse(yield* isAllowed);
          const answer = yield* readAndAllow;
          assert.deepInclude(answer, { isAllowed: false, offBy: "Example Corp" });
        }),
        locked(false),
      );
      // The person's own decision is theirs again once the policy goes.
      assert.isTrue(yield* home.boot(isAllowed));
    }),
  ),
);

it.effect("a person can stop workflows their organization turned on", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.boot(
        Effect.gen(function* () {
          assert.isTrue(yield* isAllowed);
          yield* stop;
          assert.isFalse(yield* isAllowed);
        }),
        locked(true),
      );
      assert.isFalse(yield* home.boot(isAllowed, locked(true)));
    }),
  ),
);

it.effect("counts the runs that would go on, and not those of automations", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.boot(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const run = (id: string, workflow: string, endedAt: string | null) => sql`
            INSERT INTO workflow_runs (
              run_id, workflow, version, engine_tag, idempotency_key, title, status,
              started_at, updated_at, ended_at
            ) VALUES (${id}, ${workflow}, 1, 't', ${id}, ${id}, 'waiting', '', '', ${endedAt})
          `;
          yield* run("a", "release", null);
          yield* run("b", "release", "2026-12-28T00:00:00.000Z");
          yield* run("c", "automation:one", null);
          assert.strictEqual((yield* review).unfinishedRuns, 1);
        }),
      );
    }),
  ),
);

it.effect("tells who follows it of each change", () =>
  scenario(
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.boot(
        Effect.gen(function* () {
          const { changes } = yield* WorkflowFilesConsent.WorkflowFilesConsent;
          const seen: Array<boolean> = [];
          yield* changes.pipe(
            Stream.take(3),
            Stream.runForEach((now) => {
              seen.push(now);
              return now ? stop : seen.length === 1 ? readAndAllow : Effect.void;
            }),
          );
          assert.deepStrictEqual(seen, [false, true, false]);
        }),
      );
    }),
  ),
);

it.effect(
  "runs no file until it is allowed, and what stops with it goes on once allowed again",
  () =>
    scenario(
      Effect.gen(function* () {
        const { fileSystem, at, workflows: folder } = yield* makeHome;
        // Its top level counts the times it was loaded, which runs it.
        yield* fileSystem.writeFileString(
          at("hold.ts"),
          `globalThis.yunooConsentLoads = (globalThis.yunooConsentLoads ?? 0) + 1;
yunoo.workflow("hold", { version: 1, payload: Schema.Struct({}), returns: Schema.String }, () =>
  Effect.map(yunoo.wait("go", { returns: Schema.String }), (said) => Option.getOrElse(said, () => "nobody")),
);
`,
        );
        const loads = () => (globalThis as { yunooConsentLoads?: number }).yunooConsentLoads ?? 0;
        yield* Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const start = workflows.start("hold", {}, { idempotencyKey: "h" });
          assert.strictEqual((yield* Effect.flip(start)).message, Workflows.OFF);
          const { digest } = yield* review;
          assert.strictEqual(loads(), 0);

          const until = (isOn: boolean) =>
            workflows
              .list()
              .pipe(Effect.isSuccess, Effect.repeat({ until: (answered) => answered === isOn }));
          yield* allow(digest);
          yield* until(true);
          assert.isAbove(loads(), 0);
          const { runId } = yield* start;
          yield* workflows.waitFor(runId, (run) => run.status === "waiting");

          yield* stop;
          yield* until(false);
          const signal = workflows.signal({ runId, wait: "go" }, "go on", { id: "s1" });
          assert.strictEqual((yield* Effect.flip(signal)).message, Workflows.OFF);
          assert.strictEqual((yield* review).unfinishedRuns, 1);

          yield* readAndAllow;
          yield* until(true);
          yield* signal;
          const freed = yield* workflows.waitFor(runId, (run) => run.status === "completed");
          assert.strictEqual(freed.result, "go on");
        }).pipe(
          Effect.provide(
            WorkflowFilesConsentWrites.layer.pipe(
              Layer.provideMerge(
                taskServerLayer(
                  { automationsEnabled: false },
                  () => false,
                  undefined,
                  WorkflowFilesConsent.layer,
                ),
              ),
              Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
              Layer.provide(Layer.mock(ThreadManagementService.ThreadManagementService)({})),
              Layer.provideMerge(
                Layer.effectDiscard(runMigrations()).pipe(
                  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
                ),
              ),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env: { YUNOO_WORKFLOWS: folder } })),
              ),
            ),
            { local: true },
          ),
          Effect.scoped,
          Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
        );
      }),
    ),
);
