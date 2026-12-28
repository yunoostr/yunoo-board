// A run is woken by the engine cutting its body short and replaying it. A step under way beside
// the wait that ended must go on through that, and give its result to the replay.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";
import { WorkflowEngine as Engine } from "effect/workflow";

import { runMigrations } from "../persistence/Migrations.ts";
import { ask } from "./workflowAgent.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import {
  type InRun,
  RunContext,
  sleep,
  step,
  wait,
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
  /** The second replay of the body stops at `hold` until the test lets it go. */
  const replayed = Deferred.makeUnsafe<void>();
  const letGo = Deferred.makeUnsafe<void>();
  let replays = 0;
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
    replayed: Deferred.await(replayed),
    letGo: Deferred.succeed(letGo, undefined),
    hold: Effect.suspend(() =>
      ++replays === 2
        ? Effect.andThen(Deferred.succeed(replayed, undefined), Deferred.await(letGo))
        : Effect.void,
    ),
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

it.effect("a run stopped just after a wake leaves nothing of its steps in memory", () => {
  let kept: Effect.Effect<string> = Effect.succeed("no replay");
  return running(
    ({ hold, work }) =>
      Effect.gen(function* () {
        const { inFlight, runId } = yield* RunContext;
        const replay = yield* Engine.WorkflowInstance;
        const at = { runId, action: "step/work", replay };
        kept = inFlight.apart(at, Effect.succeed("nothing kept"));
        yield* hold;
        yield* beside(step("work", text, work), go);
      }),
    Effect.fnUntraced(function* ({ did, letGo, release, replayed, runId, workflows }) {
      yield* workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      yield* replayed;
      yield* release;
      yield* Effect.sleep("1 second");
      assert.deepStrictEqual(did, ["work begins", "work ends"]);
      yield* workflows.cancel(runId);
      yield* letGo;
      yield* Effect.sleep("1 minute");
      assert.strictEqual(yield* kept, "nothing kept");
      assert.deepStrictEqual(did, ["work begins", "work ends"]);
    }),
  );
});

it.effect("a step that fails between two replays pauses its run once, and a resume runs it", () =>
  running(
    ({ hold, retried }) => Effect.andThen(hold, beside(step("work", text, retried), go)),
    Effect.fnUntraced(function* ({ did, fail, letGo, replayed, runId, workflows }) {
      yield* workflows.signal({ runId, wait: "go" }, "on", { id: "s" });
      yield* replayed;
      yield* fail;
      yield* workflows.waitFor(runId, (run) => run.status === "paused");
      yield* letGo;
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

it.effect.each<{ readonly name: string; readonly before: boolean }>([
  { name: "raced", before: false },
  // Its replay may see the delay win before it comes to the step again.
  { name: "raced after another step", before: true },
])("a delay that wins a race cuts the step $name", ({ before }) =>
  running(
    ({ say, work }) =>
      Effect.andThen(
        Effect.raceFirst(
          Effect.andThen(
            before ? step("before", text, Effect.succeed("")) : Effect.void,
            step("work", text, work),
          ),
          sleep("limit", "10 seconds"),
        ),
        step("next", text, Effect.as(say("next"), "")),
      ),
    Effect.fnUntraced(function* ({ did, release, runId, workflows }) {
      yield* workflows.waitFor(runId, isOver);
      yield* release;
      yield* Effect.sleep("1 minute");
      assert.sameMembers(did, ["work begins", "work cut", "next"]);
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

/** Many runs of `flow` on one server, one after the other. */
const serving = <E>(
  flow: WorkflowDefinition,
  use: (workflows: Workflows.Workflows["Service"]) => Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    const database = Layer.succeedContext(
      yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.provide(runMigrations(), database);
    const context = yield* Layer.build(
      WorkflowEngine.layer([flow]).pipe(
        Layer.provide(Layer.mock(WorkflowAgents)({})),
        Layer.provide(database),
        Layer.provide(NodeCrypto.layer),
      ),
    );
    yield* use(Context.get(context, Workflows.Workflows));
  }).pipe(Effect.scoped, Effect.raceFirst(clock(100_000)), Effect.provide(NodeServices.layer));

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
    flow,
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

// The engine can cut a replay after it asked for its step and before the step is under way. The
// cut then reaches the step of the next replay, which the engine takes for one that suspended by
// itself: no wake is left, and the run never ends. Effect 4.2.0 does this, and `cuttingLeft` runs
// such a replay again. A database that is slow now and then brings that moment about.
it.effect("a run answered while it is paused ends, whatever the pace of its database", () => {
  const begun = new Map<string, number>();
  const flow = workflow("paced", { version: 1, payload: Schema.Struct({}) }, (_, { id }) =>
    beside(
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
    ),
  );
  let pace: number | undefined;
  const paced: Statement.Transformer = (statement) => {
    if (pace === undefined) return Effect.succeed(statement);
    pace = (pace * 9301 + 49297) % 233280;
    return pace % 40 === 0 ? Effect.as(Effect.yieldNow, statement) : Effect.succeed(statement);
  };
  return serving(
    flow,
    Effect.fnUntraced(function* (workflows) {
      for (let seed = 0; seed < 100; seed++) {
        pace = undefined;
        const { runId } = yield* workflows.start("paced", {}, { idempotencyKey: `${seed}` });
        yield* workflows.waitFor(runId, (run) => run.status === "paused");
        yield* workflows.answer(runId, "sure", { choice: "Yes" });
        pace = seed * 37;
        yield* workflows.resume(runId);
        const ended = yield* workflows
          .waitFor(runId, isOver)
          .pipe(Effect.timeoutOption("20 minutes"));
        const status = Option.getOrUndefined(ended)?.status;
        assert.deepStrictEqual([seed, status, begun.get(runId)], [seed, "completed", 2]);
      }
    }),
  ).pipe(Effect.provideService(Statement.CurrentTransformer, paced));
});
