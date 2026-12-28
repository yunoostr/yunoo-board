import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { runMigrations } from "../persistence/Migrations.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import { daily, every, Tick, webhook, WebhookRequest } from "./triggers.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import { parked, step, wait, workflow, type WorkflowDefinition } from "./workflow.ts";
import * as Workflows from "./Workflows.ts";
import * as WorkflowStore from "./WorkflowStore.ts";

/** Lets the test's clock run for as long as `effect` does. */
const ticking = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(effect, Effect.forever(TestClock.adjust("1 second")));

const database = Effect.gen(function* () {
  const layer = Layer.succeedContext(
    yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" })),
  );
  yield* Effect.provide(runMigrations(), layer);
  return layer;
});
/** An engine that is up on these definitions, and what changes them. */
const engineOn = Effect.fn("engineOn")(function* (
  on: Effect.Success<typeof database>,
  definitions: ReadonlyArray<WorkflowDefinition>,
  store?: typeof WorkflowStore.layer,
) {
  const context = yield* Layer.build(
    WorkflowEngine.layer(definitions, store).pipe(
      Layer.provide(Layer.mock(WorkflowAgents)({})),
      Layer.provide(on),
      Layer.provide(NodeCrypto.layer),
    ),
  );
  const live = Option.getOrThrow(Context.getOption(context, Workflows.LiveVersions));
  return { workflows: Context.get(context, Workflows.Workflows), ...live };
});
const inTest = <A, E>(
  test: Effect.Effect<A, E, Effect.Services<typeof database> | NodeServices.NodeServices>,
) => test.pipe(ticking, Effect.provide(NodeServices.layer), Effect.scoped);

const NOTHING = { payload: Schema.Struct({}), returns: Schema.String };
const waits = (name: string, version = 1, says = "") =>
  workflow(name, { version, ...NOTHING }, () =>
    Effect.map(wait("go", { returns: Schema.String }), (said) =>
      Option.match(said, { onNone: () => "nobody", onSome: (word) => `${word}${says}` }),
    ),
  );
/** A step that notes each time it runs, and is over once `ends` is. */
const noted = (did: Array<string>, name: string, code: string, ends: Effect.Effect<void>) =>
  step(
    name,
    { returns: Schema.String },
    Effect.suspend(() => {
      did.push(`${name} on ${code}`);
      return Effect.as(ends, code);
    }),
  );
const gate = Effect.map(
  Effect.all([Deferred.make<void>(), Deferred.make<void>()]),
  ([began, open]) => ({
    began: Deferred.await(began),
    open: Deferred.succeed(open, undefined),
    through: Effect.andThen(Deferred.succeed(began, undefined), Deferred.await(open)),
  }),
);
const resultOf = (workflows: Workflows.Workflows["Service"], runId: string) =>
  workflows
    .waitFor(runId, (run) => run.endedAt !== null)
    .pipe(
      Effect.map((run) => run.result),
      Effect.timeout("5 minutes"),
    );

it.effect("a long step runs once as other workflows are added, changed and taken away", () =>
  inTest(
    Effect.gen(function* () {
      const did: Array<string> = [];
      const { began, open, through } = yield* gate;
      const long = workflow("long", { version: 1, ...NOTHING }, () =>
        Effect.andThen(
          noted(did, "comment", "first", through),
          noted(did, "after", "first", Effect.void),
        ),
      );
      const { workflows, replace, tags } = yield* engineOn(yield* database, [
        long,
        waits("changed"),
        waits("removed"),
      ]);
      const { runId } = yield* workflows.start("long", {}, { idempotencyKey: "a" });
      yield* began;
      yield* replace([long, waits("changed", 1, "!"), waits("removed")]);
      yield* replace([long, waits("changed", 1, "!"), waits("removed"), waits("changed", 2)]);
      yield* replace([long, waits("changed", 2), waits("added")]);
      // Longer than an engine that closes waits for the steps under way.
      yield* Effect.sleep("2 minutes");
      assert.deepStrictEqual(did, ["comment on first"]);
      assert.sameMembers([...(yield* tags)], ["long@1", "changed@2", "added@1"]);
      yield* open;
      assert.strictEqual(yield* resultOf(workflows, runId), "first");
      assert.deepStrictEqual(did, ["comment on first", "after on first"]);
    }),
  ),
);

it.effect.each(["one step", "two steps at a time", "a step and a wait at a time"] as const)(
  "a workflow changed during %s ends it on the old code, once, and goes on with the new",
  (what) =>
    inTest(
      Effect.gen(function* () {
        const did: Array<string> = [];
        const [short, slow] = [yield* gate, yield* gate];
        const file = (code: string) =>
          workflow("changes", { version: 1, ...NOTHING }, () =>
            Effect.gen(function* () {
              const slowly = noted(did, "slow", code, slow.through);
              const [first] = yield* Effect.all(
                what === "one step"
                  ? [slowly]
                  : what === "two steps at a time"
                    ? [
                        slowly,
                        // Its next step takes the new code, once the slow one is over.
                        Effect.andThen(
                          noted(did, "short", code, short.through),
                          noted(did, "next", code, Effect.void),
                        ),
                      ]
                    : [
                        slowly,
                        Effect.andThen(
                          wait("go", { returns: Schema.String }),
                          noted(did, "next", code, Effect.void),
                        ),
                      ],
                { concurrency: "unbounded" },
              );
              return `${first}, then ${yield* noted(did, "last", code, Effect.void)}`;
            }),
          );
        const { workflows, replace } = yield* engineOn(yield* database, [file("old")]);
        const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
        yield* slow.began;
        if (what === "two steps at a time") yield* short.began;
        yield* replace([file("new")]);
        const isNext = what !== "one step";
        if (what === "two steps at a time") yield* short.open;
        if (what === "a step and a wait at a time") {
          yield* workflows.signal({ runId, wait: "go" }, "go on", { id: "s" });
        }
        yield* Effect.sleep("2 minutes");
        // A wait that is over goes on beside the slow step. A step that is over does not: the run
        // takes the new code as a whole, and the slow step would be cut for that.
        assert.strictEqual(did.includes("next on new"), what === "a step and a wait at a time");
        assert.notInclude(did, "next on old");
        yield* slow.open;
        assert.strictEqual(yield* resultOf(workflows, runId), "old, then new");
        assert.sameMembers(did, [
          "slow on old",
          ...(what === "two steps at a time" ? ["short on old"] : []),
          ...(isNext ? ["next on new"] : []),
          "last on new",
        ]);
      }),
    ),
);

it.effect("a version taken away takes no start, and leaves once its last run is over", () =>
  inTest(
    Effect.gen(function* () {
      const storing = yield* gate;
      let first = true;
      const store = Layer.effect(
        WorkflowStore.WorkflowStore,
        Effect.map(WorkflowStore.make, (real) => ({
          ...real,
          runStarted: (...input: Parameters<typeof real.runStarted>) =>
            Effect.suspend(() => {
              const isFirst = first;
              first = false;
              return Effect.andThen(
                isFirst ? storing.through : Effect.void,
                real.runStarted(...input),
              );
            }),
        })),
      );
      const { workflows, replace, tags } = yield* engineOn(
        yield* database,
        [waits("kept"), waits("beside")],
        store,
      );
      // Under way as its version goes, and not stored until long after.
      const start = yield* workflows
        .start("beside", {}, { idempotencyKey: "during", version: 1 })
        .pipe(Effect.forkScoped);
      yield* storing.began;
      yield* replace([waits("kept"), waits("beside", 2)]);
      const late = yield* workflows
        .start("beside", {}, { idempotencyKey: "after", version: 1 })
        .pipe(Effect.flip);
      assert.strictEqual(late._tag, "WorkflowNotRegisteredError");
      const other = yield* workflows.start("kept", {}, { idempotencyKey: "a" });
      const newest = yield* workflows.start("beside", {}, { idempotencyKey: "b" });
      yield* Effect.sleep("2 minutes");
      assert.isTrue((yield* tags).has("beside@1"), "its version left under a start");
      yield* storing.open;
      const { runId } = yield* Fiber.join(start);
      yield* Effect.sleep("2 minutes");
      assert.isTrue((yield* tags).has("beside@1"), "its version left under a run");
      for (const run of [runId, other.runId, newest.runId]) {
        yield* workflows.signal({ runId: run, wait: "go" }, "gone on", { id: "s" });
        assert.strictEqual(yield* resultOf(workflows, run), "gone on");
      }
      assert.strictEqual((yield* workflows.get(newest.runId)).run.version, 2);
      yield* Effect.sleep("2 minutes");
      assert.sameMembers([...(yield* tags)], ["kept@1", "beside@2"]);
    }),
  ),
);

/** What an engine says of its definitions, whoever asks. Give it all that a new part would say. */
const said = Effect.fn("said")(function* (
  { workflows, tags }: Effect.Success<ReturnType<typeof engineOn>>,
  on: Effect.Success<typeof database>,
) {
  const sql = Context.get(yield* Layer.build(on), SqlClient.SqlClient);
  const listed = yield* Workflows.wholeLists(workflows.watch).pipe(Stream.runHead);
  return {
    hooks: yield* workflows.hooks,
    unfinished: yield* workflows.unfinished,
    workflows: Option.getOrThrow(listed).workflows,
    retired: (yield* workflows.list()).map((run) => [run.workflow, run.retired]),
    tags: [...(yield* tags)].toSorted(),
    triggers: yield* sql<{ trigger_id: string }>`
      SELECT trigger_id FROM workflow_triggers ORDER BY trigger_id
    `,
  };
});
const triggered = (
  name: string,
  version: number,
  triggers: ReadonlyArray<ReturnType<typeof every> | ReturnType<typeof daily>>,
) => workflow(name, { version, payload: Tick, triggers: [...triggers] }, () => Effect.void);
const called = (version: number, hook: string) =>
  workflow(
    "called",
    { version, payload: WebhookRequest, returns: Schema.String, triggers: [webhook(hook)] },
    () => Effect.succeed(`version ${version}`),
  );

it.effect("says after each change what an engine started on the same definitions says", () =>
  inTest(
    Effect.gen(function* () {
      const on = yield* database;
      const first = [triggered("timed", 1, [every("1 hour")]), called(1, "in"), waits("beside")];
      const changes = [
        [
          triggered("timed", 2, [every("2 hours"), daily("09:00")]),
          called(1, "in"),
          waits("beside"),
        ],
        [called(2, "other"), called(1, "in"), waits("beside", 2), waits("beside")],
        [triggered("timed", 2, [every("1 hour")]), waits("beside"), parked(waits("beside", 2))],
      ];
      const engine = yield* engineOn(on, first);
      yield* engine.workflows.start("beside", {}, { idempotencyKey: "a" });
      const afterEach: Array<Effect.Success<ReturnType<typeof said>>> = [];
      for (const definitions of changes) {
        yield* engine.replace(definitions);
        yield* Effect.sleep("1 minute");
        afterEach.push(yield* said(engine, on));
      }
      for (const [at, definitions] of changes.entries()) {
        const fresh = yield* Effect.scoped(
          Effect.gen(function* () {
            const started = yield* engineOn(on, definitions);
            yield* Effect.sleep("1 minute");
            return yield* said(started, on);
          }),
        );
        assert.deepStrictEqual(afterEach[at], fresh);
      }
      assert.deepStrictEqual(
        afterEach.map((each) => each.triggers.map((row) => row.trigger_id)),
        [["timed/every:2 hours", "timed/daily:09:00"].toSorted(), [], ["timed/every:1 hour"]],
      );
    }),
  ),
);

it.effect("calls and schedules reach the newest version from the change on", () =>
  inTest(
    Effect.gen(function* () {
      const did: Array<string> = [];
      const timed = (version: number, interval: string) =>
        workflow("timed", { version, payload: Tick, triggers: [every(interval)] }, () =>
          Effect.sync(() => void did.push(`version ${version}`)),
        );
      const engine = yield* engineOn(yield* database, [called(1, "in"), timed(1, "1 hour")]);
      const { workflows, replace } = engine;
      const path = (yield* workflows.hooks)[0]?.path;
      const call = Effect.fn("call")(function* (id: string) {
        const [, , , hookId = "", token = ""] = path?.split("/") ?? [];
        const delivered = yield* workflows.deliver({
          hookId: decodeURIComponent(hookId),
          token,
          request: { method: "POST", headers: { "webhook-id": id }, query: "", body: "hello" },
        });
        return yield* resultOf(workflows, Option.getOrThrow(delivered).runId);
      });
      assert.strictEqual(yield* call("one"), "version 1");
      yield* replace([called(2, "in"), timed(2, "10 minutes")]);
      assert.strictEqual((yield* workflows.hooks)[0]?.path, path, "its address changed");
      assert.strictEqual(yield* call("two"), "version 2");
      yield* Effect.sleep("25 minutes");
      assert.deepStrictEqual(did, ["version 2", "version 2"]);
      yield* replace([waits("beside")]);
      yield* Effect.sleep("2 hours");
      assert.lengthOf(did, 2);
      assert.isTrue(Exit.isFailure(yield* Effect.exit(call("three"))));
    }),
  ),
);

it.effect("a run rests while its version is set aside, and goes on once it is back", () =>
  inTest(
    Effect.gen(function* () {
      const did: Array<string> = [];
      const { began, open, through } = yield* gate;
      const long = workflow("long", { version: 1, ...NOTHING }, () =>
        Effect.andThen(
          noted(did, "comment", "it", through),
          noted(did, "after", "it", Effect.void),
        ),
      );
      const { workflows, replace } = yield* engineOn(yield* database, [long]);
      const { runId } = yield* workflows.start("long", {}, { idempotencyKey: "a" });
      yield* began;
      yield* replace([parked(long), waits("beside")]);
      yield* open;
      yield* Effect.sleep("5 minutes");
      assert.deepStrictEqual(did, ["comment on it"]);
      assert.isNull((yield* workflows.get(runId)).run.endedAt);
      yield* replace([long, waits("beside")]);
      assert.strictEqual(yield* resultOf(workflows, runId), "it");
      assert.deepStrictEqual(did, ["comment on it", "after on it"]);
    }),
  ),
);

it.effect.each(["triggerIds", "hookToken", "triggersKeep"] as const)(
  "keeps all of the old when the database is away at %s",
  (at) =>
    inTest(
      Effect.gen(function* () {
        const on = yield* database;
        const away = { now: false };
        const unless = <A>(work: Effect.Effect<A>) =>
          Effect.suspend(() => (away.now ? Effect.die(new Error("It is away.")) : work));
        const store = Layer.effect(
          WorkflowStore.WorkflowStore,
          Effect.map(WorkflowStore.make, (real) => ({
            ...real,
            ...(at === "triggerIds" ? { triggerIds: unless(real.triggerIds) } : {}),
            ...(at === "hookToken"
              ? {
                  hookToken: (...input: Parameters<typeof real.hookToken>) =>
                    unless(real.hookToken(...input)),
                }
              : {}),
            ...(at === "triggersKeep"
              ? {
                  triggersKeep: (...input: Parameters<typeof real.triggersKeep>) =>
                    unless(real.triggersKeep(...input)),
                }
              : {}),
          })),
        );
        const old = [triggered("timed", 1, [every("1 hour")]), called(1, "in"), waits("beside")];
        const next = [triggered("timed", 2, [every("2 hours")]), called(2, "out"), waits("other")];
        const engine = yield* engineOn(on, old, store);
        yield* Effect.sleep("1 minute");
        const before = yield* said(engine, on);
        away.now = true;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(engine.replace(next))));
        away.now = false;
        yield* Effect.sleep("1 minute");
        assert.deepStrictEqual(yield* said(engine, on), before);
        const { runId } = yield* engine.workflows.start("beside", {}, { idempotencyKey: "a" });
        yield* engine.workflows.signal({ runId, wait: "go" }, "gone on", { id: "s" });
        assert.strictEqual(yield* resultOf(engine.workflows, runId), "gone on");
        yield* engine.replace(next);
        assert.sameMembers([...(yield* engine.tags)], ["timed@2", "called@2", "other@1"]);
      }),
    ),
);
