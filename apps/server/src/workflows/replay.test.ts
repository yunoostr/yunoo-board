// The winner of a race is the same each time its run wakes, whatever its branches did before.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import { runMigrations } from "../persistence/Migrations.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import { type InRun, sleep, step, wait, type WorkflowDefinition, workflow } from "./workflow.ts";
import * as Workflows from "./Workflows.ts";

const text = { returns: Schema.String };
const flowOf = (body: (id: string) => Effect.Effect<unknown, never, InRun>) => () =>
  workflow("flow", { version: 1, payload: Schema.Struct({}) }, (_, { id }) =>
    Effect.asVoid(body(id)),
  );
const steps = (count: number, name: string) =>
  Effect.forEach(
    Array.from({ length: count }, (_, at) => at),
    (at) => step(`${name}${at}`, text, Effect.succeed("")),
    { discard: true },
  );
const isOver = (run: { readonly endedAt: string | null }) => run.endedAt !== null;

interface Server {
  readonly workflows: Workflows.Workflows["Service"];
  readonly restart: Effect.Effect<Server>;
  /** Puts the same workflow in the place of the one it has, as a file that is saved does. */
  readonly replace: Effect.Effect<void>;
}
const serving = <E>(
  make: () => WorkflowDefinition,
  use: (server: Server) => Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    const database = Layer.succeedContext(
      yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.provide(runMigrations(), database);
    const outer = yield* Effect.scope;
    const boot: Effect.Effect<Server> = Effect.gen(function* () {
      const scope = yield* Scope.fork(outer);
      const context = yield* Layer.build(
        WorkflowEngine.layer([make()]).pipe(
          Layer.provide(Layer.mock(WorkflowAgents)({})),
          Layer.provide(database),
          Layer.provide(NodeCrypto.layer),
        ),
      ).pipe(Scope.provide(scope), Effect.orDie);
      const versions = Option.getOrThrow(Context.getOption(context, Workflows.LiveVersions));
      return {
        workflows: Context.get(context, Workflows.Workflows),
        restart: Effect.andThen(Scope.close(scope, Exit.void), boot),
        replace: Effect.orDie(Effect.suspend(() => versions.replace([make()]))),
      };
    });
    yield* use(yield* boot);
  }).pipe(
    Effect.scoped,
    Effect.raceFirst(
      TestClock.adjust("1 second").pipe(
        Effect.repeat({ times: 50_000 }),
        Effect.andThen(Effect.die("The run is stuck.")),
      ),
    ),
    Effect.provide(NodeServices.layer),
  );

/** Has the run read its body back after a wake, a restart and a change of its version. */
const replays = Effect.fnUntraced(function* (server: Server, runId: string) {
  let { workflows, replace, restart } = server;
  const wake = Effect.fnUntraced(function* (name: string) {
    yield* workflows.signal({ runId, wait: name }, "on", { id: name });
    yield* Effect.sleep("5 minutes");
  });
  yield* wake("go");
  ({ workflows, replace } = yield* restart);
  yield* wake("again");
  yield* replace;
  yield* wake("last");
  assert.strictEqual((yield* workflows.waitFor(runId, isOver)).status, "completed");
});
const asleep = Effect.forEach(["go", "again", "last"], (name) => wait(name, text), {
  discard: true,
});

it.effect.each([
  { ahead: 0, raced: 0 },
  { ahead: 0, raced: 1 },
  { ahead: 0, raced: 32 },
  { ahead: 0, raced: 100 },
  { ahead: 100, raced: 0 },
])(
  "a step that won before its delay still has, after $raced steps in the race and $ahead ahead of it",
  ({ ahead, raced }) => {
    const did: Array<string> = [];
    const say = (what: string) => Effect.sync(() => (did.push(what), ""));
    const flow = flowOf(() =>
      Effect.gen(function* () {
        yield* steps(ahead, "ahead");
        const winner = yield* Effect.raceFirst(
          Effect.andThen(steps(raced, "raced"), step("work", text, Effect.as(say("work"), "step"))),
          Effect.as(sleep("limit", "20 minutes"), "delay"),
        );
        yield* step(`after the ${winner}`, text, say(`after the ${winner}`));
        yield* asleep;
        yield* step("end", text, say("end"));
      }),
    );
    return serving(
      flow,
      Effect.fnUntraced(function* (server) {
        const { runId } = yield* server.workflows.start("flow", {}, { idempotencyKey: "a" });
        yield* Effect.sleep("40 minutes");
        yield* replays(server, runId);
        assert.deepStrictEqual(did, ["work", "after the step", "end"]);
      }),
    );
  },
);

it.effect("a step that lost to a long branch is not begun again", () => {
  const did: Array<string> = [];
  const flow = flowOf(() =>
    Effect.andThen(
      Effect.raceFirst(
        step(
          "work",
          text,
          Effect.andThen(
            Effect.sync(() => did.push("work")),
            Effect.never,
          ),
        ),
        steps(32, "raced"),
      ),
      asleep,
    ),
  );
  return serving(
    flow,
    Effect.fnUntraced(function* (server) {
      const { runId } = yield* server.workflows.start("flow", {}, { idempotencyKey: "a" });
      yield* Effect.sleep("1 minute");
      yield* replays(server, runId);
      assert.deepStrictEqual(did, ["work"]);
    }),
  );
});

it.effect(
  "a run that wakes does not wait for the end of a step that lost and cannot be cut",
  () => {
    const did: Array<string> = [];
    const say = (what: string) => Effect.sync(() => (did.push(what), ""));
    const flow = flowOf(() =>
      Effect.gen(function* () {
        yield* Effect.raceFirst(
          step(
            "work",
            text,
            Effect.uninterruptible(Effect.andThen(Effect.sleep("5 hours"), say("work ends"))),
          ),
          sleep("limit", "20 minutes"),
        );
        yield* wait("go", text);
        yield* step("next", text, say("next"));
      }),
    );
    return serving(
      flow,
      Effect.fnUntraced(function* ({ workflows }) {
        const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: "a" });
        yield* Effect.sleep("40 minutes");
        yield* workflows.signal({ runId, wait: "go" }, "on", { id: "go" });
        yield* Effect.sleep("10 minutes");
        assert.deepStrictEqual(did, ["next"]);
      }),
    );
  },
);

// Both ends are then stored by the time one has won.
it.effect("two waits that end together after many steps have one winner", () => {
  const did = new Map<string, Array<string>>();
  const flow = flowOf((id) =>
    Effect.gen(function* () {
      const winner = yield* Effect.raceFirst(
        Effect.andThen(steps(32, "raced"), Effect.as(wait("long", text), "long")),
        Effect.as(wait("short", text), "short"),
      );
      yield* step(
        `after ${winner}`,
        text,
        Effect.sync(() => (did.set(id, [...(did.get(id) ?? []), winner]), "")),
      );
      yield* wait("go", text);
    }),
  );
  return serving(
    flow,
    Effect.fnUntraced(function* ({ workflows }) {
      for (let at = 0; at < 20; at++) {
        const { runId } = yield* workflows.start("flow", {}, { idempotencyKey: `${at}` });
        const signal = (name: string) =>
          workflows.signal({ runId, wait: name }, "on", { id: `${at}/${name}` });
        yield* Effect.sleep("10 seconds");
        yield* Effect.forkChild(signal("long"), { startImmediately: true });
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: at }));
        yield* signal("short");
        yield* Effect.sleep("30 seconds");
        yield* signal("go");
        yield* workflows.waitFor(runId, isOver);
        assert.lengthOf(did.get(runId) ?? [], 1, `${at}: ${did.get(runId)?.join()}`);
      }
    }),
  );
});
