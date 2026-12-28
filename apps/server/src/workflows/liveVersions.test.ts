import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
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
import { makeStorageHealth, StorageHealth } from "./storageWait.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import { daily, every, Tick, webhook, WebhookRequest } from "./triggers.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import {
  type InRun,
  invoke,
  parked,
  sleep,
  step,
  type StepFailed,
  stop,
  subject,
  tags as tagged,
  title,
  wait,
  within,
  workflow,
  type WorkflowDefinition,
  type WorkflowStop,
} from "./workflow.ts";
import { agent, ask } from "./workflowAgent.ts";
import { pullRequests } from "./forgeApi.ts";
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
/** A bot that never ends what it began. */
const atWork: WorkflowAgents["Service"] = {
  start: (input) => Effect.succeed({ threadId: "thread", turnId: input.key }),
  uses: () => Effect.succeed({ used: [], unused: [] }),
  asked: () => Effect.succeed({ waitedMs: 0, waitingSince: null }),
  result: () => Effect.never,
  interrupt: () => Effect.succeed("stopped" as const),
};
/** An engine that is up on these definitions, and what changes them. */
const engineOn = Effect.fn("engineOn")(function* (
  on: Effect.Success<typeof database>,
  definitions: ReadonlyArray<WorkflowDefinition>,
  store?: typeof WorkflowStore.layer,
  agents = atWork,
) {
  const context = yield* Layer.build(
    WorkflowEngine.layer(definitions, store).pipe(
      Layer.provide(Layer.succeed(WorkflowAgents, agents)),
      Layer.provide(on),
      Layer.provide(NodeCrypto.layer),
    ),
  );
  const live = Option.getOrThrow(Context.getOption(context, Workflows.LiveVersions));
  return { workflows: Context.get(context, Workflows.Workflows), ...live };
});
const inTest = <A, E>(
  test: Effect.Effect<A, E, Effect.Services<typeof database> | NodeServices.NodeServices>,
) =>
  // Closed as the clock still runs: an engine that closes waits for the steps under way.
  test.pipe(Effect.scoped, ticking, Effect.provide(NodeServices.layer));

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

it.effect(
  "a workflow changed during a step ends it on the old code, once, then takes the new",
  () =>
    inTest(
      Effect.gen(function* () {
        const did: Array<string> = [];
        const { began, open, through } = yield* gate;
        const file = (code: string) =>
          workflow("changes", { version: 1, ...NOTHING }, () =>
            Effect.gen(function* () {
              const first = yield* noted(did, "slow", code, through);
              return `${first}, then ${yield* noted(did, "last", code, Effect.void)}`;
            }),
          );
        const { workflows, replace } = yield* engineOn(yield* database, [file("old")]);
        const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
        yield* began;
        yield* replace([file("new")]);
        yield* Effect.sleep("2 minutes");
        yield* open;
        assert.strictEqual(yield* resultOf(workflows, runId), "old, then new");
        assert.deepStrictEqual(did, ["slow on old", "last on new"]);
      }),
    ),
);

const question = (choices: ReadonlyArray<string>) =>
  Effect.map(
    ask("ok", { title: "Ship it?", choices }),
    Option.match({ onNone: () => "nobody", onSome: ({ choice }) => choice }),
  );
/** A run changed from `old` to `next` while the step before them is under way, which then ends. */
const changedBefore = Effect.fn("changedBefore")(function* (
  old: Effect.Effect<string, StepFailed | WorkflowStop, InRun>,
  next: typeof old,
  others: ReadonlyArray<WorkflowDefinition> = [],
) {
  const { began, open, through } = yield* gate;
  const file = (after: typeof old) =>
    workflow("changes", { version: 1, ...NOTHING }, () =>
      Effect.andThen(step("slow", { returns: Schema.Void }, through), after),
    );
  const { workflows, replace } = yield* engineOn(yield* database, [file(old), ...others]);
  const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
  yield* began;
  yield* replace([file(next), ...others]);
  yield* open;
  yield* Effect.sleep("30 seconds");
  return { workflows, runId };
});

it.effect("a question changed during the step before it is asked, and answered, as it is now", () =>
  inTest(
    Effect.gen(function* () {
      const { runId, workflows } = yield* changedBefore(
        question(["yes", "no"]),
        question(["ship", "hold"]),
      );
      const refused = yield* Effect.exit(workflows.answer(runId, "ok", { choice: "yes" }));
      assert.isTrue(Exit.isFailure(refused));
      yield* workflows.answer(runId, "ok", { choice: "ship" });
      assert.strictEqual(yield* resultOf(workflows, runId), "ship");
    }),
  ),
);

it.effect("a pause changed during the step before it lasts as long as it does now", () =>
  inTest(
    Effect.gen(function* () {
      const { runId, workflows } = yield* changedBefore(
        Effect.as(sleep("nap", "3 days"), "old"),
        Effect.as(sleep("nap", "1 minute"), "new"),
      );
      assert.strictEqual(yield* resultOf(workflows, runId), "new");
    }),
  ),
);

it.effect("a question open as its workflow is changed stays as it was asked", () =>
  inTest(
    Effect.gen(function* () {
      const file = (code: string, choices: ReadonlyArray<string>) =>
        workflow("changes", { version: 1, ...NOTHING }, () =>
          Effect.map(question(choices), (said) => `${said} on ${code}`),
        );
      const { workflows, replace } = yield* engineOn(yield* database, [file("old", ["yes", "no"])]);
      const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
      yield* workflows.waitFor(runId, (run) => run.status === "waiting");
      yield* replace([file("new", ["yes", "later"])]);
      yield* Effect.sleep("1 minute");
      const later = yield* Effect.exit(workflows.answer(runId, "ok", { choice: "later" }));
      assert.isTrue(Exit.isFailure(later));
      yield* workflows.answer(runId, "ok", { choice: "yes" });
      assert.strictEqual(yield* resultOf(workflows, runId), "yes on new");
    }),
  ),
);

const child = waits("child");
/** All that a body can begin, each telling `code` in what is kept of the run. */
const begins = {
  step: (code) => step(code, { returns: Schema.Void }, Effect.void),
  "step.try": (code) => step.try(code, { returns: Schema.Void }, Effect.void),
  wait: (code) => wait(code, { returns: Schema.String }),
  question: (code) => ask("ok", { title: code, choices: ["yes"] }),
  sleep: (code) => sleep(code, "1 day"),
  bot: (code) => agent(code, { brief: "Do it.", project: "p" }),
  "pull request": (code) =>
    pullRequests.wait(
      code,
      { project: "p", url: "https://github.com/me/app/pull/1" },
      { until: "merged" },
    ),
  "another workflow": (code) => invoke(code, child, {}),
  place: (code) => within(code, { limit: 1 }, Effect.void),
  title: (code) => title(code),
  tags: (code) => tagged([code]),
  subject: (code) => subject({ threadId: code }),
  end: () => Effect.void,
} satisfies Record<
  string,
  (code: string) => Effect.Effect<unknown, StepFailed | WorkflowStop, InRun>
>;

it.effect.each(Object.keys(begins) as ReadonlyArray<keyof typeof begins>)(
  "what follows a step under way as its workflow is changed begins on the new code: %s",
  (what) =>
    inTest(
      Effect.gen(function* () {
        const after = (code: string) => Effect.as(begins[what](code), code);
        const { runId, workflows } = yield* changedBefore(after("old code"), after("new code"), [
          child,
        ]);
        const kept = JSON.stringify(yield* workflows.get(runId));
        assert.include(kept, "new code");
        assert.notInclude(kept, "old code");
      }),
    ),
);

it.effect("a run changed as it starts another one does not wait for it on the old code", () =>
  inTest(
    Effect.gen(function* () {
      const { began, open, through } = yield* gate;
      const store = Layer.effect(
        WorkflowStore.WorkflowStore,
        Effect.map(WorkflowStore.make, (real) => ({
          ...real,
          runStarted: (run: Parameters<typeof real.runStarted>[0]) =>
            Effect.andThen(run.parent === undefined ? Effect.void : through, real.runStarted(run)),
        })),
      );
      const file = (after: Effect.Effect<unknown, StepFailed | WorkflowStop, InRun>) =>
        workflow("changes", { version: 1, ...NOTHING }, () => Effect.as(after, "over"));
      const { workflows, replace } = yield* engineOn(
        yield* database,
        [file(invoke("other", child, {})), child],
        store,
      );
      const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
      yield* began;
      yield* replace([file(Effect.void), child]);
      yield* open;
      assert.strictEqual(yield* resultOf(workflows, runId), "over");
    }),
  ),
);

type Body = Effect.Effect<unknown, StepFailed | WorkflowStop, InRun>;
/**
 * A run with a slow step under way in the pool `prod`, of one place, that another run waits for. Its
 * workflow is changed from `old` to `next`, and the step ends.
 */
const inPool = Effect.fn("inPool")(function* (
  log: Array<string>,
  old: (slow: Body) => Body,
  next: typeof old,
) {
  const { began, open, through } = yield* gate;
  const file = (body: typeof old) =>
    workflow("changes", { version: 1, ...NOTHING }, () =>
      Effect.as(body(noted(log, "slow", "first", through)), "over"),
    );
  const second = workflow("second", { version: 1, ...NOTHING }, () =>
    within("prod", { limit: 1 }, noted(log, "deploy", "second", Effect.void)),
  );
  const { workflows, replace } = yield* engineOn(yield* database, [file(old), second]);
  const first = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
  yield* began;
  const other = yield* workflows.start("second", {}, { idempotencyKey: "b" });
  yield* workflows.waitFor(other.runId, (run) => run.status === "waiting");
  yield* replace([file(next), second]);
  yield* open;
  return { workflows, first: first.runId, second: other.runId };
});
const inProd = (body: Body) => within("prod", { limit: 1 }, body);
/** Long enough for the other run to begin meanwhile, if it could. */
const deploys = (log: Array<string>, ends: Effect.Effect<void> = Effect.void) =>
  step(
    "deploy",
    { returns: Schema.Void },
    Effect.gen(function* () {
      log.push("deploy on first");
      yield* Effect.sleep("1 minute");
      log.push("deployed on first");
      yield* ends;
    }),
  );
const ONE_BY_ONE = ["slow on first", "deploy on first", "deployed on first", "deploy on second"];

it.effect.each(["ends", "stops"] as const)(
  "a place is kept for what is added to its work, which %s on the old code",
  (how) =>
    inTest(
      Effect.gen(function* () {
        const log: Array<string> = [];
        const { first, second, workflows } = yield* inPool(
          log,
          (slow) => inProd(how === "ends" ? slow : Effect.andThen(slow, stop("No."))),
          (slow) => inProd(Effect.andThen(slow, deploys(log))),
        );
        assert.strictEqual(yield* resultOf(workflows, first), "over");
        assert.strictEqual(yield* resultOf(workflows, second), "second");
        assert.deepStrictEqual(log, ONE_BY_ONE);
      }),
    ),
);

it.effect.each(["ends", "pauses"] as const)(
  "a place the new code does not ask for is given back as the run %s",
  (how) =>
    inTest(
      Effect.gen(function* () {
        const log: Array<string> = [];
        const fails = how === "pauses" ? Effect.die(new Error("It broke.")) : Effect.void;
        const { first, second, workflows } = yield* inPool(log, inProd, (slow) =>
          Effect.andThen(slow, deploys(log, fails)),
        );
        assert.strictEqual(yield* resultOf(workflows, second), "second");
        assert.deepStrictEqual(log, ONE_BY_ONE);
        const { status } = (yield* workflows.get(first)).run;
        assert.strictEqual(status, how === "ends" ? "completed" : "paused");
      }),
    ),
);

it.effect("an outage is given back once, whatever changes come right after it", () =>
  inTest(
    Effect.gen(function* () {
      const health = makeStorageHealth();
      const given: Array<number> = [];
      const store = Layer.effect(
        WorkflowStore.WorkflowStore,
        Effect.map(WorkflowStore.make, (real) => ({
          ...real,
          deadlinesMoved: (outage: Parameters<typeof real.deadlinesMoved>[0]) => {
            given.push(outage.id);
            return Effect.andThen(Effect.sleep("2 seconds"), real.deadlinesMoved(outage));
          },
        })),
      );
      const { replace } = yield* engineOn(yield* database, [waits("one")], store).pipe(
        Effect.provideService(StorageHealth, health),
      );
      yield* Effect.sleep("1 minute");
      yield* health.refused;
      yield* replace([waits("one"), waits("two")]);
      yield* replace([waits("one"), waits("three")]);
      yield* Effect.sleep("1 minute");
      assert.deepStrictEqual(given, [1]);
    }),
  ),
);

/**
 * A run with a slow step under way, and beside it a short one that has one more after it, once
 * its workflow was changed and the short step is over. Then it waits for two words, one by one.
 */
const heldBySlow = Effect.fn("heldBySlow")(function* (made: "again" | "fixed" = "again") {
  const did: Array<string> = [];
  const [short, slow] = [yield* gate, yield* gate];
  const word = (name: string) =>
    Effect.map(
      wait(name, { returns: Schema.String, timeout: "1 minute" }),
      Option.getOrElse(() => "nothing"),
    );
  const file = (code: string): WorkflowDefinition => ({
    ...workflow("changes", { version: 1, ...NOTHING }, () =>
      Effect.gen(function* () {
        const [first] = yield* Effect.all(
          [
            noted(did, "slow", code, slow.through),
            Effect.andThen(
              noted(did, "short", code, short.through),
              noted(did, "next", code, Effect.void),
            ),
          ],
          { concurrency: "unbounded" },
        );
        const words = [yield* word("go"), yield* word("again")];
        return `${first}, ${words.join(", ")}, ${yield* noted(did, "last", code, Effect.void)}`;
      }),
    ),
    ...(made === "fixed" ? { fixed: true } : {}),
  });
  const engine = yield* engineOn(yield* database, [file("old"), waits("beside")]);
  const { runId } = yield* engine.workflows.start("changes", {}, { idempotencyKey: "a" });
  yield* Effect.all([slow.began, short.began]);
  yield* engine.replace([file("new"), waits("beside"), waits("beside", 2)]);
  yield* short.open;
  yield* Effect.sleep("2 minutes");
  return { ...engine, did, runId, open: slow.open };
});

it.effect("the step after one of two at a time waits for the other, which is not cut", () =>
  inTest(
    Effect.gen(function* () {
      const { did, open, runId, workflows } = yield* heldBySlow();
      assert.sameMembers(did, ["slow on old", "short on old"]);
      yield* open;
      assert.strictEqual(yield* resultOf(workflows, runId), "old, nothing, nothing, new");
      assert.sameMembers(did, ["slow on old", "short on old", "next on new", "last on new"]);
    }),
  ),
);

it.effect("a version that never changes waits for nothing when it is made again", () =>
  inTest(
    Effect.gen(function* () {
      const { did, open } = yield* heldBySlow("fixed");
      assert.sameMembers(did, ["slow on old", "short on old", "next on old"]);
      yield* open;
    }),
  ),
);

it.effect("a run stops at once while it waits for a step to take the new code", () =>
  inTest(
    Effect.gen(function* () {
      const { did, open, runId, workflows } = yield* heldBySlow();
      const from = yield* Clock.currentTimeMillis;
      assert.isTrue(yield* workflows.cancel(runId, "enough"));
      const took = (yield* Clock.currentTimeMillis) - from;
      assert.isAtMost(took, 10_000);
      assert.strictEqual((yield* workflows.get(runId)).run.status, "cancelled");
      yield* open;
      yield* Effect.sleep("5 minutes");
      assert.sameMembers(did, ["slow on old", "short on old"]);
      assert.strictEqual((yield* workflows.get(runId)).run.status, "cancelled");
    }),
  ),
);

it.effect("a signal that comes while a run waits for a step is kept, and used once", () =>
  inTest(
    Effect.gen(function* () {
      const { did, open, runId, workflows } = yield* heldBySlow();
      const send = workflows.signal({ runId, wait: "go" }, "go on", { id: "s" });
      assert.strictEqual(yield* send, "buffered");
      // Sent again, it is the one that is kept already.
      assert.strictEqual(yield* send, "buffered");
      yield* Effect.sleep("2 minutes");
      yield* open;
      assert.strictEqual(yield* resultOf(workflows, runId), "old, go on, nothing, new");
      assert.strictEqual(yield* send, "already_delivered");
      assert.sameMembers(did, ["slow on old", "short on old", "next on new", "last on new"]);
    }),
  ),
);

it.effect("an answer to a question open while a run waits for a step is used once", () =>
  inTest(
    Effect.gen(function* () {
      const did: Array<string> = [];
      const [short, slow] = [yield* gate, yield* gate];
      const file = (code: string) =>
        workflow("changes", { version: 1, ...NOTHING }, () =>
          Effect.gen(function* () {
            const [, , said] = yield* Effect.all(
              [
                noted(did, "slow", code, slow.through),
                Effect.andThen(
                  noted(did, "short", code, short.through),
                  noted(did, "next", code, Effect.void),
                ),
                Effect.tap(ask("ok", { title: "Ship it?", choices: ["yes", "no"] }), () =>
                  noted(did, "told", code, Effect.void),
                ),
              ],
              { concurrency: "unbounded" },
            );
            return Option.match(said, { onNone: () => "nobody", onSome: ({ choice }) => choice });
          }),
        );
      const { workflows, replace } = yield* engineOn(yield* database, [file("old")]);
      const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
      yield* Effect.all([slow.began, short.began]);
      yield* Effect.sleep("1 minute");
      yield* replace([file("new")]);
      yield* short.open;
      yield* Effect.sleep("1 minute");
      yield* workflows.answer(runId, "ok", { choice: "yes" });
      yield* Effect.sleep("1 minute");
      yield* slow.open;
      assert.strictEqual(yield* resultOf(workflows, runId), "yes");
      // How often the slow step ran is left out: what ends a wait beside a step cuts the step,
      // whether or not its workflow was changed.
      assert.sameMembers(
        did.filter((each) => !each.startsWith("slow")),
        ["short on old", "next on new", "told on new"],
      );
    }),
  ),
);

it.effect.each(["wait", "sleep", "question", "bot"] as const)(
  "a %s beside a step holds nothing back once the workflow is changed",
  (what) =>
    inTest(
      Effect.gen(function* () {
        const did: Array<string> = [];
        const { began, open, through } = yield* gate;
        const beside: Record<typeof what, Effect.Effect<void, StepFailed | WorkflowStop, InRun>> = {
          wait: Effect.asVoid(wait("go", { returns: Schema.String })),
          sleep: sleep("nap", "3 days"),
          question: Effect.asVoid(ask("ok", { title: "Ship it?", choices: ["yes", "no"] })),
          bot: Effect.asVoid(agent("work", { brief: "Do it.", project: "p" })),
        };
        const file = (code: string) =>
          workflow("changes", { version: 1, ...NOTHING }, () =>
            Effect.as(
              Effect.all(
                [
                  beside[what],
                  Effect.andThen(
                    noted(did, "short", code, through),
                    noted(did, "next", code, Effect.void),
                  ),
                ],
                { concurrency: "unbounded" },
              ),
              "done",
            ),
          );
        const { workflows, replace } = yield* engineOn(yield* database, [file("old")]);
        const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
        yield* began;
        yield* Effect.sleep("1 minute");
        yield* replace([file("new")]);
        yield* open;
        yield* Effect.sleep("1 minute");
        assert.deepStrictEqual(did, ["short on old", "next on new"]);
        assert.strictEqual((yield* workflows.get(runId)).run.status, "waiting");
      }),
    ),
);

/** What ends while a step beside it works, how, and what the run makes of it. */
const waysToEnd: ReadonlyArray<{
  readonly name: string;
  readonly until: Effect.Effect<unknown, StepFailed | WorkflowStop, InRun>;
  readonly end: (runId: string, workflows: Workflows.Workflows["Service"]) => Effect.Effect<void>;
}> = [
  {
    name: "a wait",
    until: wait("it", { returns: Schema.String }),
    end: (runId, { signal }) =>
      Effect.orDie(Effect.asVoid(signal({ runId, wait: "it" }, "on", { id: "s" }))),
  },
  {
    name: "a question",
    until: ask("it", { title: "Ship it?", choices: ["yes", "no"] }),
    end: (runId, { answer }) => Effect.orDie(Effect.asVoid(answer(runId, "it", { choice: "yes" }))),
  },
  { name: "a sleep", until: sleep("it", "10 minutes"), end: () => Effect.sleep("10 minutes") },
  {
    name: "a bot",
    until: agent("it", { brief: "Do it.", project: "p" }),
    end: () => Effect.sleep("10 minutes"),
  },
];
/** Its bot is done after ten minutes. */
const atWorkFor10: WorkflowAgents["Service"] = {
  ...atWork,
  result: () =>
    Effect.as(Effect.sleep("10 minutes"), {
      ending: "completed" as const,
      detail: "",
      reply: "done",
    }),
};
/** A run whose workflow is changed while a step works, after which `way` ends beside that step. */
const endedBeside = Effect.fn("endedBeside")(function* (
  way: (typeof waysToEnd)[number],
  body: (slow: Body, next: Body) => Body,
) {
  const did: Array<string> = [];
  const { began, open, through } = yield* gate;
  const file = (code: string) =>
    workflow("changes", { version: 1, ...NOTHING }, () =>
      Effect.as(
        body(noted(did, "slow", code, through), noted(did, "next", code, Effect.void)),
        code,
      ),
    );
  const engine = yield* engineOn(yield* database, [file("old")], undefined, atWorkFor10);
  const { runId } = yield* engine.workflows.start("changes", {}, { idempotencyKey: "a" });
  yield* began;
  yield* Effect.sleep("1 minute");
  yield* engine.replace([file("new")]);
  yield* way.end(runId, engine.workflows);
  yield* Effect.sleep("1 minute");
  return { ...engine, did, open, runId };
});
const statusOf = (workflows: Workflows.Workflows["Service"], runId: string) =>
  Effect.map(workflows.get(runId), ({ steps }) =>
    steps.map(({ name, status, attempts }) => `${name} ${status} ${attempts}`).toSorted(),
  );

it.effect.each(waysToEnd)(
  "$name that ends beside a step, its workflow changed, is over once and cuts nothing",
  (way) =>
    inTest(
      Effect.gen(function* () {
        const { did, open, runId, workflows } = yield* endedBeside(way, (slow, next) =>
          Effect.all([slow, Effect.andThen(way.until, next)], { concurrency: "unbounded" }),
        );
        assert.deepStrictEqual(did, ["slow on old"]);
        yield* open;
        assert.strictEqual(yield* resultOf(workflows, runId), "new");
        assert.deepStrictEqual(did, ["slow on old", "next on new"]);
        assert.deepStrictEqual(yield* statusOf(workflows, runId), [
          "it completed 1",
          "next completed 1",
          "slow completed 1",
        ]);
      }),
    ),
);

// A bot's end is for the newest code to read, so it comes after the step it is raced with.
it.effect.each(waysToEnd.filter(({ name }) => name !== "a bot"))(
  "$name that ends first in a race still wins it at once",
  (way) =>
    inTest(
      Effect.gen(function* () {
        const { did, runId, workflows } = yield* endedBeside(way, (slow, next) =>
          Effect.andThen(Effect.raceFirst(slow, way.until), next),
        );
        assert.strictEqual(yield* resultOf(workflows, runId), "new");
        assert.deepStrictEqual(did, ["slow on old", "next on new"]);
      }),
    ),
);

it.effect.each(waysToEnd)(
  "$name that ends beside a step is told, though another wait goes on",
  (way) =>
    inTest(
      Effect.gen(function* () {
        const { open, runId, workflows } = yield* endedBeside(way, (slow) =>
          Effect.all([slow, way.until, sleep("long", "3 days")], { concurrency: "unbounded" }),
        );
        yield* open;
        yield* Effect.sleep("2 minutes");
        assert.deepStrictEqual(yield* statusOf(workflows, runId), [
          "it completed 1",
          "long running 1",
          "slow completed 1",
        ]);
      }),
    ),
);

const asRead = (value: Option.Option<{ readonly choice: string } | string | number>) =>
  Option.match(value, {
    onNone: () => "nothing",
    onSome: (it) => (typeof it === "object" ? it.choice : `${it}`),
  });
it.effect.each<{
  readonly name: string;
  readonly until: (code: string) => Effect.Effect<string, StepFailed, InRun>;
  readonly end: (
    runId: string,
    value: "old" | "new",
    workflows: Workflows.Workflows["Service"],
  ) => Effect.Effect<void>;
}>([
  {
    name: "a value",
    until: (code) =>
      code === "old"
        ? Effect.map(wait("it", { returns: Schema.String }), asRead)
        : Effect.map(
            wait("it", { returns: Schema.NumberFromString.check(Schema.isFinite()) }),
            asRead,
          ),
    end: (runId, value, { signal }) =>
      Effect.orDie(
        Effect.asVoid(
          signal({ runId, wait: "it" }, value === "old" ? "word" : "12", { id: value }),
        ),
      ),
  },
  {
    name: "a choice",
    until: (code) => Effect.map(ask("it", { title: "Ship it?", choices: ["yes", code] }), asRead),
    end: (runId, choice, { answer }) => Effect.orDie(answer(runId, "it", { choice })),
  },
])("$name only the old code can read, given beside a step, is asked for again", ({ until, end }) =>
  inTest(
    Effect.gen(function* () {
      const did: Array<string> = [];
      const { began, open, through } = yield* gate;
      const file = (code: string) =>
        workflow("changes", { version: 1, ...NOTHING }, () =>
          Effect.map(
            Effect.all([noted(did, "slow", code, through), until(code)], {
              concurrency: "unbounded",
            }),
            ([, read]) => `${read} on ${code}`,
          ),
        );
      const { workflows, replace } = yield* engineOn(yield* database, [file("old")]);
      const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
      yield* began;
      yield* Effect.sleep("1 minute");
      yield* replace([file("new")]);
      yield* end(runId, "old", workflows);
      yield* Effect.sleep("1 minute");
      yield* open;
      yield* Effect.sleep("1 minute");
      assert.strictEqual((yield* workflows.get(runId)).run.status, "waiting");
      yield* end(runId, "new", workflows);
      assert.include(["12 on new", "new on new"], yield* resultOf(workflows, runId));
      assert.deepStrictEqual(did, ["slow on old"]);
      assert.deepStrictEqual(yield* statusOf(workflows, runId), [
        "it completed 2",
        "slow completed 1",
      ]);
    }),
  ),
);

it.effect("a run takes the new code whatever its body makes of a branch that waits for it", () =>
  inTest(
    Effect.gen(function* () {
      const did: Array<string> = [];
      const [short, slow] = [yield* gate, yield* gate];
      const file = (code: string) =>
        workflow("changes", { version: 1, ...NOTHING }, () =>
          Effect.as(
            Effect.all(
              [
                noted(did, "slow", code, slow.through),
                Effect.race(
                  Effect.andThen(
                    noted(did, "short", code, short.through),
                    noted(did, "next", code, Effect.void),
                  ),
                  // Nothing the engine knows of: it would keep the body from ending.
                  Effect.never,
                ),
              ],
              { concurrency: "unbounded" },
            ),
            code,
          ),
        );
      const { workflows, replace } = yield* engineOn(yield* database, [file("old")]);
      const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
      yield* Effect.all([slow.began, short.began]);
      yield* replace([file("new")]);
      yield* short.open;
      yield* Effect.sleep("1 minute");
      assert.sameMembers(did, ["slow on old", "short on old"]);
      yield* slow.open;
      assert.strictEqual(yield* resultOf(workflows, runId), "new");
      assert.sameMembers(did, ["slow on old", "short on old", "next on new"]);
    }),
  ),
);

it.effect(
  "a step that fails as another branch waits to take the new code pauses its run once",
  () =>
    inTest(
      Effect.gen(function* () {
        const did: Array<string> = [];
        const [short, slow] = [yield* gate, yield* gate];
        let tries = 0;
        const file = (code: string) =>
          workflow("changes", { version: 1, ...NOTHING }, () =>
            Effect.as(
              Effect.all(
                [
                  noted(
                    did,
                    "slow",
                    code,
                    Effect.suspend(() =>
                      ++tries === 1
                        ? Effect.andThen(slow.through, Effect.die(new Error("It broke.")))
                        : Effect.void,
                    ),
                  ),
                  Effect.andThen(
                    noted(did, "short", code, short.through),
                    noted(did, "next", code, Effect.void),
                  ),
                ],
                { concurrency: "unbounded" },
              ),
              code,
            ),
          );
        const { workflows, replace } = yield* engineOn(yield* database, [file("old")]);
        const { runId } = yield* workflows.start("changes", {}, { idempotencyKey: "a" });
        yield* Effect.all([slow.began, short.began]);
        yield* replace([file("new")]);
        yield* short.open;
        yield* Effect.sleep("1 minute");
        yield* slow.open;
        yield* Effect.sleep("5 minutes");
        const { run } = yield* workflows.get(runId);
        assert.deepStrictEqual([run.status, run.pauses], ["paused", 1]);
        assert.sameMembers(
          did.filter((each) => each !== "next on new"),
          ["slow on old", "short on old"],
        );
        assert.isTrue(yield* workflows.resume(runId));
        assert.strictEqual(yield* resultOf(workflows, runId), "new");
        assert.sameMembers(did, ["slow on old", "short on old", "slow on new", "next on new"]);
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
        yield* workflows.signal({ runId: run, wait: "go" }, "gone on", { id: run });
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
      const all = [
        [triggered("timed", 1, [every("1 hour")]), called(1, "in"), waits("beside")],
        [
          triggered("timed", 2, [every("2 hours"), daily("09:00")]),
          called(1, "in"),
          waits("beside"),
        ],
        [called(2, "other"), called(1, "in"), waits("beside", 2), waits("beside")],
        [
          triggered("timed", 2, [every("1 hour")]),
          waits("beside"),
          parked(waits("beside", 2)),
          called(1, "in"),
        ],
      ];
      /** One engine at a time: two on one database would each store their own schedules. */
      const saidBy = (first: (typeof all)[number], then?: (typeof all)[number]) =>
        Effect.scoped(
          Effect.gen(function* () {
            const engine = yield* engineOn(on, first);
            yield* engine.workflows.start("beside", {}, { idempotencyKey: "a", version: 1 });
            yield* Effect.sleep("1 minute");
            if (then !== undefined) yield* engine.replace(then);
            yield* Effect.sleep("1 minute");
            return yield* said(engine, on);
          }),
        );
      const triggers = [];
      for (const [at, then] of all.entries()) {
        if (at === 0) continue;
        const changed = yield* saidBy(all[at - 1]!, then);
        assert.deepStrictEqual(changed, yield* saidBy(then));
        triggers.push(changed.triggers.map((row) => row.trigger_id));
      }
      assert.deepStrictEqual(
        triggers.map((each) => each.length),
        [2, 0, 1],
      );
    }),
  ),
);

it.effect("calls and schedules reach the newest version from the change on", () =>
  inTest(
    Effect.gen(function* () {
      const did: Array<string> = [];
      const timed = (version: number, interval: Parameters<typeof every>[0]) =>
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
        // Those taken away leave as the engine next looks for runs on them.
        yield* Effect.sleep("1 minute");
        assert.sameMembers([...(yield* engine.tags)], ["timed@2", "called@2", "other@1"]);
      }),
    ),
);
