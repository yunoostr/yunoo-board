import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { DurableDeferred, Workflow, WorkflowEngine } from "effect/workflow";

import { layerLiveWaits, LiveWaits } from "./liveWaits.ts";

const RUN = "run";
const flow = Workflow.make("flow", { payload: Schema.Struct({}), idempotencyKey: () => RUN });
const go = DurableDeferred.make("go", { success: Schema.String });
const other = DurableDeferred.make("other", { success: Schema.String });
const turns = (count: number) => Effect.yieldNow.pipe(Effect.repeat({ times: count }));

/** One replay of a run whose body the test plays, with the engine's store of what ended. */
const replaying = <A, E>(
  use: (
    given: LiveWaits["Service"] & {
      readonly instance: WorkflowEngine.WorkflowInstance["Service"];
      readonly reads: () => number;
      readonly waiting: (
        deferred: typeof go,
        isOver?: Effect.Effect<boolean>,
      ) => Effect.Effect<Fiber.Fiber<string>>;
      readonly end: (deferred: typeof go) => Effect.Effect<void>;
    },
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const engine = yield* WorkflowEngine.WorkflowEngine;
    const waits = yield* LiveWaits;
    const instance = WorkflowEngine.WorkflowInstance.initial(flow, RUN);
    let reads = 0;
    const counted = WorkflowEngine.WorkflowEngine.of({
      ...engine,
      deferredResult: (deferred) =>
        Effect.andThen(
          Effect.sync(() => reads++),
          engine.deferredResult(deferred),
        ),
    });
    yield* use({
      ...waits,
      instance,
      reads: () => reads,
      waiting: (deferred, isOver = Effect.succeed(false)) =>
        Effect.withFiber((body) => waits.until(deferred, isOver, body)).pipe(
          Effect.provideService(WorkflowEngine.WorkflowInstance, instance),
          Effect.provideService(WorkflowEngine.WorkflowEngine, counted),
          Effect.forkChild({ startImmediately: true }),
        ),
      end: ({ name }) =>
        engine.deferredDone(go, {
          workflowName: flow._tag,
          executionId: RUN,
          deferredName: name,
          exit: Exit.succeed("ended"),
        }),
    });
    assert.strictEqual(waits.size(), 0);
  }).pipe(Effect.provide([layerLiveWaits, WorkflowEngine.layerMemory]));

it.effect("a run does not go to sleep on an end that is being saved, and reads it in place", () =>
  replaying(
    Effect.fnUntraced(function* ({ end, instance, reads, saving, waiting }) {
      const stored = yield* Deferred.make<void>();
      const saved = yield* Deferred.make<void>();
      const save = yield* Effect.forkChild(
        saving(
          RUN,
          Effect.gen(function* () {
            yield* Deferred.await(stored);
            yield* end(go);
            yield* Deferred.await(saved);
          }),
        ),
        { startImmediately: true },
      );
      const wait = yield* waiting(go);
      yield* turns(50);
      assert.isFalse(instance.suspended);
      // It rests until then: nothing looks at the run over and over.
      const { activityState } = instance;
      let looks = 0;
      Object.defineProperty(instance, "activityState", {
        get: () => (looks++, activityState),
      });
      yield* turns(50);
      assert.strictEqual(looks, 0);
      // The engine has it, and may have looked for a run to wake already.
      yield* Deferred.succeed(stored, undefined);
      yield* turns(50);
      assert.deepStrictEqual([instance.suspended, reads()], [false, 1]);
      yield* Deferred.succeed(saved, undefined);
      assert.strictEqual(yield* Fiber.join(wait), "ended");
      assert.deepStrictEqual([instance.suspended, reads()], [false, 2]);
      yield* Fiber.join(save);
    }),
  ),
);

it.effect("an end that could not be saved is looked for once more, and the run goes to sleep", () =>
  replaying(
    Effect.fnUntraced(function* ({ instance, reads, saving, waiting }) {
      const refused = yield* Deferred.make<void, string>();
      const save = yield* Effect.forkChild(saving(RUN, Deferred.await(refused)), {
        startImmediately: true,
      });
      const wait = yield* waiting(go);
      yield* turns(50);
      yield* Deferred.fail(refused, "full");
      assert.isTrue(Exit.isFailure(yield* Fiber.await(save)));
      yield* Fiber.await(wait);
      assert.deepStrictEqual([instance.suspended, reads()], [true, 2]);
    }),
  ),
);

it.effect("the engine is told of every wait of a run that goes to sleep, and of none before", () =>
  replaying(
    Effect.fnUntraced(function* ({ instance, waiting }) {
      const working = yield* Deferred.make<void>();
      yield* Workflow.wrapActivityResult(Deferred.await(working), () => false).pipe(
        Effect.provideService(WorkflowEngine.WorkflowInstance, instance),
        Effect.forkChild({ startImmediately: true }),
      );
      const both = [yield* waiting(go), yield* waiting(other)];
      yield* turns(50);
      assert.deepStrictEqual([instance.suspended, instance.awaitedDeferreds.size], [false, 0]);
      yield* Deferred.succeed(working, undefined);
      yield* Effect.raceFirst(Fiber.await(both[0]!), Fiber.await(both[1]!));
      assert.isTrue(instance.suspended);
      assert.sameMembers([...instance.awaitedDeferreds.keys()], ["go", "other"]);
      yield* Fiber.interruptAll(both);
    }),
  ),
);

it.effect.each<{ readonly name: string; readonly isStep: boolean }>([
  { name: "a step that begins", isStep: true },
  { name: "an end that begins to be saved", isStep: false },
])("a run does not go to sleep on $name as its last step ends", ({ isStep }) =>
  Effect.gen(function* () {
    let inTime = 0;
    for (let at = 0; at < 20; at++) {
      yield* replaying(
        Effect.fnUntraced(function* ({ instance, saving, waiting }) {
          const working = yield* Deferred.make<void>();
          yield* Workflow.wrapActivityResult(Deferred.await(working), () => false).pipe(
            Effect.provideService(WorkflowEngine.WorkflowInstance, instance),
            Effect.forkChild({ startImmediately: true }),
          );
          const wait = yield* waiting(go);
          yield* turns(50);
          let begun = false;
          const beside = yield* Effect.gen(function* () {
            for (let turn = 0; turn < at; turn++) yield* Effect.yieldNow;
            begun = !instance.suspended;
            return yield* isStep
              ? Workflow.wrapActivityResult(Effect.never, () => false)
              : saving(RUN, Effect.never);
          }).pipe(
            Effect.provideService(WorkflowEngine.WorkflowInstance, instance),
            Effect.forkChild,
          );
          yield* Deferred.succeed(working, undefined);
          yield* turns(50);
          assert.deepStrictEqual([at, instance.suspended], [at, !begun]);
          if (begun) inTime++;
          yield* Fiber.interruptAll([wait, beside]);
        }),
      );
    }
    assert.isAtLeast(inTime, 2);
    assert.isBelow(inTime, 20);
  }),
);

it.effect("a run that is over stops where a wait ends, and cuts what works beside it", () =>
  replaying(
    Effect.fnUntraced(function* ({ end, instance, saving, waiting }) {
      const asked = yield* Deferred.make<void>();
      yield* Workflow.wrapActivityResult(Effect.never, () => false).pipe(
        Effect.provideService(WorkflowEngine.WorkflowInstance, instance),
        Effect.forkChild({ startImmediately: true }),
      );
      const wait = yield* waiting(go, Effect.as(Deferred.await(asked), true));
      yield* turns(50);
      yield* saving(RUN, end(go));
      yield* turns(50);
      assert.isFalse(instance.suspended);
      yield* Deferred.succeed(asked, undefined);
      assert.isTrue(Exit.isFailure(yield* Fiber.await(wait)));
      assert.isTrue(instance.suspended);
    }),
  ),
);

it.effect("a run does not go to sleep while it is asked whether it is over", () =>
  replaying(
    Effect.fnUntraced(function* ({ end, instance, saving, waiting }) {
      const stored = yield* Deferred.make<void>();
      const asked = yield* Deferred.make<boolean>();
      const save = yield* Effect.forkChild(
        saving(RUN, Effect.andThen(Deferred.await(stored), end(go))),
        { startImmediately: true },
      );
      const wait = yield* waiting(go, Deferred.await(asked));
      const beside = yield* waiting(other);
      yield* Deferred.succeed(stored, undefined);
      yield* Fiber.join(save);
      yield* turns(50);
      assert.isFalse(instance.suspended);
      yield* Deferred.succeed(asked, false);
      assert.strictEqual(yield* Fiber.join(wait), "ended");
      yield* Fiber.interrupt(beside);
    }),
  ),
);
