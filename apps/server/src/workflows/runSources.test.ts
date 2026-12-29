// Where what a run was given comes from is kept with it: who may read the run is told from that.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { runMigrations } from "../persistence/Migrations.ts";
import {
  cancel,
  type InStep,
  runs,
  signal,
  signalAll,
  start,
  store,
  type StoreValueError,
  withdraw,
} from "./stepServices.ts";
import { ask } from "./workflowAgent.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import { invoke, step, wait, workflow } from "./workflow.ts";
import type { WorkflowError } from "./Workflows.ts";
import * as Workflows from "./Workflows.ts";

const text = { returns: Schema.String };
const none = { payload: Schema.Struct({}) };
const kept = store.entry("kept/one", Schema.String);

const waiting = workflow("waiting", { version: 1, ...none }, () => Effect.asVoid(wait("go", text)));
const listening = workflow("listening", { version: 1, ...none }, () =>
  Effect.asVoid(wait("go", { ...text, channel: "news" })),
);
const asking = workflow("asking", { version: 1, ...none }, () =>
  Effect.asVoid(ask("may", { title: "May it go on?", choices: ["yes", "no"] })),
);
const nothing = workflow("nothing", { version: 1, ...none }, () => Effect.void);
const invoking = workflow("invoking", { version: 1, ...none }, () => invoke("child", nothing, {}));

const Act = Schema.Literals([
  "start",
  "signal",
  "signalAll",
  "cancel",
  "withdraw",
  "read",
  "readAll",
  "readNothing",
  "write",
  "readUndone",
  "list",
  "listItself",
]);
type Act = typeof Act.Type;
/** What the only step of a run of `acting` does, by the name it is started with. */
const acts: Readonly<
  Record<
    Act,
    (runId: string) => Effect.Effect<void, string | StoreValueError | WorkflowError, InStep>
  >
> = {
  start: () => Effect.asVoid(start(nothing, {}, { key: "started" })),
  signal: (runId: string) => Effect.asVoid(signal({ runId, wait: "go" }, "on")),
  signalAll: () => Effect.asVoid(signalAll({ channel: "news" }, "on")),
  cancel: (runId: string) => cancel(runId, "no need"),
  withdraw: (runId: string) =>
    Effect.asVoid(withdraw({ run: runId, name: "may", reason: "no need" })),
  read: () => Effect.asVoid(kept.get),
  readAll: () => Effect.asVoid(store.entries("kept/", Schema.String)),
  readNothing: () => Effect.asVoid(store.entry("other", Schema.String).get),
  write: () => kept.set("mine"),
  readUndone: () =>
    store.transaction(Effect.flatMap(kept.get, (value) => Effect.fail(`read ${String(value)}`))),
  list: () => Effect.asVoid(runs({ workflow: "waiting" })),
  listItself: () => Effect.asVoid(runs({ workflow: "acting" })),
};
const acting = workflow(
  "acting",
  { version: 1, payload: Schema.Struct({ act: Act, on: Schema.String }) },
  ({ act, on }) => step.try("act", { returns: Schema.Void, retry: { times: 0 } }, acts[act](on)),
);

const isOver = (run: { readonly endedAt: string | null }) => run.endedAt !== null;
const isWaiting = (run: { readonly status: string }) => run.status === "waiting";

const serving = <E>(
  use: (given: {
    readonly workflows: Workflows.Workflows["Service"];
    /** Where what a run was started with comes from, then what it was given since. */
    readonly sourcesOf: (
      runId: string,
    ) => Effect.Effect<readonly [string | null, ReadonlyArray<string>]>;
    /** A run of a workflow of these that waits. */
    readonly open: (name: string) => Effect.Effect<string>;
    /** Runs that step of `acting` to its end. */
    readonly acted: (act: Act, on?: string) => Effect.Effect<string>;
  }) => Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    const database = Layer.succeedContext(
      yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.provide(runMigrations(), database);
    const context = yield* Layer.build(
      WorkflowEngine.layer([waiting, listening, asking, nothing, invoking, acting]).pipe(
        Layer.provide(Layer.mock(WorkflowAgents)({})),
        Layer.provideMerge(database),
        Layer.provide(NodeCrypto.layer),
      ),
    );
    const workflows = Context.get(context, Workflows.Workflows);
    const sql = Context.get(context, SqlClient.SqlClient);
    yield* use({
      workflows,
      sourcesOf: Effect.fnUntraced(function* (runId) {
        const [run] = yield* sql<{ readonly by: string | null }>`
          SELECT started_by AS "by" FROM workflow_runs WHERE run_id = ${runId}
        `;
        const feeds = yield* sql<{ readonly source: string }>`
          SELECT source FROM workflow_run_feeds WHERE run_id = ${runId} ORDER BY source
        `;
        return [run!.by, feeds.map(({ source }) => source)] as const;
      }, Effect.orDie),
      open: Effect.fnUntraced(function* (name) {
        const { runId } = yield* workflows.start(
          name,
          {},
          { idempotencyKey: `${name} open`, from: "own" },
        );
        yield* workflows.waitFor(runId, isWaiting);
        return runId;
      }, Effect.orDie),
      acted: Effect.fnUntraced(function* (act, on = "") {
        const { runId } = yield* workflows.start(
          "acting",
          { act, on },
          { idempotencyKey: act, from: "thread:starter" },
        );
        yield* workflows.waitFor(runId, isOver);
        return runId;
      }, Effect.orDie),
    });
  }).pipe(
    Effect.scoped,
    // The engine wakes on the clock.
    Effect.raceFirst(
      TestClock.adjust("1 second").pipe(
        Effect.repeat({ times: 1_000 }),
        Effect.andThen(Effect.die("The run is stuck.")),
      ),
    ),
    Effect.provide(NodeServices.layer),
  );

it.effect("a run keeps who started it, and a second start under its key changes nothing", () =>
  serving(({ workflows, sourcesOf }) =>
    Effect.gen(function* () {
      const first = yield* workflows.start(
        "nothing",
        {},
        { idempotencyKey: "a", from: "thread:one" },
      );
      yield* workflows.start("nothing", {}, { idempotencyKey: "a", from: "thread:two" });
      assert.deepStrictEqual(yield* sourcesOf(first.runId), ["thread:one", []]);
      const untold = yield* workflows.start("nothing", {}, { idempotencyKey: "b" });
      assert.deepStrictEqual(yield* sourcesOf(untold.runId), [null, []]);
    }),
  ),
);

it.effect("a signal says where it comes from, whether its wait is open or opens later", () =>
  serving(({ workflows, sourcesOf, open }) =>
    Effect.gen(function* () {
      const now = yield* open("waiting");
      yield* workflows.signal({ runId: now, wait: "go" }, "on", { id: "1", from: "thread:one" });
      assert.deepStrictEqual(yield* sourcesOf(now), ["own", ["thread:one"]]);
      const early = { workflow: "listening", channel: "news" };
      assert.strictEqual(
        yield* workflows.signal(early, "on", { id: "2", from: "thread:two" }),
        "buffered",
      );
      const { runId } = yield* workflows.start(
        "listening",
        {},
        { idempotencyKey: "later", from: "own" },
      );
      yield* workflows.waitFor(runId, isOver);
      assert.deepStrictEqual(yield* sourcesOf(runId), ["own", ["thread:two"]]);
    }),
  ),
);

it.effect("a signal that does not say comes from nobody known, and its owner's answer is own", () =>
  serving(({ workflows, sourcesOf, open }) =>
    Effect.gen(function* () {
      const signalled = yield* open("waiting");
      yield* workflows.signal({ runId: signalled, wait: "go" }, "on", { id: "1" });
      assert.deepStrictEqual(yield* sourcesOf(signalled), ["own", ["unknown"]]);
      const asked = yield* open("asking");
      yield* workflows.answer(asked, "may", { choice: "yes" });
      yield* workflows.waitFor(asked, isOver);
      assert.deepStrictEqual(yield* sourcesOf(asked), ["own", []]);
    }),
  ),
);

it.effect("the reason a thread gives to stop a run or its question counts as given to it", () =>
  serving(({ workflows, sourcesOf, open }) =>
    Effect.gen(function* () {
      const from = "thread:one";
      const asked = yield* open("asking");
      yield* workflows.withdraw(asked, "may", { by: "a bot", reason: "No", from });
      assert.deepStrictEqual(yield* sourcesOf(asked), ["own", [from]]);
      const stopped = yield* open("waiting");
      yield* workflows.cancel(stopped, "No", { from });
      assert.deepStrictEqual(yield* sourcesOf(stopped), ["own", [from]]);
      // Over already, it takes no reason.
      yield* workflows.cancel(stopped, "No", { from: "thread:two" });
      assert.deepStrictEqual(yield* sourcesOf(stopped), ["own", [from]]);
    }),
  ),
);

it.effect("what a step gives another run comes from its own run", () =>
  serving(({ workflows, sourcesOf, open, acted }) =>
    Effect.gen(function* () {
      const by = yield* acted("start");
      const started = (yield* workflows.list()).find((run) => run.workflow === "nothing")!;
      assert.deepStrictEqual(yield* sourcesOf(started.runId), [`run:${by}`, []]);
      for (const [act, name] of [
        ["signalAll", "listening"],
        ["withdraw", "asking"],
        ["signal", "waiting"],
      ] as const) {
        const other = yield* open(name);
        const from = yield* acted(act, other);
        assert.deepStrictEqual(yield* sourcesOf(other), ["own", [`run:${from}`]], act);
      }
    }),
  ),
);

it.effect("a run that a step cancels, and one that a run invokes, keep that run", () =>
  serving(({ workflows, sourcesOf, open, acted }) =>
    Effect.gen(function* () {
      const other = yield* open("waiting");
      const by = yield* acted("cancel", other);
      assert.deepStrictEqual(yield* sourcesOf(other), ["own", [`run:${by}`]]);
      const { runId } = yield* workflows.start(
        "invoking",
        {},
        { idempotencyKey: "invokes", from: "own" },
      );
      yield* workflows.waitFor(runId, isOver);
      const child = (yield* workflows.list()).find((run) => run.workflow === "nothing")!;
      assert.deepStrictEqual(yield* sourcesOf(child.runId), [`run:${runId}`, []]);
      assert.deepStrictEqual(yield* sourcesOf(runId), ["own", [`run:${child.runId}`]]);
    }),
  ),
);

it.effect(
  "a step that reads what other runs left is marked, and one that finds nothing is not",
  () =>
    serving(({ sourcesOf, open, acted }) =>
      Effect.gen(function* () {
        yield* open("waiting");
        const shared = ["thread:starter", ["shared"]] as const;
        const alone = ["thread:starter", []] as const;
        assert.deepStrictEqual(yield* sourcesOf(yield* acted("write")), alone);
        for (const [act, expected] of [
          ["read", shared],
          ["readAll", shared],
          ["readNothing", alone],
          // What it read is undone with the transaction, and told in the failure.
          ["readUndone", shared],
          ["list", shared],
        ] as const) {
          assert.deepStrictEqual(yield* sourcesOf(yield* acted(act)), expected, act);
        }
      }),
    ),
);

it.effect("a step that lists only its own run took nothing of another", () =>
  serving(({ sourcesOf, acted }) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* sourcesOf(yield* acted("listItself")), ["thread:starter", []]);
    }),
  ),
);
