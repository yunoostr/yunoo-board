// Left to itself, the engine ends a run's wait by cutting its body short and replaying it, and the
// steps under way beside the wait are cut with it. So the body stays while anything in it is at
// work: its waits hear of each end as it is saved, and read it in place. The engine is told of
// them only as the run goes to sleep, and replays it when one ends.
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import { type DurableDeferred, Workflow, WorkflowEngine } from "effect/workflow";

interface Waiting {
  /** How many times the end of one of its waits was saved, or could not be. */
  version: number;
  /** How many are being saved: the engine may already have one that its wait has yet to read. */
  saving: number;
  changed: Deferred.Deferred<void>;
  /** The waits its body is at, each with the version it last read at. */
  readonly waits: Set<{ readonly name: string; seen: number }>;
}

/** Counted as work by the engine, so that the run does not go to sleep meanwhile. */
const atWork = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Workflow.wrapActivityResult(effect, () => false);
/** Once nothing in the body is at work. */
const idle = Workflow.wrapActivityResult(Effect.void, () => true);

const make = () => {
  const runs = new Map<string, Waiting>();
  const enter = (runId: string) => {
    const known = runs.get(runId);
    if (known !== undefined) return known;
    const run: Waiting = {
      version: 0,
      saving: 0,
      changed: Deferred.makeUnsafe<void>(),
      waits: new Set(),
    };
    runs.set(runId, run);
    return run;
  };
  const leave = (runId: string, run: Waiting) => {
    if (run.saving === 0 && run.waits.size === 0) runs.delete(runId);
  };
  return {
    /** Saves the end of one of the run's waits, then has them all read again. */
    saving: <A, E, R>(runId: string, save: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const run = enter(runId);
          run.saving++;
          return run;
        }),
        () => save,
        (run) =>
          Effect.suspend(() => {
            const { changed } = run;
            run.saving--;
            run.version++;
            run.changed = Deferred.makeUnsafe<void>();
            leave(runId, run);
            return Deferred.succeed(changed, undefined);
          }),
      ),
    /** Waits for `deferred`. A run that `isOver` by the time it ends stops there instead. */
    until: Effect.fnUntraced(function* <A extends Schema.Constraint, E extends Schema.Constraint>(
      deferred: DurableDeferred.DurableDeferred<A, E>,
      isOver: Effect.Effect<boolean>,
    ) {
      const engine = yield* WorkflowEngine.WorkflowEngine;
      const instance = yield* WorkflowEngine.WorkflowInstance;
      const runId = instance.executionId;
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          const run = enter(runId);
          const wait = { name: deferred.name, seen: run.version };
          run.waits.add(wait);
          return { run, wait };
        }),
        Effect.fnUntraced(function* ({ run, wait }) {
          for (let looks = 0; ; looks++) {
            wait.seen = run.version;
            const end = yield* atWork(engine.deferredResult(deferred));
            if (Option.isSome(end)) {
              if (looks > 0 && (yield* atWork(isOver))) return yield* Workflow.suspend(instance);
              return yield* end.value;
            }
            while (wait.seen === run.version) {
              const changed = Deferred.await(run.changed);
              yield* run.saving > 0 ? changed : Effect.raceFirst(changed, idle);
              if (
                run.saving === 0 &&
                instance.activityState.count === 0 &&
                [...run.waits].every((each) => each.seen === run.version)
              ) {
                // In one go with the check: an end saved from here on finds the run asleep, or
                // going to sleep, and the engine wakes it for any name it has here.
                for (const { name } of run.waits) instance.awaitedDeferreds.set(name, 1);
                return yield* Workflow.suspend(instance);
              }
            }
          }
        }),
        ({ run, wait }) =>
          Effect.sync(() => {
            run.waits.delete(wait);
            leave(runId, run);
          }),
      );
    }),
    /** How many runs it knows of: none once they are all over, paused or asleep. */
    size: () => runs.size,
  };
};

export class LiveWaits extends Context.Service<LiveWaits, ReturnType<typeof make>>()(
  "yunoo/workflows/liveWaits",
) {}
export const layerLiveWaits = Layer.sync(LiveWaits, make);
