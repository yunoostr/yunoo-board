import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AutomationStorageError, WORKFLOW_RUN_CUT_OFF } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { runMigrations } from "../persistence/Migrations.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import { Issue, unavailable, WorkflowForge } from "./WorkflowForge.ts";
import * as WorkflowRuntime from "./WorkflowRuntime.ts";
import { every, Tick } from "./triggers.ts";
import { workflow, type WorkflowDefinition } from "./workflow.ts";
import { ask } from "./workflowAgent.ts";
import * as Workflows from "./Workflows.ts";
import * as WorkflowStore from "./WorkflowStore.ts";

/** What the workflow files of these tests count, as they run in this process. */
const counts = globalThis as typeof globalThis & {
  unknownVersions: { before: number; after: number; isSlow: boolean; failsLeft: number };
};
const STEP = (name: "before" | "after") =>
  `yield* yunoo.step("${name}", { returns: Schema.Number }, Effect.suspend(() => {
    const counts = globalThis.unknownVersions;
    counts.${name} += 1;
    return Effect.as(counts.isSlow ? Effect.sleep("1 hour") : Effect.void, counts.${name});
  }));`;
/** Does a step, then `middle`, then another step. */
const file = (middle: string, name = "ship", version = 1) =>
  `yunoo.workflow("${name}", { version: ${version}, payload: Schema.Struct({}), returns: Schema.String }, () => Effect.gen(function* () {
  ${STEP("before")}
  ${middle};
  ${STEP("after")}
  return "done";
}));
`;
const ASKS = file(`yield* yunoo.ask("ok", { title: "Ship it?", choices: ["yes", "no"] })`);
const ASKS_FOR_3_MINUTES = file(
  `yield* yunoo.ask("ok", { title: "Ship it?", choices: ["yes", "no"], timeout: "3 minutes" })`,
);
const SLEEPS = file(`yield* yunoo.sleep("nap", "3 minutes")`);
/** Fails `failsLeft` times, and is tried again after each of `resumeAfter`. */
const fails = (name: string, resumeAfter: ReadonlyArray<string>, beside = "Effect.void") =>
  `yunoo.workflow("${name}", { version: 1, payload: Schema.Struct({}), returns: Schema.String, resumeAfter: ${JSON.stringify(resumeAfter)} }, () => Effect.gen(function* () {
  yield* Effect.all([${beside}, yunoo.step("try", { returns: Schema.Number }, Effect.suspend(() => {
    const counts = globalThis.unknownVersions;
    return Effect.andThen(Effect.sleep("5 seconds"), counts.failsLeft-- > 0 ? Effect.fail(new Error("not yet")) : Effect.succeed(1));
  }))], { concurrency: "unbounded" });
  return "done";
}));
`;
const HOLD = `yunoo.workflow("hold", { version: 1, payload: Schema.Struct({}), returns: Schema.String }, () =>
  Effect.map(yunoo.wait("go", { returns: Schema.String }), (said) => Option.getOrElse(said, () => "nobody")),
);
`;
const beside = workflow(
  "beside",
  { version: 1, payload: Schema.Struct({}), returns: Schema.String },
  () => Effect.as(ask("ok", { title: "Ship it?", choices: ["yes", "no"] }), "done"),
);
const besideHourly = workflow(
  "beside hourly",
  { version: 1, payload: Tick, triggers: [every("1 hour")] },
  () => Effect.void,
);

/** Lets the test's clock run for as long as `effect` does. */
const ticking = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(effect, Effect.forever(TestClock.adjust("1 second")));

/** A server on a folder and a database that stay from one start to the next. */
const makeHome = Effect.gen(function* () {
  counts.unknownVersions = { before: 0, after: 0, isSlow: false, failsLeft: 0 };
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-unknown-versions-" });
  const directory = path.join(home, "workflows");
  const at = (name: string) => path.join(directory, name);
  yield* fileSystem.makeDirectory(directory);
  yield* fileSystem.writeFileString(at("hold.ts"), HOLD);
  const database = Layer.succeedContext(
    yield* Layer.build(NodeSqliteClient.layer({ filename: path.join(home, "state.sqlite") })),
  );
  yield* Effect.provide(runMigrations(), database);
  const sql = Context.get(yield* Layer.build(database), SqlClient.SqlClient);
  const mode = { files: true, unreadable: false, unlisted: false, pausesRefused: 0, marksLost: 0 };
  const automations: Array<WorkflowDefinition> = [beside];
  const published = yield* PubSub.unbounded<void>();
  const issues: Array<Issue> = [];
  const forge = WorkflowForge.of({
    ...unavailable,
    issues: { ...unavailable.issues, list: () => Effect.sync(() => [...issues]) },
  });
  /**
   * Whose disk is full for the next `pausesRefused` pauses, and whose marks cannot be read by the
   * next `marksLost` engines, though the disk is well.
   */
  const store = Layer.effect(
    WorkflowStore.WorkflowStore,
    Effect.map(WorkflowStore.WorkflowStore, (service) =>
      WorkflowStore.WorkflowStore.of({
        ...service,
        triggerIds: Effect.suspend(() =>
          mode.marksLost-- > 0 ? Effect.die(new Error("no marks")) : service.triggerIds,
        ),
        runPaused: (...input) =>
          Effect.suspend(() =>
            mode.pausesRefused-- > 0
              ? Effect.die(Object.assign(new Error("full"), { errcode: 13 }))
              : service.runPaused(...input),
          ),
      }),
    ),
  ).pipe(Layer.provide(WorkflowStore.layer));
  const folder = FileSystem.FileSystem.of({
    ...fileSystem,
    readDirectory: (path, options) =>
      mode.unlisted && path === directory
        ? Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "readDirectory",
            }),
          )
        : fileSystem.readDirectory(path, options),
  });
  const make = Effect.suspend(() =>
    WorkflowRuntime.make(
      Effect.succeed((definitions) =>
        WorkflowEngine.layer(definitions, store).pipe(
          Layer.provide(Layer.succeed(WorkflowForge, forge)),
          Layer.provide(Layer.mock(WorkflowAgents)({})),
          Layer.provide(database),
          Layer.provide(NodeCrypto.layer),
        ),
      ),
      directory,
      Effect.succeed(true),
      {
        files: mode.files,
        changes: Stream.fromPubSub(published),
        owns: (name) => name.startsWith("beside"),
        definitions: () =>
          Effect.suspend(() =>
            mode.unreadable
              ? Effect.fail(new AutomationStorageError({ operation: "read", cause: "away" }))
              : Effect.succeed([...automations]),
          ),
      },
    ).pipe(Effect.provideService(FileSystem.FileSystem, folder)),
  );
  const isUp = Effect.flatMap(Workflows.Workflows, (workflows) => workflows.unfinished);
  return {
    fileSystem,
    at,
    directory,
    mode,
    automations,
    published,
    /** The workflows with a mark of what they started last. */
    marks: Effect.map(
      sql<{ trigger_id: string }>`SELECT trigger_id FROM workflow_triggers ORDER BY 1`.pipe(
        Effect.orDie,
      ),
      (rows) => rows.map((row) => row.trigger_id.split("/")[0]),
    ),
    issues,
    make,
    sql,
    /** What `use` finds on a server that starts, and is down again after it. */
    boot: <A, E>(
      use: Effect.Effect<A, E, Workflows.Workflows | WorkflowRuntime.WorkflowDefinitions>,
    ) =>
      Effect.andThen(isUp, use).pipe(
        Effect.provide(Layer.effectContext(make)),
        Effect.scoped,
        ticking,
      ),
    /** The engine as it was before it knew the versions of its runs, until it ends them. */
    bootBefore: Effect.sleep("400 seconds").pipe(
      Effect.provide(
        ClusterWorkflowEngine.layer.pipe(
          Layer.provideMerge(SingleRunner.layer({ runnerStorage: "memory" })),
          Layer.provide(Layer.merge(database, NodeCrypto.layer)),
          Layer.provide(Layer.succeed(SqlClient.SafeIntegers, true)),
        ),
      ),
      Effect.scoped,
      Effect.orDie,
      ticking,
    ),
  };
});
type Home = Effect.Success<typeof makeHome>;

const get = (runId: string) =>
  Effect.flatMap(Workflows.Workflows, (workflows) => workflows.get(runId));
const answer = (runId: string, choice = "yes") =>
  Effect.flatMap(Workflows.Workflows, (workflows) => workflows.answer(runId, "ok", { choice }));
/** The same answer, from what does not ask first whether the run can go on. */
const signalled = (runId: string) =>
  Effect.flatMap(Workflows.Workflows, (workflows) =>
    workflows.signal({ runId, wait: "ok" }, { choice: "yes" }, { id: "s" }),
  );
const ends = (runId: string) =>
  Effect.flatMap(Workflows.Workflows, (workflows) =>
    workflows.waitFor(runId, (run) => run.endedAt !== null).pipe(Effect.timeout("3 minutes")),
  );
/** Starts the workflow of `ship.ts` on a server that stops as soon as it waits, or a bit later. */
const begun = Effect.fn("begun")(function* (
  { boot, fileSystem, at }: Home,
  source = ASKS,
  { settles = true }: { readonly settles?: boolean } = {},
) {
  yield* fileSystem.writeFileString(at("ship.ts"), source);
  return yield* boot(
    Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const { runId } = yield* workflows.start("ship", {}, { idempotencyKey: "a" });
      if (counts.unknownVersions.isSlow) yield* Effect.sleep("10 seconds");
      else yield* workflows.waitFor(runId, (run) => run.status === "waiting");
      if (settles) yield* Effect.sleep("5 seconds");
      return runId;
    }),
  );
});
const repaired = ({ fileSystem, at }: Home, source = ASKS) =>
  Effect.gen(function* () {
    const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
    yield* fileSystem.remove(at("ship.ts"), { force: true });
    assert.deepStrictEqual((yield* definitions.save("ship.ts", source)).problems, []);
  });

const outages: Readonly<
  Record<string, (home: Home) => Effect.Effect<void, PlatformError.PlatformError>>
> = {
  "does not load": ({ fileSystem, at }) => fileSystem.writeFileString(at("ship.ts"), "];"),
  "is empty": ({ fileSystem, at }) => fileSystem.writeFileString(at("ship.ts"), ""),
  "is gone": ({ fileSystem, at }) => fileSystem.remove(at("ship.ts")),
  "names its workflow otherwise": ({ fileSystem, at }) =>
    fileSystem.writeFileString(at("ship.ts"), ASKS.replace('"ship"', '"shipped"')),
  "is on another version": ({ fileSystem, at }) =>
    fileSystem.writeFileString(at("ship.ts"), ASKS.replace("version: 1", "version: 2")),
  "is the only one, and does not load": ({ fileSystem, at }) =>
    Effect.andThen(
      fileSystem.remove(at("hold.ts")),
      fileSystem.writeFileString(at("ship.ts"), "];"),
    ),
};

it.effect.each(
  Object.keys(outages).flatMap((how) => [
    [how, "20 seconds", "falling asleep"] as const,
    [how, "10 minutes", "falling asleep"] as const,
    [how, "10 minutes", "asleep"] as const,
  ]),
)(
  "a run goes on when its file %s for %s, the server having stopped with it %s",
  ([how, long, at]) =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const runId = yield* begun(home, ASKS, { settles: at === "asleep" });
      yield* outages[how]!(home);
      yield* home.boot(
        Effect.gen(function* () {
          yield* Effect.sleep(long);
          const { run } = yield* get(runId);
          assert.deepStrictEqual([run.status, run.retired], ["waiting", true]);
          yield* repaired(home);
          yield* Effect.sleep("1 minute");
          assert.strictEqual((yield* get(runId)).run.retired, false);
          assert.strictEqual(counts.unknownVersions.after, 0, "it went on without its answer");
          yield* answer(runId);
          assert.strictEqual((yield* ends(runId)).status, "completed");
        }),
      );
      assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("what is sent as the version is away, over several starts, is acted on once", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home);
    yield* outages["does not load"]!(home);
    yield* home.boot(Effect.andThen(signalled(runId), Effect.sleep("2 minutes")));
    yield* home.boot(Effect.sleep("2 minutes"));
    yield* home.boot(Effect.sleep("20 seconds"));
    assert.strictEqual(counts.unknownVersions.after, 0);
    yield* home.boot(Effect.andThen(repaired(home), ends(runId)));
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a step the server stopped in goes on after an outage as after a normal start", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    counts.unknownVersions.isSlow = true;
    const runId = yield* begun(home);
    counts.unknownVersions.isSlow = false;
    yield* outages["does not load"]!(home);
    yield* home.boot(
      Effect.gen(function* () {
        yield* Effect.sleep("10 minutes");
        assert.strictEqual(counts.unknownVersions.before, 1);
        yield* repaired(home);
        yield* Effect.sleep("1 minute");
        yield* answer(runId);
        yield* ends(runId);
      }),
    );
    // Cut in the middle, the step is done again, as on any start.
    assert.deepInclude(counts.unknownVersions, { before: 2, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a file that breaks and is repaired again and again resumes its run once", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home, ASKS, { settles: false });
    for (let time = 0; time < 3; time++) {
      yield* outages["does not load"]!(home);
      yield* home.boot(
        Effect.gen(function* () {
          yield* Effect.sleep("2 minutes");
          yield* repaired(home);
          yield* Effect.sleep("20 seconds");
          // On a server that has it, a broken file leaves its last good version at work.
          yield* outages["does not load"]!(home);
          yield* Effect.sleep("2 minutes");
          yield* repaired(home);
          yield* Effect.sleep("20 seconds");
          if (time < 2) return;
          yield* answer(runId);
          yield* ends(runId);
          yield* outages["does not load"]!(home);
          yield* repaired(home);
          yield* Effect.sleep("2 minutes");
        }),
      );
    }
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a run stopped during the outage does not start again once its file is repaired", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home, ASKS, { settles: false });
    yield* outages["does not load"]!(home);
    yield* home.boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        yield* signalled(runId);
        yield* Effect.sleep("2 minutes");
        assert.isTrue(yield* workflows.cancel(runId, "enough"));
        yield* repaired(home);
        yield* Effect.sleep("5 minutes");
        assert.strictEqual((yield* get(runId)).run.status, "cancelled");
      }),
    );
    yield* home.boot(Effect.sleep("5 minutes"));
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 0 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each([
  ["a time limit", ASKS_FOR_3_MINUTES],
  ["a sleep", SLEEPS],
] as const)("%s that ends during the outage is taken in at the repair, once", ([, source]) =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home, source);
    yield* outages["does not load"]!(home);
    yield* home.boot(
      Effect.gen(function* () {
        yield* Effect.sleep("10 minutes");
        assert.isNull((yield* get(runId)).run.endedAt);
        assert.strictEqual(counts.unknownVersions.after, 0);
        yield* repaired(home, source);
        assert.strictEqual((yield* ends(runId)).status, "completed");
      }),
    );
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("runs wait while the files are not allowed, taken back as the engine runs", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    yield* home.fileSystem.writeFileString(home.at("ship.ts"), ASKS);
    yield* Effect.gen(function* () {
      const { turn, context } = yield* WorkflowRuntime.gate(home.make, home.directory);
      // As `WorkflowRuntime.layer` does when the consent changes: automations keep an engine up.
      const allow = Effect.fnUntraced(function* (files: boolean) {
        yield* turn(false);
        home.mode.files = files;
        yield* turn(true);
      });
      yield* turn(true);
      yield* Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* workflows.start("ship", {}, { idempotencyKey: "a" });
        yield* workflows.waitFor(runId, (run) => run.status === "waiting");
        yield* allow(false);
        yield* Effect.sleep("10 minutes");
        assert.isTrue((yield* get(runId)).run.retired);
        assert.strictEqual(counts.unknownVersions.after, 0);
        yield* allow(true);
        yield* Effect.sleep("20 seconds");
        yield* answer(runId);
        yield* ends(runId);
      }).pipe(Effect.provideContext(context));
    }).pipe(ticking);
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("runs of automations wait while the automations cannot be read", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* home.boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* workflows.start("beside", {}, { idempotencyKey: "a" });
        yield* workflows.waitFor(runId, (run) => run.status === "waiting");
        return runId;
      }),
    );
    home.mode.unreadable = true;
    yield* home.boot(
      Effect.gen(function* () {
        yield* signalled(runId);
        yield* Effect.sleep("10 minutes");
        assert.isNull((yield* get(runId)).run.endedAt);
        home.mode.unreadable = false;
        assert.strictEqual((yield* ends(runId)).status, "completed");
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** What the server says of an answer it did not take, its question open as before. */
const heldBack = Effect.fn("heldBack")(function* (runId: string) {
  const workflows = yield* Workflows.Workflows;
  const held = yield* Effect.flip(answer(runId));
  // As the command line answers.
  const typed = yield* Effect.flip(
    workflows.signal({ runId, wait: "ok" }, { choice: "yes" }, { id: "typed", refusesLate: true }),
  );
  assert.deepStrictEqual(typed, held);
  assert.deepStrictEqual(
    (yield* get(runId)).questions.map((question) => question.name),
    ["ok"],
  );
  return held._tag === "WorkflowAnswerHeldError" ? held.isLoading : held._tag;
});

it.effect("an answer is refused while the run cannot go on, and taken once it can", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home, ASKS, { settles: false });
    yield* outages["does not load"]!(home);
    yield* home.boot(
      Effect.gen(function* () {
        assert.strictEqual(yield* heldBack(runId), false);
        yield* Effect.sleep("10 minutes");
        assert.strictEqual(yield* heldBack(runId), false);
        yield* repaired(home);
        yield* Effect.sleep("5 minutes");
        assert.strictEqual(counts.unknownVersions.after, 0, "a refused answer was acted on");
        yield* answer(runId);
        yield* ends(runId);
        // Over, it says so, whatever became of its file.
        assert.strictEqual((yield* Effect.flip(answer(runId, "no")))._tag, "WorkflowInputError");
      }),
    );
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["ship", "beside"] as const)(
  "an answer to %s is only too soon while what it follows could not be read yet",
  (name) =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.fileSystem.writeFileString(home.at("ship.ts"), ASKS);
      const runId = yield* home.boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const { runId } = yield* workflows.start(name, {}, { idempotencyKey: "a" });
          yield* workflows.waitFor(runId, (run) => run.status === "waiting");
          return runId;
        }),
      );
      Object.assign(home.mode, name === "ship" ? { unlisted: true } : { unreadable: true });
      yield* home.boot(
        Effect.gen(function* () {
          assert.strictEqual(yield* heldBack(runId), true);
          Object.assign(home.mode, { unlisted: false, unreadable: false });
          // Not for a time: the files are read again, which takes a slow machine longer.
          yield* answer(runId).pipe(
            Effect.retry({
              while: (error) => error._tag === "WorkflowAnswerHeldError",
              schedule: Schedule.spaced("1 second"),
            }),
            Effect.timeout("1 hour"),
          );
          yield* ends(runId);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("an answer given as the server starts waits for the engine, and is taken", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home, ASKS, { settles: false });
    // Nothing is waited for first, unlike `boot`.
    yield* Effect.andThen(answer(runId), ends(runId)).pipe(
      Effect.provide(Layer.effectContext(home.make)),
      Effect.scoped,
      ticking,
    );
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("the workflows are no more said to be stopped once a change goes in beside none", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home);
    home.mode.marksLost = 1;
    yield* Effect.gen(function* () {
      const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
      assert.isTrue((yield* definitions.health).stopped);
      // Not for a time: the files are read again, which takes a slow machine longer.
      yield* definitions.health.pipe(
        Effect.repeat({ until: ({ stopped }) => !stopped, schedule: Schedule.spaced("1 second") }),
        Effect.timeout("1 hour"),
      );
      assert.deepStrictEqual((yield* definitions.read).problems, []);
      yield* answer(runId);
      yield* ends(runId);
    }).pipe(Effect.provide(Layer.effectContext(home.make)), Effect.scoped, ticking);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("no engine starts while the versions of the runs cannot be read, and it is said", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home, ASKS, { settles: false });
    yield* home.sql`ALTER TABLE workflow_runs RENAME TO workflow_runs_away`;
    yield* Effect.gen(function* () {
      const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
      yield* Effect.sleep("3 minutes");
      assert.isTrue((yield* definitions.health).stopped);
      assert.isTrue(
        (yield* definitions.read).problems.some(({ message }) =>
          message.includes("The workflow engine did not start"),
        ),
      );
      yield* home.sql`ALTER TABLE workflow_runs_away RENAME TO workflow_runs`;
      yield* Effect.sleep("10 minutes");
      assert.isFalse((yield* definitions.health).stopped);
      assert.deepStrictEqual((yield* definitions.read).problems, []);
      yield* answer(runId);
      yield* ends(runId);
    }).pipe(Effect.provide(Layer.effectContext(home.make)), Effect.scoped, ticking);
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a version only its runs name is not one to start or to list", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    yield* begun(home, ASKS.replace("version: 1", "version: 2"));
    yield* home.fileSystem.writeFileString(home.at("ship.ts"), ASKS);
    yield* home.boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const first = yield* Stream.runHead(workflows.watch);
        const listed = Option.getOrThrow(first);
        assert.deepStrictEqual(
          "workflows" in listed
            ? listed.workflows.map(({ name, version }) => `${name}@${version}`).toSorted()
            : [],
          ["beside@1", "hold@1", "ship@1"],
        );
        const { runId } = yield* workflows.start("ship", {}, { idempotencyKey: "b" });
        assert.strictEqual((yield* get(runId)).run.version, 1);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** The defects the engine wrote over what was sent to runs. */
const cutOff = ({ sql }: Home) =>
  sql<{ tag: string }>`
    SELECT m.tag FROM cluster_replies r JOIN cluster_messages m ON m.id = r.request_id
    WHERE r.payload LIKE '%not registered%' ORDER BY m.tag
  `.pipe(Effect.map((rows) => rows.map((row) => row.tag)));

/** What the log says of the runs put right, or that has one of `about` in it. */
const logged = (...about: ReadonlyArray<string>) => {
  const sought = about.length === 0 ? ["cut off"] : about;
  const lines: Array<string> = [];
  const logger = Logger.make(({ message }) => {
    const text = JSON.stringify(message);
    if (sought.some((words) => text.includes(words))) lines.push(text);
  });
  return { lines, layer: Logger.layer([logger]) };
};

it.effect(
  "a run cut off before as it began to wait goes on asking, once its version is known",
  () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const runId = yield* begun(home, ASKS, { settles: false });
      yield* home.bootBefore;
      // Fails when an update of effect says it otherwise: `cutOffRuns` goes by that text.
      assert.deepStrictEqual(yield* cutOff(home), ["run"]);
      yield* outages["does not load"]!(home);
      const { lines, layer } = logged();
      yield* home
        .boot(
          Effect.gen(function* () {
            yield* Effect.sleep("2 minutes");
            assert.deepStrictEqual(
              yield* cutOff(home),
              ["run"],
              "touched with its version unknown",
            );
            yield* repaired(home);
            yield* Effect.sleep("5 minutes");
            assert.deepStrictEqual(yield* cutOff(home), []);
            assert.strictEqual((yield* get(runId)).run.status, "waiting");
            assert.strictEqual(counts.unknownVersions.after, 0);
          }),
        )
        .pipe(Effect.provide(layer));
      yield* home.boot(Effect.andThen(answer(runId), ends(runId))).pipe(Effect.provide(layer));
      assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
      assert.deepStrictEqual(
        lines.map((line) => /\{.*\}/.exec(line)?.[0]),
        ['{"resumed":1,"left":0,"unread":0}'],
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const leftAlone: Readonly<
  Record<
    string,
    {
      readonly tags: ReadonlyArray<string>;
      readonly source?: string;
      readonly cut: (
        home: Home,
      ) => Effect.Effect<
        string,
        PlatformError.PlatformError | Workflows.WorkflowError | Workflows.WorkflowAnswerHeldError,
        FileSystem.FileSystem | Path.Path
      >;
    }
  >
> = {
  "had its answer": {
    tags: ["deferred"],
    cut: Effect.fnUntraced(function* (home) {
      const runId = yield* begun(home);
      yield* outages["does not load"]!(home);
      yield* home.boot(signalled(runId));
      return runId;
    }),
  },
  "was in a step": {
    tags: ["run"],
    cut: Effect.fnUntraced(function* (home) {
      counts.unknownVersions.isSlow = true;
      const runId = yield* begun(home);
      counts.unknownVersions.isSlow = false;
      return runId;
    }),
  },
  "slept, and did not hear its sleep end": {
    tags: ["deferred"],
    source: SLEEPS,
    cut: Effect.fnUntraced(function* (home) {
      const runId = yield* begun(home, SLEEPS);
      yield* ticking(Effect.sleep("3 minutes"));
      // The start that hears it end. The next one cuts off what that sent to the run.
      yield* home.bootBefore;
      return runId;
    }),
  },
  "waits past its time limit": {
    tags: ["run"],
    source: ASKS_FOR_3_MINUTES,
    cut: Effect.fnUntraced(function* (home) {
      const runId = yield* begun(home, ASKS_FOR_3_MINUTES, { settles: false });
      yield* ticking(Effect.sleep("5 minutes"));
      return runId;
    }),
  },
};

it.effect.each(
  Object.keys(leftAlone).flatMap((how) => [[how, "resumed"] as const, [how, "stopped"] as const]),
)("a run cut off before that %s is left for a person, and can be %s", ([how, then]) =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const { cut, tags, source = ASKS } = leftAlone[how]!;
    const runId = yield* cut(home);
    yield* home.bootBefore;
    assert.deepStrictEqual([...new Set(yield* cutOff(home))], tags);
    yield* home.fileSystem.writeFileString(home.at("ship.ts"), source);
    const { before } = counts.unknownVersions;
    const { lines, layer } = logged();
    for (let start = 0; start < 2; start++) {
      yield* home
        .boot(
          Effect.gen(function* () {
            yield* Effect.sleep("5 minutes");
            const { run } = yield* get(runId);
            assert.deepStrictEqual(
              [run.status, run.detail, run.resumesAt, run.retired, run.pauses],
              ["paused", WORKFLOW_RUN_CUT_OFF, null, false, 1],
            );
          }),
        )
        .pipe(Effect.provide(layer));
    }
    assert.deepStrictEqual(
      lines.map((line) => /\{.*\}/.exec(line)?.[0]),
      ['{"resumed":0,"left":1,"unread":0}'],
    );
    assert.deepInclude(counts.unknownVersions, { before, after: 0 });
    yield* home.boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        if (then === "stopped") {
          assert.isTrue(yield* workflows.cancel(runId, "enough"));
          yield* Effect.sleep("5 minutes");
          assert.strictEqual((yield* get(runId)).run.status, "cancelled");
          return;
        }
        assert.isTrue(yield* workflows.resume(runId));
        if (how === "was in a step") {
          yield* workflows.waitFor(runId, (run) => run.status === "waiting");
          yield* answer(runId);
        }
        assert.strictEqual((yield* ends(runId)).status, "completed");
      }),
    );
    assert.deepInclude(
      counts.unknownVersions,
      then === "stopped"
        ? { before, after: 0 }
        : { before: how === "was in a step" ? before + 1 : before, after: 1 },
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a run left for a person keeps the answer given before it is resumed", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home, ASKS, { settles: false });
    yield* home.bootBefore;
    // Killed before the engine kept that the question was open, that is cut off too.
    yield* home.sql`
      UPDATE cluster_replies SET payload = (
        SELECT payload FROM cluster_replies WHERE payload LIKE '%not registered%'
      ) WHERE request_id = (SELECT id FROM cluster_messages WHERE payload LIKE '%wait/ok/open%')
    `;
    assert.deepStrictEqual(yield* cutOff(home), ["activity", "run"]);
    yield* home.boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        yield* Effect.sleep("1 minute");
        const { run, questions } = yield* get(runId);
        assert.deepStrictEqual([run.detail, questions.length], [WORKFLOW_RUN_CUT_OFF, 1]);
        yield* answer(runId);
        yield* Effect.sleep("5 minutes");
        assert.strictEqual((yield* get(runId)).run.status, "paused", "the answer resumed it");
        assert.isTrue(yield* workflows.resume(runId));
        assert.strictEqual((yield* ends(runId)).status, "completed");
      }),
    );
    assert.deepInclude(counts.unknownVersions, { before: 1, after: 1 });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a run that failed for good in another way is left as it is", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* begun(home, ASKS, { settles: false });
    yield* home.bootBefore;
    yield* home.sql`UPDATE cluster_replies SET payload = replace(payload, 'not registered', 'lost')`;
    yield* home.boot(
      Effect.gen(function* () {
        yield* Effect.sleep("5 minutes");
        const { run } = yield* get(runId);
        assert.deepStrictEqual([run.status, run.pauses], ["waiting", 0]);
        const workflows = yield* Workflows.Workflows;
        assert.isTrue(yield* workflows.cancel(runId, "enough"));
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["is gone", "does not load"])(
  "a run cut off before whose file still %s holds no other run up",
  (how) =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const runId = yield* begun(home, ASKS, { settles: false });
      yield* home.bootBefore;
      yield* outages[how]!(home);
      yield* home.fileSystem.writeFileString(home.at("flaky.ts"), fails("flaky", ["5 minutes"]));
      counts.unknownVersions.failsLeft = 1;
      const { lines, layer } = logged("sweep failed", "could not be looked after");
      yield* home
        .boot(
          Effect.gen(function* () {
            const workflows = yield* Workflows.Workflows;
            const flaky = yield* workflows.start("flaky", {}, { idempotencyKey: "f" });
            yield* workflows.waitFor(flaky.runId, (run) => run.status === "paused");
            yield* Effect.sleep("20 minutes");
            assert.strictEqual((yield* get(flaky.runId)).run.status, "completed");
            assert.strictEqual((yield* get(runId)).run.status, "waiting");
            // Said once, by its id and the kind of error alone.
            assert.deepStrictEqual(
              lines.map((line) => /\{.*\}/.exec(line)?.[0]),
              [JSON.stringify({ id: runId, work: "reconcile", error: "its version was unknown" })],
            );
            assert.isTrue(yield* workflows.cancel(runId, "enough"));
          }),
        )
        .pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a run whose record cannot be read leaves those after it to be put right", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    yield* home.fileSystem.writeFileString(home.at("ship.ts"), ASKS);
    const runs = yield* home.boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        return yield* Effect.forEach(["a", "b"], (idempotencyKey) =>
          Effect.gen(function* () {
            const { runId } = yield* workflows.start("ship", {}, { idempotencyKey });
            yield* workflows.waitFor(runId, (run) => run.status === "waiting");
            return runId;
          }),
        );
      }),
    );
    yield* home.bootBefore;
    const [unreadable, after] = runs as [string, string];
    yield* home.sql`
      UPDATE cluster_replies SET payload = '{' WHERE request_id IN (
        SELECT id FROM cluster_messages WHERE entity_id = ${unreadable} AND tag = 'run'
      )
    `;
    const { lines, layer } = logged();
    yield* home
      .boot(
        Effect.gen(function* () {
          yield* Effect.sleep("5 minutes");
          yield* answer(after);
          assert.strictEqual((yield* ends(after)).status, "completed");
          assert.strictEqual((yield* get(unreadable)).run.status, "waiting");
        }),
      )
      .pipe(Effect.provide(layer));
    assert.deepStrictEqual(
      lines.map((line) => /\{.*\}/.exec(line)?.[0]),
      ['{"resumed":1,"left":0,"unread":1}'],
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** A run paused at a step that failed, whose sleep beside it ended with no one to hear it. */
const failedAsleep = Effect.fnUntraced(function* (home: Home) {
  counts.unknownVersions.failsLeft = 1;
  const source = fails("ship", [], `yunoo.sleep("nap", "2 minutes")`);
  yield* home.fileSystem.writeFileString(home.at("ship.ts"), source);
  const runId = yield* home.boot(
    Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      const started = yield* workflows.start("ship", {}, { idempotencyKey: "a" });
      yield* workflows.waitFor(started.runId, (run) => run.status === "paused");
      yield* Effect.sleep("5 seconds");
      return started.runId;
    }),
  );
  yield* ticking(Effect.sleep("2 minutes"));
  // Its first start hears the sleep end, and its next one ends what that sent to the run.
  yield* home.bootBefore;
  yield* home.bootBefore;
  assert.deepStrictEqual(yield* cutOff(home), ["deferred"]);
  return runId;
});

it.effect("a run that failed, and whose sleep ended unheard, goes on when first resumed", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* failedAsleep(home);
    yield* home.boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        assert.isTrue(yield* workflows.resume(runId));
        assert.strictEqual((yield* ends(runId)).status, "completed");
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a run that failed, and whose sleep ended unheard, goes on for two who resume it", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const runId = yield* failedAsleep(home);
    yield* home.boot(
      Effect.gen(function* () {
        const { resume } = yield* Workflows.Workflows;
        // As a bot does, without saying which pause it saw.
        const both = Effect.all([resume(runId), resume(runId)], { concurrency: "unbounded" });
        assert.deepStrictEqual((yield* both).toSorted(), [false, true]);
        assert.strictEqual((yield* ends(runId)).status, "completed");
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "what cannot be done for a run is said once until it can be again, without its text",
  () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.fileSystem.writeFileString(home.at("ship.ts"), ASKS);
      const { lines, layer } = logged("could not be looked after");
      yield* home
        .boot(
          Effect.gen(function* () {
            const workflows = yield* Workflows.Workflows;
            const { runId } = yield* workflows.start("ship", {}, { idempotencyKey: "a" });
            yield* workflows.waitFor(runId, (run) => run.status === "waiting");
            yield* Effect.sleep("1 minute");
            const [kept] = yield* home.sql<{ id: string; payload: string }>`
            SELECT CAST(r.id AS TEXT) AS id, r.payload FROM cluster_replies r
            JOIN cluster_messages m ON m.id = r.request_id WHERE m.tag = 'run'
          `;
            const store = (payload: string) =>
              home.sql`UPDATE cluster_replies SET payload = ${payload} WHERE id = CAST(${kept!.id} AS INTEGER)`;
            for (const times of [1, 2]) {
              yield* store("{ a secret");
              yield* Effect.sleep("5 minutes");
              assert.strictEqual(lines.length, times);
              yield* store(kept!.payload);
              yield* Effect.sleep("1 minute");
            }
            assert.match(lines[1]!, /"work":"reconcile","error":"[A-Za-z]+"/);
            assert.notInclude(lines.join(), "secret");
          }),
        )
        .pipe(Effect.provide(layer));
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each([
  [1, "as they were"],
  [2, "as they were"],
  [1, "changed meanwhile"],
  [2, "changed meanwhile"],
] as const)(
  "a run resumed as a step beside the failed one still works goes on after it, failed %i times, its files %s",
  ([failsLeft, files]) =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      counts.unknownVersions.failsLeft = failsLeft;
      // Not over by the clock, which goes on while the files are read, for longer on a slow machine.
      counts.unknownVersions.isSlow = true;
      const slow = `yunoo.step("slow", { returns: Schema.Void }, Effect.asVoid(Effect.repeat(Effect.sleep("1 second"), { until: () => !globalThis.unknownVersions.isSlow })))`;
      yield* home.fileSystem.writeFileString(home.at("ship.ts"), fails("ship", [], slow));
      yield* home.boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const { runId } = yield* workflows.start("ship", {}, { idempotencyKey: "a" });
          yield* workflows.waitFor(runId, (run) => run.status === "paused");
          assert.isTrue(yield* workflows.resume(runId));
          // Asked again meanwhile, as a bot can, the first is not lost.
          yield* workflows.resume(runId);
          const isChanged = files === "changed meanwhile";
          if (isChanged) {
            const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
            const changed = fails("ship", [], slow).replace('"done"', '"changed"');
            for (const [name, source] of Object.entries({
              "hourly.ts": HOURLY,
              "ship.ts": changed,
            })) {
              assert.deepStrictEqual((yield* definitions.save(name, source)).problems, []);
            }
          }
          yield* Effect.sleep("1 minute");
          assert.strictEqual((yield* get(runId)).run.status, "running");
          counts.unknownVersions.isSlow = false;
          yield* Effect.sleep("2 minutes");
          const { run, steps } = yield* get(runId);
          if (failsLeft === 1) assert.strictEqual(run.result, isChanged ? "changed" : "done");
          // Asked once, it is resumed once: failed again, it waits for a person again.
          assert.strictEqual(run.status, failsLeft === 1 ? "completed" : "paused");
          const attempts = steps.map(({ name, attempts }) => [name, attempts]);
          assert.sameDeepMembers(attempts, [
            ["slow", 1],
            ["try", 2],
          ]);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const decodeIssue = Schema.decodeSync(Issue);
const issueAt = (createdAt: string) =>
  decodeIssue({
    projectId: "project-1",
    projectTitle: "app",
    tracker: "github",
    host: "github.com",
    scope: "me/app",
    key: "1",
    displayKey: "#1",
    title: "Issue 1",
    url: "https://github.com/me/app/issues/1",
    author: null,
    state: { name: "open", category: "open" },
    createdAt,
    updatedAt: createdAt,
    closedAt: null,
    assignees: [],
    labels: [],
    commentCount: 0,
  });
const HOURLY = `yunoo.workflow("hourly", { version: 1, payload: yunoo.Tick, triggers: [yunoo.every("1 hour")] }, () => Effect.void);
`;
const TRIAGE = `yunoo.workflow("triage", { version: 1, payload: yunoo.Issue, triggers: [yunoo.issues.opened({ project: "project-1" })] }, () => Effect.void);
`;

it.effect.each([
  { refused: 0, isRemoved: false },
  { refused: 1, isRemoved: false },
  { refused: 0, isRemoved: true },
  { refused: 1, isRemoved: true },
])(
  "what starts runs keeps its mark when the first engine cannot store: %o",
  ({ refused, isRemoved }) =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* home.fileSystem.writeFileString(home.at("hourly.ts"), HOURLY);
      yield* home.fileSystem.writeFileString(home.at("triage.ts"), TRIAGE);
      counts.unknownVersions.isSlow = true;
      const runId = yield* begun(home);
      assert.deepStrictEqual(yield* home.marks, ["hourly", "triage"]);
      yield* home.bootBefore;
      yield* ticking(Effect.sleep("1 hour"));
      home.issues.push(issueAt(DateTime.formatIso(yield* DateTime.now)));
      yield* ticking(Effect.sleep("30 minutes"));
      if (isRemoved) {
        yield* home.fileSystem.remove(home.at("hourly.ts"));
        yield* home.fileSystem.remove(home.at("triage.ts"));
      }
      home.mode.pausesRefused = refused;
      yield* home.boot(
        Effect.gen(function* () {
          yield* Effect.sleep("5 minutes");
          assert.strictEqual((yield* get(runId)).run.detail, WORKFLOW_RUN_CUT_OFF);
          assert.isAtMost(home.mode.pausesRefused, -1);
          const started = yield* home.sql<{ workflow: string }>`
            SELECT workflow FROM workflow_runs WHERE workflow != 'ship' ORDER BY workflow
          `;
          const expected = isRemoved ? [] : ["hourly", "triage"];
          assert.deepStrictEqual(
            started.map((run) => run.workflow),
            expected,
          );
          assert.deepStrictEqual(yield* home.marks, expected);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "a run cut off before is put right after an outage that began as its file came back",
  () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      counts.unknownVersions.isSlow = true;
      const runId = yield* begun(home);
      counts.unknownVersions.isSlow = false;
      yield* home.bootBefore;
      yield* outages["does not load"]!(home);
      yield* home.boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          yield* Effect.sleep("1 minute");
          assert.strictEqual((yield* get(runId)).run.status, "running");
          const held = yield* workflows.start("hold", {}, { idempotencyKey: "a" });
          home.mode.pausesRefused = 2;
          // The change is made all the same: its file has no problem, and it takes starts.
          yield* repaired(home);
          assert.strictEqual((yield* get(runId)).run.retired, false);
          yield* workflows.start("ship", {}, { idempotencyKey: "b" });
          yield* workflows
            .waitFor(runId, (run) => run.status === "paused")
            .pipe(Effect.timeout("2 minutes"));
          assert.isBelow(home.mode.pausesRefused, 0);
          assert.strictEqual((yield* get(runId)).run.detail, WORKFLOW_RUN_CUT_OFF);
          assert.isTrue(yield* workflows.resume(runId));
          yield* workflows
            .waitFor(runId, (run) => run.status === "waiting")
            .pipe(Effect.timeout("2 minutes"));
          yield* answer(runId);
          assert.strictEqual((yield* ends(runId)).status, "completed");
          yield* workflows.signal({ runId: held.runId, wait: "go" }, "on", { id: "s" });
          assert.strictEqual((yield* ends(held.runId)).result, "on");
        }),
      );
      // Once before the server stopped, once as it is resumed, and once for the other run.
      assert.deepInclude(counts.unknownVersions, { before: 3, after: 1 });
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each([
  ["the automations", "as the server starts"],
  ["the automations", "and a file changes"],
  ["the automations", "and an engine stands in for one that did not start"],
  ["the folder", "as the server starts"],
  ["the folder", "and an automation changes"],
] as const)("what could not be read keeps its marks: %s, %s", ([list, when]) =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    const isFolder = list === "the folder";
    home.automations.push(besideHourly);
    yield* home.fileSystem.writeFileString(home.at("hourly.ts"), HOURLY);
    yield* home.boot(Effect.sleep("1 minute"));
    assert.deepStrictEqual(yield* home.marks, ["beside hourly", "hourly"]);
    Object.assign(home.mode, isFolder ? { unlisted: true } : { unreadable: true });
    yield* home.boot(
      Effect.gen(function* () {
        const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
        if (when === "and a file changes") {
          assert.deepStrictEqual((yield* definitions.save("ship.ts", ASKS)).problems, []);
        }
        if (when === "and an automation changes") {
          home.automations.push({ ...beside, name: "beside too" });
          yield* PubSub.publish(home.published, undefined);
        }
        if (when === "and an engine stands in for one that did not start") {
          home.mode.marksLost = 2;
          assert.strictEqual((yield* definitions.save("ship.ts", ASKS)).problems.length, 1);
          assert.deepStrictEqual(yield* home.marks, ["beside hourly", "hourly"]);
        }
        yield* Effect.sleep("40 seconds");
        assert.isBelow(home.mode.marksLost, 1);
        assert.deepStrictEqual(yield* home.marks, ["beside hourly", "hourly"]);
        // Read at last, what is not in it was taken away.
        if (isFolder) yield* home.fileSystem.remove(home.at("hourly.ts"));
        else home.automations.pop();
        Object.assign(home.mode, { unlisted: false, unreadable: false });
        assert.deepStrictEqual((yield* definitions.save("triage.ts", TRIAGE)).problems, []);
        assert.deepStrictEqual(yield* home.marks, [
          isFolder ? "beside hourly" : "hourly",
          "triage",
        ]);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("one wait of a run that cannot be looked after is said once, beside one that can", () =>
  Effect.gen(function* () {
    const home = yield* makeHome;
    counts.unknownVersions.failsLeft = 1;
    const asks = ["left", "right"].map(
      (name) => `yunoo.wait("${name}", { returns: Schema.String })`,
    );
    yield* home.fileSystem.writeFileString(home.at("ship.ts"), fails("ship", [], asks.join(", ")));
    const { lines, layer } = logged("could not be looked after");
    yield* home
      .boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const { runId } = yield* workflows.start("ship", {}, { idempotencyKey: "a" });
          yield* workflows.waitFor(runId, (run) => run.status === "paused");
          for (const wait of ["left", "right"]) {
            yield* workflows.signal({ runId, wait }, "on", { id: wait });
          }
          yield* home.sql`UPDATE workflow_waits SET woke_json = '{ broken' WHERE name = 'left'`;
          yield* Effect.sleep("10 minutes");
          assert.strictEqual(lines.length, 1, lines.join("\n"));
          assert.include(lines[0], "wake it again");
        }),
      )
      .pipe(Effect.provide(layer));
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
