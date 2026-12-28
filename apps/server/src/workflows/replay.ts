// A body is replayed from the top each time its run wakes, and its branches read back what they did
// at a pace of their own: a delay that lost its race to a long branch is over by then, and would
// win it this time. So a replay is told what was done in the order it was done, and begins
// nothing new before it was told all of it.
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import { Workflow, WorkflowEngine } from "effect/workflow";

type Engine = WorkflowEngine.WorkflowEngine["Service"];

interface Untold {
  readonly place: number;
  readonly isFirst: Latch.Latch;
}

/** How many turns the body has to act on what it was told, before it is told what comes next. */
const TURNS = 2;
/** Where an action that is yet to be done comes: after all that was. */
const NEW = Infinity;

/** `engine` for one replay of a body whose actions `done` have a result, the earliest first. */
export const inOrder = (engine: Engine, done: ReadonlyArray<string>): Engine => {
  if (done.length === 0) return engine;
  const places = new Map(done.map((name, place) => [name, place]));
  let isOver = false;
  /** How many answers of the engine the body waits for. */
  let asked = 0;
  const answered = Latch.makeUnsafe(true);
  /** The answers that are in, each until its turn to be told. All but the first in line sleep. */
  const untold = new Set<Untold>();
  const first = () => {
    let least: Untold | undefined;
    for (const each of untold) if (least === undefined || each.place < least.place) least = each;
    return least;
  };
  let told = 0;

  /** Runs `use`, for which the body waits while it is `busy`. */
  const asking = <A, E, R>(
    use: (busy: (isBusy: boolean) => void) => Effect.Effect<A, E, R>,
    isAnswerNear = true,
  ) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        let isBusy = false;
        const busy = (now: boolean) => {
          if (now === isBusy) return;
          isBusy = now;
          asked += now ? 1 : -1;
          if (asked === 0) answered.openUnsafe();
          else answered.closeUnsafe();
        };
        busy(isAnswerNear);
        return busy;
      }),
      use,
      (busy) => Effect.sync(() => busy(false)),
    );

  /** Waits until the body has asked for all it can, and nothing it asked for comes before `place`. */
  const turn = (place: number) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const mine = { place, isFirst: Latch.makeUnsafe(false) };
        untold.add(mine);
        return mine;
      }),
      Effect.fnUntraced(function* (mine) {
        let after = told;
        for (let quiet = 0; ;) {
          if (isOver) break;
          if (first() !== mine) {
            mine.isFirst.closeUnsafe();
            yield* mine.isFirst.await;
            quiet = 0;
          } else if (asked > 0) {
            yield* answered.await;
            quiet = 0;
          } else if (after !== told) {
            after = told;
            quiet = 0;
          } else if (quiet === TURNS) {
            break;
          } else {
            yield* Effect.yieldNow;
            quiet++;
          }
        }
        told++;
        isOver ||= place === NEW;
      }),
      (mine) =>
        Effect.sync(() => {
          untold.delete(mine);
          if (isOver) for (const each of untold) each.isFirst.openUnsafe();
          else first()?.isFirst.openUnsafe();
        }),
    );

  return {
    ...engine,
    activityExecute: (activity, attempt) =>
      Effect.suspend(() => {
        if (isOver) return engine.activityExecute(activity, attempt);
        let isNew = false;
        let isCut = false;
        /** Comes before an action is run, which the engine does only for one without a result. */
        const begin = Effect.fnUntraced(function* (busy: (isBusy: boolean) => void) {
          isNew = true;
          busy(false);
          yield* turn(NEW);
          // The engine may not have heard yet that it was cut.
          if (isCut) return yield* Workflow.suspend(yield* WorkflowEngine.WorkflowInstance);
        });
        const place = places.get(activity.name);
        return asking(
          (busy) =>
            Effect.raceFirst(
              engine.activityExecute(
                {
                  ...activity,
                  // The engine types an action so, whatever its errors.
                  // @effect-diagnostics-next-line anyUnknownInErrorContext:off
                  executeEncoded: Effect.andThen(begin(busy), activity.executeEncoded),
                },
                attempt,
              ),
              // The engine stores that an action is cut, and the race it lost ends only then.
              Effect.onInterrupt(Effect.never, () =>
                Effect.sync(() => {
                  isCut = true;
                  busy(true);
                }),
              ),
            ),
          // Without a result it is new, or still under way since before and may be for hours.
          place !== undefined,
        ).pipe(Effect.tap(() => (isNew ? Effect.void : turn(place ?? done.length))));
      }),
    deferredResult: (deferred) => asking(() => engine.deferredResult(deferred)),
    scheduleClock: (workflow, options) => asking(() => engine.scheduleClock(workflow, options)),
  };
};
