// A step under way beside a wait goes on when that wait ends. The engine would end the wait by
// cutting the run's body short, step included, and replaying it (see `liveWaits.ts`).
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import { secretMask } from "@yunoo/shared/secretMask";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";
import { WorkflowEngine as Engine } from "effect/workflow";

import { runMigrations } from "../persistence/Migrations.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import type { LiveWaits } from "./liveWaits.ts";
import type { InFlight } from "./stepServices.ts";
import { ask } from "./workflowAgent.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import {
  type InRun,
  invoke,
  RunContext,
  sleep,
  step,
  stepLookingAgain,
  wait,
  within,
  type WorkflowDefinition,
  workflow,
} from "./workflow.ts";
import * as Workflows from "./Workflows.ts";

const text = { returns: Schema.String };

/** What a body under test is given: a step the test ends, and a place to say what happened. */
const bench = () => {
  const did: Array<string> = [];
  const say = (what: string) => Effect.sync(() => void did.push(what));
  const began = Deferred.makeUnsafe<void>();
  const release = Deferred.makeUnsafe<void, string>();
  let tries = 0;
  const once = say("work begins").pipe(
    Effect.andThen(Deferred.succeed(began, undefined)),
    Effect.andThen(Deferred.await(release)),
    Effect.onInterrupt(() => say("work cut")),
    Effect.andThen(say("work ends")),
    Effect.as("worked"),
  );
  return {
    did,
    say,
    began: Deferred.await(began),
    release: Deferred.succeed(release, undefined),
    fail: Deferred.fail(release, "no"),
    work: once,
    /** Its second attempt takes a while, and nothing has to release it. */
    retried: Effect.suspend(() =>
      ++tries === 1
        ? once
        : say("again begins").pipe(
            Effect.andThen(Effect.sleep("2 minutes")),
            Effect.andThen(say("again ends")),
            Effect.as("worked"),
          ),
    ),
  };
};
type Bench = ReturnType<typeof bench>;

const beside = <A, B>(
  left: Effect.Effect<A, never, InRun>,
  right: Effect.Effect<B, never, InRun>,
) => Effect.all([left, right], { concurrency: "unbounded", discard: true });
const turns = (count: number) => Effect.yieldNow.pipe(Effect.repeat({ times: count }));
/** Ends a test that is stuck: a clock that never stops would keep its timeout from firing. */
const clock = (seconds: number) =>
  TestClock.adjust("1 second").pipe(
    Effect.repeat({ times: seconds }),
    Effect.andThen(Effect.die("The run is stuck.")),
  );
const isOver = (run: { readonly endedAt: string | null }) => run.endedAt !== null;

/** Starts a run of `body` on a server the test may stop and start again. */
const running = <A, E>(
  body: (given: Bench) => Effect.Effect<A, never, InRun>,
  use: (
    given: Bench & {
      readonly runId: string;
      readonly workflows: Workflows.Workflows["Service"];
      readonly restart: Effect.Effect<Workflows.Workflows["Service"]>;
    },
  ) => Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    const given = bench();
    const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, () => body(given));
    const database = Layer.succeedContext(
      yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.provide(runMigrations(), database);
    const outer = yield* Effect.scope;
    let server = yield* Scope.fork(outer);
    const boot = Effect.suspend(() =>
      Layer.build(
        WorkflowEngine.layer([flow]).pipe(
          Layer.provide(Layer.mock(WorkflowAgents)({})),
          Layer.provide(database),
          Layer.provide(NodeCrypto.layer),
        ),
      ).pipe(
        Scope.provide(server),
        Effect.map((context) => Context.get(context, Workflows.Workflows)),
        Effect.orDie,
      ),
    );
    const workflows = yield* boot;
    const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: "a" });
    yield* given.began;
    const restart = Effect.gen(function* () {
      yield* Scope.close(server, Exit.void);
      server = yield* Scope.fork(outer);
      return yield* boot;
    });
    yield* use({ ...given, runId, workflows, restart });
  }).pipe(
    Effect.scoped,
    // The engine wakes on the clock, and stops on it.
    Effect.raceFirst(clock(5_000)),
    Effect.provide(NodeServices.layer),
  );

const go = wait("go", text);

/** A server with these workflows, for as many runs as the test starts. */
const serving = <E>(
  flows: ReadonlyArray<WorkflowDefinition>,
  use: (
    workflows: Workflows.Workflows["Service"],
    /** Whether its database takes no write for now. */
    down: (isDown: boolean) => Effect.Effect<void>,
    /** Puts these workflows in the place of those it has, as a file that is saved does. */
    replace: (flows: ReadonlyArray<WorkflowDefinition>) => Effect.Effect<void>,
  ) => Effect.Effect<void, E>,
  pace?: Statement.Transformer,
) =>
  Effect.gen(function* () {
    const database = Layer.succeedContext(
      yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.provide(runMigrations(), database);
    const context = yield* Layer.build(
      WorkflowEngine.layer(flows).pipe(
        Layer.provide(Layer.mock(WorkflowAgents)({})),
        Layer.provide(database),
        Layer.provide(NodeCrypto.layer),
      ),
    );
    yield* use(
      Context.get(context, Workflows.Workflows),
      (isDown) =>
        Effect.flatMap(SqlClient.SqlClient, (sql) =>
          sql.unsafe(`PRAGMA query_only = ${isDown ? 1 : 0}`),
        ).pipe(
          Effect.provideService(Statement.CurrentTransformer, undefined),
          Effect.provide(database),
          Effect.orDie,
        ),
      (next) =>
        Effect.orDie(
          Option.getOrThrow(Context.getOption(context, Workflows.LiveVersions)).replace(next),
        ),
    );
  }).pipe(
    Effect.scoped,
    Effect.raceFirst(clock(100_000)),
    Effect.provide(NodeServices.layer),
    Effect.provideService(Statement.CurrentTransformer, pace),
  );
/** A database slow at one statement in `every`, and at the same ones for the same `seed`. */
const pacing = (every = 40) => {
  let at: number | undefined;
  const pace: Statement.Transformer = (statement) => {
    if (at === undefined) return Effect.succeed(statement);
    at = (at * 9301 + 49297) % 233280;
    return at % every === 0 ? Effect.as(Effect.yieldNow, statement) : Effect.succeed(statement);
  };
  return { pace, seed: (seed: number | undefined) => (at = seed) };
};

it.effect("a step goes on while the waits beside it end, and what follows them does not wait", () =>
  running(
    ({ say, work }) =>
      beside(
        beside(step("work", text, work), sleep("nap", "10 seconds")),
        Effect.andThen(go, step("next", text, Effect.as(say("next"), ""))),
      ),
    Effect.fnUntraced(function* ({ did, release, runId, workflows }) {
      yield* Effect.sleep("30 seconds");
      yield* workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      yield* workflows.waitFor(runId, (run) => run.status === "running" && did.includes("next"));
      yield* release;
      const run = yield* workflows.waitFor(runId, isOver);
      assert.strictEqual(run.status, "completed");
      assert.deepStrictEqual(did, ["work begins", "next", "work ends"]);
      const { steps } = yield* workflows.get(runId);
      assert.strictEqual(steps.find((each) => each.name === "work")?.attempts, 1);
    }),
  ),
);

it.effect("a signal that comes during a step is used once, though it is sent twice", () =>
  running(
    ({ say, work }) =>
      beside(
        step("work", text, work),
        Effect.gen(function* () {
          const first = yield* go;
          yield* step("first", text, Effect.as(say(Option.getOrElse(first, () => "none")), ""));
          const second = yield* wait("again", { ...text, timeout: "1 minute" });
          yield* step("second", text, Effect.as(say(Option.getOrElse(second, () => "none")), ""));
        }),
      ),
    Effect.fnUntraced(function* ({ did, release, runId, workflows }) {
      const signal = workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      yield* Effect.andThen(signal, signal);
      yield* workflows.waitFor(runId, (run) => run.detail === "again");
      yield* Effect.sleep("2 minutes");
      yield* workflows.sweep;
      yield* Effect.sleep("5 seconds");
      yield* release;
      yield* workflows.waitFor(runId, isOver);
      assert.deepStrictEqual(did, ["work begins", "on", "none", "work ends"]);
    }),
  ),
);

it.effect("stopping a run is immediate, and lets the step that a wake left under way end", () =>
  running(
    ({ say, work }) =>
      beside(
        step("work", text, work),
        Effect.andThen(go, step("next", text, Effect.andThen(say("next"), Effect.never))),
      ),
    Effect.fnUntraced(function* ({ did, release, runId, workflows }) {
      yield* workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      yield* Effect.sleep("5 seconds");
      yield* workflows.cancel(runId);
      assert.strictEqual((yield* workflows.get(runId)).run.status, "cancelled");
      assert.deepStrictEqual(did, ["work begins", "next"]);
      yield* release;
      yield* Effect.sleep("1 minute");
      assert.deepStrictEqual(did, ["work begins", "next", "work ends"]);
    }),
  ),
);

/** The ways a run waits, each ended while a step works beside it. */
const child = workflow("child", { version: 1, payload: Schema.Struct({}) }, () =>
  sleep("short", "10 seconds"),
);
const waysToWait: ReadonlyArray<{
  readonly name: string;
  readonly until: Effect.Effect<unknown, never, InRun>;
}> = [
  { name: "a sleep", until: sleep("nap", "10 seconds") },
  { name: "a wait that times out", until: wait("go", { ...text, timeout: "10 seconds" }) },
  { name: "a run it started", until: invoke("child", child, {}) },
  {
    name: "a place in a pool",
    until: beside(
      within("pool", { limit: 1 }, sleep("held", "10 seconds")),
      within("pool", { limit: 1 }, sleep("held next", "10 seconds")),
    ),
  },
];
it.effect.each(waysToWait)("a step goes on as $name ends beside it", ({ until }) => {
  const did: Array<string> = [];
  const say = (what: string) => Effect.sync(() => void did.push(what));
  const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, () =>
    beside(
      step(
        "work",
        text,
        say("work begins").pipe(
          Effect.andThen(Effect.sleep("5 minutes")),
          Effect.andThen(Effect.as(say("work ends"), "")),
        ),
      ),
      Effect.andThen(until, step("next", text, Effect.as(say("next"), ""))),
    ),
  );
  return serving(
    [flow, child],
    Effect.fnUntraced(function* (workflows) {
      const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: "a" });
      const run = yield* workflows.waitFor(runId, isOver);
      assert.strictEqual(run.status, "completed");
      assert.deepStrictEqual(did, ["work begins", "next", "work ends"]);
    }),
  );
});

it.effect("a step goes on as a second look beside it comes", () => {
  const did: Array<string> = [];
  let looks = 0;
  const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, () =>
    beside(
      step(
        "work",
        text,
        Effect.sync(() => void did.push("work begins")).pipe(
          Effect.andThen(Effect.sleep("5 minutes")),
          Effect.andThen(Effect.sync(() => (did.push("work ends"), ""))),
        ),
      ),
      stepLookingAgain(
        "look",
        { ...text, after: "10 seconds", when: () => true },
        Effect.suspend(() => {
          did.push("look");
          return ++looks === 1 ? Effect.fail("not yet") : Effect.succeed("");
        }),
      ),
    ),
  );
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows) {
      const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: "a" });
      yield* workflows.waitFor(runId, isOver);
      assert.deepStrictEqual(did, ["work begins", "look", "look", "work ends"]);
    }),
  );
});

// The test clock does not wait for what the run stores, so there is room around each moment.
const nap = sleep("nap", "20 minutes");
/** Ways to write a step beside a wait, some of which go on when only the wait's branch is cut. */
const combined: ReadonlyArray<{
  readonly name: string;
  readonly both: (
    work: Effect.Effect<unknown, never, InRun>,
  ) => Effect.Effect<unknown, never, InRun>;
}> = [
  { name: "beside it", both: (work) => beside(work, nap) },
  { name: "it is raced with", both: (work) => Effect.race(work, nap) },
  { name: "it is raced with first", both: (work) => Effect.raceFirst(work, nap) },
  {
    name: "beside it, whatever becomes of it,",
    both: (work) => beside(work, Effect.ignoreCause(nap)),
  },
  {
    name: "beside it, in a fiber of its own,",
    both: (work) => beside(work, Effect.flatMap(Effect.forkChild(nap), Fiber.await)),
  },
];
it.effect.each(combined)(
  "a run stopped during a step cuts it as the delay $name ends",
  ({ both }) =>
    running(
      ({ say, work }) =>
        Effect.andThen(
          both(step("work", text, work)),
          step("next", text, Effect.as(say("next"), "")),
        ),
      Effect.fnUntraced(function* ({ did, release, runId, workflows }) {
        // Until the delay has begun too, wherever its body runs it.
        yield* Effect.sleep("5 minutes");
        yield* workflows.cancel(runId);
        yield* Effect.sleep("20 minutes");
        assert.deepStrictEqual(did, ["work begins", "work cut"]);
        yield* release;
        yield* Effect.sleep("10 minutes");
        assert.deepStrictEqual(did, ["work begins", "work cut"]);
      }),
    ),
);

it.effect("a run goes to sleep whatever its body makes of a wait that is cut", () => {
  const did: Array<string> = [];
  const say = (what: string) => Effect.sync(() => (did.push(what), ""));
  let waits: LiveWaits["Service"] | undefined;
  const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, () =>
    Effect.gen(function* () {
      ({ waits } = yield* RunContext);
      yield* say("replay");
      yield* Effect.race(
        Effect.flatMap(Effect.forkChild(go), Fiber.await),
        // Nothing the engine knows of: it would keep the body from ending.
        Effect.never,
      );
      yield* step("next", text, say("next"));
    }),
  );
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows) {
      const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: "a" });
      yield* Effect.sleep("1 minute");
      assert.deepStrictEqual([did, waits?.size()], [["replay"], 0]);
      yield* workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      const run = yield* workflows.waitFor(runId, isOver);
      assert.strictEqual(run.status, "completed");
      assert.deepStrictEqual(did, ["replay", "replay", "next"]);
    }),
  );
});

it.effect("a run that is over, paused or asleep leaves nothing of its waits in memory", () => {
  let waits: LiveWaits["Service"] | undefined;
  let tries = 0;
  const flow = workflow(
    "flow",
    { version: 1, payload: Schema.Struct({ fails: Schema.Boolean }) },
    ({ fails }) =>
      Effect.gen(function* () {
        ({ waits } = yield* RunContext);
        yield* beside(
          step(
            "work",
            text,
            Effect.andThen(
              Effect.sleep("30 seconds"),
              Effect.suspend(() =>
                fails && ++tries === 1 ? Effect.fail("no") : Effect.succeed(""),
              ),
            ),
          ),
          beside(sleep("nap", "10 seconds"), go),
        );
      }),
  );
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows) {
      const start = (key: string, fails: boolean) =>
        Effect.map(
          workflows.start("flow", { fails }, { idempotencyKey: key }),
          ({ runId }) => runId,
        );
      const end = (runId: string) =>
        Effect.andThen(
          workflows.signal({ runId, wait: "go" }, "on", { id: runId }),
          workflows.waitFor(runId, isOver),
        );
      const asleep = yield* start("asleep", false);
      yield* Effect.sleep("20 seconds");
      assert.strictEqual(waits?.size(), 1);
      yield* Effect.sleep("1 minute");
      assert.strictEqual(waits?.size(), 0);
      assert.strictEqual((yield* end(asleep)).status, "completed");
      assert.strictEqual(waits?.size(), 0);

      const paused = yield* start("paused", true);
      yield* workflows.waitFor(paused, (run) => run.status === "paused");
      yield* Effect.sleep("5 seconds");
      assert.strictEqual(waits?.size(), 0);
      yield* workflows.resume(paused);
      assert.strictEqual((yield* end(paused)).status, "completed");
      assert.strictEqual(waits?.size(), 0);

      const stopped = yield* start("stopped", false);
      yield* Effect.sleep("5 seconds");
      yield* workflows.cancel(stopped);
      yield* Effect.sleep("1 minute");
      assert.strictEqual(waits?.size(), 0);
    }),
  );
});

it.effect("a step that fails after the wait beside it ended pauses its run once", () =>
  running(
    ({ retried }) => beside(step("work", text, retried), go),
    Effect.fnUntraced(function* ({ did, fail, runId, workflows }) {
      yield* workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      yield* Effect.sleep("5 seconds");
      yield* fail;
      yield* workflows.waitFor(runId, (run) => run.status === "paused");
      yield* Effect.sleep("1 minute");
      const { run } = yield* workflows.get(runId);
      assert.deepStrictEqual([run.status, run.pauses, run.detail], ["paused", 1, "work: no"]);
      assert.deepStrictEqual(did, ["work begins"]);
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, isOver);
      assert.deepStrictEqual(did, ["work begins", "again begins", "again ends"]);
    }),
  ),
);

it.effect("a step is settled once its result is stored, and not as its code ends", () => {
  let inFlight: InFlight | undefined;
  const did: Array<string> = [];
  const held = Deferred.makeUnsafe<void>();
  const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, () =>
    Effect.gen(function* () {
      ({ inFlight } = yield* RunContext);
      yield* step(
        "work",
        text,
        Effect.sync(() => (did.push("work ends"), "")),
      );
      yield* go;
    }),
  );
  return serving(
    [flow],
    Effect.fnUntraced(
      function* (workflows) {
        const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: "a" });
        yield* Effect.sleep("30 seconds");
        assert.deepStrictEqual(did, ["work ends", "storing"]);
        assert.isFalse(inFlight?.busy(runId));
        const settled = yield* Effect.forkChild(inFlight!.settled(runId), {
          startImmediately: true,
        });
        yield* Effect.sleep("30 seconds");
        assert.isUndefined(settled.pollUnsafe());
        yield* Deferred.succeed(held, undefined);
        yield* Fiber.join(settled);
        assert.isFalse(inFlight?.busy(runId));
        assert.deepStrictEqual(did, ["work ends", "storing"]);
      },
      Effect.ensuring(Deferred.succeed(held, undefined)),
    ),
    // Holds the first reply the engine stores once the step's code has ended: its result.
    (statement) => {
      const [text] = statement.compile();
      if (did.length !== 1 || !/INSERT INTO "?cluster_replies/i.test(text)) {
        return Effect.succeed(statement);
      }
      did.push("storing");
      return Effect.as(Deferred.await(held), statement);
    },
  );
});

it.effect("an answer that comes during the step beside its question does not start it again", () =>
  running(
    ({ say, work }) =>
      beside(
        step("work", text, work),
        Effect.andThen(
          ask("sure", { title: "Sure?", choices: ["Yes", "No"] }),
          step("answered", text, Effect.as(say("answered"), "")),
        ),
      ),
    Effect.fnUntraced(function* ({ did, release, runId, workflows }) {
      yield* workflows.waitFor(runId, (run) => run.detail === "sure");
      yield* workflows.answer(runId, "sure", { choice: "Yes" });
      yield* Effect.sleep("30 seconds");
      assert.deepStrictEqual(did, ["work begins", "answered"]);
      yield* release;
      const run = yield* workflows.waitFor(runId, isOver);
      assert.strictEqual(run.status, "completed");
      assert.deepStrictEqual(did, ["work begins", "answered", "work ends"]);
    }),
  ),
);

it.effect.each<{ readonly name: string; readonly early: boolean }>([
  { name: "while it is paused", early: true },
  { name: "while its step runs again", early: false },
])("a run answered $name goes on once resumed, and ends", ({ early }) =>
  running(
    ({ retried, say }) =>
      beside(
        step("work", text, retried),
        Effect.andThen(
          ask("sure", { title: "Sure?", choices: ["Yes", "No"] }),
          step("answered", text, Effect.as(say("answered"), "")),
        ),
      ),
    Effect.fnUntraced(function* ({ did, fail, runId, workflows }) {
      const answer = workflows.answer(runId, "sure", { choice: "Yes" });
      yield* workflows.waitFor(runId, (run) => run.detail === "sure");
      yield* fail;
      yield* workflows.waitFor(runId, (run) => run.status === "paused");
      if (early) yield* answer;
      yield* workflows.resume(runId);
      yield* Effect.sleep("30 seconds");
      if (!early) yield* answer;
      const run = yield* workflows.waitFor(runId, isOver);
      assert.strictEqual(run.status, "completed");
      assert.sameMembers(did, ["work begins", "again begins", "answered", "again ends"]);
    }),
  ),
);

it.effect("a step's own time limit counts from its start, and cuts it through a wake", () =>
  running(
    ({ say, work }) =>
      beside(
        step.try("work", text, Effect.timeout(work, "1 minute")),
        Effect.andThen(
          sleep("early", "50 seconds"),
          Effect.andThen(
            sleep("late", "40 seconds"),
            step("late too", text, Effect.as(say("late"), "")),
          ),
        ),
      ),
    Effect.fnUntraced(function* ({ did, runId, workflows }) {
      yield* workflows.waitFor(runId, isOver);
      assert.deepStrictEqual(did, ["work begins", "work cut", "late"]);
    }),
  ),
);

it.effect.each<{ readonly name: string; readonly before: number }>([
  { name: "raced", before: 0 },
  { name: "raced after many steps", before: 32 },
])("a delay that wins a race cuts the step $name", ({ before }) =>
  running(
    ({ say, work }) =>
      Effect.andThen(
        Effect.raceFirst(
          Effect.gen(function* () {
            for (let at = 0; at < before; at++) yield* step(`s${at}`, text, Effect.succeed(""));
            yield* step("work", text, work);
          }),
          sleep("limit", "10 seconds"),
        ),
        step(
          "next",
          text,
          say("next begins").pipe(
            Effect.andThen(Effect.sleep("5 minutes")),
            Effect.andThen(Effect.as(say("next ends"), "")),
          ),
        ),
      ),
    Effect.fnUntraced(function* ({ did, release, runId, workflows }) {
      yield* Effect.sleep("1 minute");
      assert.deepStrictEqual(did, ["work begins", "work cut", "next begins"]);
      yield* release;
      yield* workflows.waitFor(runId, isOver);
      assert.deepStrictEqual(did, ["work begins", "work cut", "next begins", "next ends"]);
    }),
  ),
);

it.effect("a server that stops cuts the step after its wait, and the next one runs it again", () =>
  running(
    ({ work }) => beside(step("work", text, work), go),
    Effect.fnUntraced(function* ({ did, release, restart, runId, workflows }) {
      yield* workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      yield* Effect.sleep("5 seconds");
      const next = yield* restart;
      assert.deepStrictEqual(did.slice(0, 2), ["work begins", "work cut"]);
      yield* release;
      const run = yield* next.waitFor(runId, isOver);
      assert.strictEqual(run.status, "completed");
      assert.deepStrictEqual(did.slice(2), ["work begins", "work ends"]);
    }),
  ),
);

it.effect("a step that ends as the wait beside it does runs once, whichever comes first", () => {
  const begun = new Map<string, number>();
  const flow = workflow(
    "close",
    { version: 1, payload: Schema.Struct({ turns: Schema.Number }) },
    ({ turns }, { id }) =>
      beside(
        step(
          "work",
          text,
          Effect.gen(function* () {
            begun.set(id, (begun.get(id) ?? 0) + 1);
            for (let turn = 0; turn < turns; turn++) yield* Effect.yieldNow;
            return "";
          }),
        ),
        go,
      ),
  );
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows) {
      for (const turns of [0, 20, 60]) {
        for (let after = 0; after < 240; after += 6) {
          const key = `${turns}/${after}`;
          const { runId } = yield* workflows.start("close", { turns }, { idempotencyKey: key });
          for (let turn = 0; turn < after; turn++) yield* Effect.yieldNow;
          yield* workflows.signal({ runId, wait: "go" }, "on", { id: key });
          const run = yield* workflows.waitFor(runId, isOver);
          assert.deepStrictEqual([key, run.status, begun.get(runId)], [key, "completed", 1]);
        }
      }
    }),
  );
});

/** A step that fails once, beside a question. */
const paced = () => {
  const begun = new Map<string, number>();
  /** How many times each replay of a run began its body. */
  const passes = new Map<object, number>();
  const flow = workflow("paced", { version: 1, payload: Schema.Struct({}) }, (_, { id }) =>
    Effect.gen(function* () {
      const replay = yield* Engine.WorkflowInstance;
      passes.set(replay, (passes.get(replay) ?? 0) + 1);
      yield* beside(
        step(
          "work",
          text,
          Effect.suspend(() => {
            const attempt = (begun.get(id) ?? 0) + 1;
            begun.set(id, attempt);
            return Effect.andThen(
              Effect.sleep("5 seconds"),
              attempt === 1 ? Effect.fail("no") : Effect.succeed(""),
            );
          }),
        ),
        ask("sure", { title: "Sure?", choices: ["Yes", "No"] }),
      );
    }),
  );
  return { begun, flow, passes };
};

// Effect 4.2.0 can cut a replay between asking for its step and that step being under way. The
// cut then reaches the step of the next replay, which the engine takes for one that suspended by
// itself: no wake is left, and the run never ends. A database that is slow now and then brings
// that moment about, for a run whose waits the engine ends.
it.effect("a run answered while it is paused ends, whatever the pace of its database", () => {
  const { begun, flow, passes } = paced();
  const { pace, seed } = pacing();
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows) {
      for (let at = 0; at < 100; at++) {
        seed(undefined);
        const { runId } = yield* workflows.start("paced", {}, { idempotencyKey: `${at}` });
        yield* workflows.waitFor(runId, (run) => run.status === "paused");
        yield* workflows.answer(runId, "sure", { choice: "Yes" });
        seed(at * 37);
        yield* workflows.resume(runId);
        const ended = yield* workflows
          .waitFor(runId, isOver)
          .pipe(Effect.timeoutOption("20 minutes"));
        const status = Option.getOrUndefined(ended)?.status;
        assert.deepStrictEqual([at, status, begun.get(runId)], [at, "completed", 2]);
      }
      assert.deepStrictEqual([...new Set(passes.values())], [1]);
    }),
    pace,
  );
});

it.effect("a run stopped as it is resumed ends, and its body does not go round", () => {
  const { flow, passes } = paced();
  const { pace, seed } = pacing();
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows) {
      for (let at = 0; at < 100; at++) {
        seed(undefined);
        const { runId } = yield* workflows.start("paced", {}, { idempotencyKey: `${at}` });
        yield* workflows.waitFor(runId, (run) => run.status === "paused");
        yield* workflows.answer(runId, "sure", { choice: "Yes" });
        seed(at * 37);
        yield* workflows.resume(runId);
        yield* turns(at * 4);
        yield* workflows.cancel(runId);
        yield* Effect.sleep("30 seconds");
        assert.strictEqual((yield* workflows.get(runId)).run.status, "cancelled");
      }
      assert.deepStrictEqual([...new Set(passes.values())], [1]);
    }),
    pace,
  );
});

it.effect("an end that comes as its run goes to sleep is not lost, nor used twice", () => {
  const did = new Map<string, Array<string>>();
  const replays = new Map<string, number>();
  let ending = Deferred.makeUnsafe<void>();
  const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, (_, { id }) =>
    Effect.suspend(() => {
      replays.set(id, (replays.get(id) ?? 0) + 1);
      const say = (what: string) => Effect.sync(() => (did.get(id)?.push(what), ""));
      return beside(
        step(
          "work",
          text,
          Effect.gen(function* () {
            yield* Deferred.succeed(ending, undefined);
            yield* turns(200);
            return "";
          }),
        ),
        beside(
          Effect.andThen(go, step("one", text, say("one"))),
          Effect.andThen(wait("again", text), step("two", text, say("two"))),
        ),
      );
    }),
  );
  const { pace, seed } = pacing();
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows) {
      const seen = { awake: 0, asleep: 0 };
      for (let at = 0; at < 120; at++) {
        ending = Deferred.makeUnsafe<void>();
        seed(at * 37);
        const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: `${at}` });
        did.set(runId, []);
        const signal = (name: string) =>
          workflows.signal({ runId, wait: name }, "on", { id: `${at}/${name}` });
        yield* Deferred.await(ending);
        yield* turns(at * 3);
        yield* signal("go");
        yield* turns((at % 7) * 9);
        yield* signal("again");
        const run = yield* workflows
          .waitFor(runId, isOver)
          .pipe(Effect.timeoutOption("10 minutes"));
        assert.deepStrictEqual(
          [at, Option.getOrUndefined(run)?.status, did.get(runId)?.toSorted()],
          [at, "completed", ["one", "two"]],
        );
        seen[replays.get(runId) === 1 ? "awake" : "asleep"]++;
      }
      // The instants tried are on both sides of the run going to sleep.
      assert.isAbove(seen.awake, 20);
      assert.isAbove(seen.asleep, 20);
    }),
    pace,
  );
});

it.effect.each([
  { name: "", every: undefined },
  { name: ", whatever the pace of its database", every: 40 },
  { name: ", on a slow database", every: 4 },
])("a version saved during a step a wait has woken runs each step once$name", ({ every }) => {
  const did = new Map<string, Array<string>>();
  let release = Deferred.makeUnsafe<void>();
  const flow = (code: string) =>
    workflow("flow", { version: 1, payload: Schema.Struct({}) }, (_, { id }) => {
      const say = (what: string) =>
        Effect.sync(() => (did.set(id, [...(did.get(id) ?? []), what]), ""));
      return beside(
        step("work", text, Effect.andThen(say("work"), Effect.as(Deferred.await(release), ""))),
        beside(
          Effect.andThen(go, step("one", text, say("one"))),
          Effect.andThen(
            ask("sure", { title: "Sure?", choices: ["Yes", "No"] }),
            step("two", text, Effect.andThen(say("two"), say(code))),
          ),
        ),
      );
    });
  const { pace, seed } = pacing(every);
  return serving(
    [flow("0")],
    Effect.fnUntraced(function* (workflows, _down, replace) {
      for (let at = 0; at < 60; at++) {
        release = Deferred.makeUnsafe<void>();
        const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: `${at}` });
        // Until its step has begun and both its waits are open.
        yield* Effect.sleep("5 seconds");
        if (every !== undefined) seed(at * 37);
        yield* workflows.signal({ runId, wait: "go" }, "on", { id: `${at}` });
        yield* turns((at % 11) * 20);
        yield* replace([flow(`${at + 1}`)]);
        yield* turns((at % 7) * 20);
        const answer = workflows.answer(runId, "sure", { choice: "Yes" });
        const end = Deferred.succeed(release, undefined);
        // The answer comes around the end of the step, on either side of it.
        const [first, second] = at % 2 === 0 ? [answer, end] : [end, answer];
        yield* first;
        yield* turns((at % 13) * 20);
        yield* second;
        const run = yield* workflows
          .waitFor(runId, isOver)
          .pipe(Effect.timeoutOption("10 minutes"));
        // What comes after the answer is on the version saved before it.
        assert.deepStrictEqual(
          [at, Option.getOrUndefined(run)?.status, did.get(runId)?.toSorted()],
          [at, "completed", [`${at + 1}`, "one", "two", "work"]],
        );
      }
    }),
    every === undefined ? undefined : pace,
  );
});

it.effect.each([
  { name: "race", raced: Effect.race },
  { name: "raceFirst", raced: Effect.raceFirst },
])("a sleep that begins as nothing else works is not slept through in a $name", ({ raced }) => {
  const did = new Map<string, Array<string>>();
  const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, (_, { id }) => {
    const say = (what: string) =>
      Effect.sync(() => (did.set(id, [...(did.get(id) ?? []), what]), ""));
    return raced(
      step("one", text, say("one")).pipe(
        Effect.andThen(sleep("short", "10 seconds")),
        Effect.andThen(step("two", text, say("two"))),
      ),
      sleep("long", "10 minutes"),
    );
  });
  const { pace, seed } = pacing(4);
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows) {
      for (let at = 0; at < 24; at++) {
        seed(at * 37);
        const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: `${at}` });
        yield* workflows.waitFor(runId, isOver);
        assert.deepStrictEqual([at, did.get(runId)], [at, ["one", "two"]]);
      }
    }),
    pace,
  );
});

it.effect("a run whose child's result does not fit pauses at once, beside a sleep", () => {
  const child = workflow("child", { version: 1, payload: Schema.Struct({}), ...text }, () =>
    Effect.succeed("done"),
  );
  // So long that what the run says of it is cut, which reads the secrets first.
  const misfit = Schema.String.check(Schema.makeFilter(() => "no ".repeat(1_000)));
  const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, () =>
    beside(invoke("child", { ...child, returns: misfit }, {}), sleep("long", "1 day")),
  );
  return serving(
    [flow, child],
    Effect.fnUntraced(function* (workflows) {
      const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: "a" });
      yield* Effect.sleep("10 minutes");
      const { run } = yield* workflows.get(runId);
      assert.strictEqual(run.status, "paused");
      assert.include(run.detail ?? "", "no no no");
    }),
  ).pipe(
    Effect.provideService(KnownSecrets.KnownSecrets, {
      mask: Effect.as(turns(50), KnownSecrets.maskOf(secretMask([]))),
    }),
  );
});

it.effect("an end the database refuses at first is used once, and its wait rests meanwhile", () => {
  const did: Array<string> = [];
  const say = (what: string) => Effect.sync(() => (did.push(what), ""));
  let statements = 0;
  /** Refuses writes from the moment the end of this wait is first saved. */
  let refused: { readonly name: string; readonly once: Deferred.Deferred<void> } | undefined;
  let down: (isDown: boolean) => Effect.Effect<void> = () => Effect.void;
  const flow = workflow("flow", { version: 1, payload: Schema.Struct({}) }, () =>
    beside(
      step("work", text, Effect.as(Effect.sleep("30 minutes"), "")),
      beside(
        Effect.andThen(go, step("one", text, say("one"))),
        Effect.andThen(sleep("nap", "10 minutes"), step("two", text, say("two"))),
      ),
    ),
  );
  return serving(
    [flow],
    Effect.fnUntraced(function* (workflows, setDown) {
      down = setDown;
      const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: "a" });
      yield* workflows.waitFor(runId, (run) => run.status === "waiting");
      const signal = workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      for (const [name, end] of [
        ["wait/go", Effect.ignore(Effect.sandbox(signal))],
        ["DurableClock/sleep/nap", Effect.void],
      ] as const) {
        const before = [...did];
        const once = Deferred.makeUnsafe<void>();
        refused = { name, once };
        const ending = yield* Effect.forkChild(end);
        yield* Deferred.await(once);
        yield* Effect.sleep("1 minute");
        assert.deepStrictEqual(did, before);
        const from = statements;
        yield* Effect.sleep("1 minute");
        assert.isBelow(statements - from, 100);
        yield* setDown(false);
        yield* Fiber.join(ending);
        yield* Effect.sleep("1 minute");
      }
      yield* signal;
      assert.deepStrictEqual(did, ["one", "two"]);
      const run = yield* workflows.waitFor(runId, isOver);
      assert.strictEqual(run.status, "completed");
      assert.deepStrictEqual(did, ["one", "two"]);
    }),
    (statement) => {
      statements++;
      const [query, values] = statement.compile();
      const refusal = refused;
      if (
        refusal === undefined ||
        !/INSERT OR IGNORE INTO "?cluster_messages/i.test(query) ||
        !values.some((value) => String(value).includes(refusal.name))
      ) {
        return Effect.succeed(statement);
      }
      refused = undefined;
      return Effect.as(
        Effect.andThen(down(true), Deferred.succeed(refusal.once, undefined)),
        statement,
      );
    },
  );
});

it.effect.each<{ readonly name: string; readonly early: boolean }>([
  { name: "a step won before its delay", early: true },
  { name: "its delay won", early: false },
])("a race that $name has the same winner after a restart", ({ early }) =>
  running(
    ({ say, work }) =>
      Effect.gen(function* () {
        const winner = yield* Effect.raceFirst(
          Effect.as(step("work", text, work), "step"),
          Effect.as(sleep("limit", "1 minute"), "delay"),
        );
        yield* step(
          `after the ${winner}`,
          text,
          say(`after the ${winner}`).pipe(Effect.andThen(Effect.sleep("5 minutes")), Effect.as("")),
        );
      }),
    Effect.fnUntraced(function* ({ did, release, restart, runId }) {
      if (early) yield* release;
      yield* Effect.sleep("2 minutes");
      const [end, after] = early
        ? ["work ends", "after the step"]
        : ["work cut", "after the delay"];
      assert.deepStrictEqual(did, ["work begins", end, after]);
      const next = yield* restart;
      const run = yield* next.waitFor(runId, isOver);
      assert.strictEqual(run.status, "completed");
      assert.deepStrictEqual(did, ["work begins", end, after, after]);
    }),
  ),
);
