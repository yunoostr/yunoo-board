/**
 * Which bots are at work in a design, and what each does there, for the cursors on screen. Kept in
 * memory only: after a restart no bot is at work until it touches a design again.
 */
import type {
  BotId,
  DesignBotAtWork,
  DesignElementId,
  DesignGestureKind,
  OrchestrationV2DomainEvent,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

export interface DesignGesture {
  readonly botId: BotId;
  /** The thread it works from, whose file holds the element. */
  readonly threadId: ThreadId;
  readonly elementId: DesignElementId;
  /**
   * `point`: it looks at the element. `draw`: it just placed it. `write`: it changed its text.
   * `move`: it changed its place. `grab`: it changed something else, or deleted it.
   */
  readonly gesture: DesignGestureKind;
}

export class DesignGestures extends Context.Service<
  DesignGestures,
  {
    /** Returns at once: a bot never waits for its cursor. */
    readonly made: (gesture: DesignGesture) => Effect.Effect<void>;
    /** The bots at work now, then again at each change. A slow reader gets only the latest. */
    readonly atWork: Stream.Stream<ReadonlyArray<DesignBotAtWork>>;
  }
>()("yunoo/design/DesignGestures") {}

/** A background subagent outlives its bot's turn, and nothing tells when it is done. */
const KEPT_WITHOUT_A_TURN = "20 seconds";

/** The bot of this event's thread has stopped working, or was told to, or waits for a person. */
const endsWork = (event: OrchestrationV2DomainEvent): boolean => {
  switch (event.type) {
    case "run.updated":
      return ThreadManagementService.isTerminalRunStatus(event.payload.status);
    case "turn-item.updated":
      // Cancelled, it is an earlier Stop that a retry takes back.
      return event.payload.type === "run_interrupt_request" && event.payload.status === "completed";
    case "runtime-request.updated":
      return event.payload.status === "pending";
    case "thread.deleted":
      return true;
    default:
      return false;
  }
};

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const bots = new Map<ThreadId, DesignBotAtWork>();
  const changed = yield* PubSub.sliding<void>(1);
  const checks = yield* FiberMap.make<ThreadId>();
  const runCheck = yield* FiberMap.runtime(checks)();
  let count = 0;

  const tell = Effect.asVoid(PubSub.publish(changed, undefined));
  const leave = (threadId: ThreadId) =>
    Effect.suspend(() => (bots.delete(threadId) ? tell : Effect.void));

  /** The turn may have ended just before the gesture came: no event will tell. */
  const leaveWithoutATurn = Effect.fnUntraced(function* (threadId: ThreadId) {
    const shell = yield* threads
      .getThreadShell(threadId)
      .pipe(Effect.catchCause(() => Effect.succeed(null)));
    if (shell !== null && shell.activeRunId !== null) return;
    yield* Effect.sleep(KEPT_WITHOUT_A_TURN);
    yield* leave(threadId);
  });

  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, (event) =>
      bots.has(event.threadId) && endsWork(event) ? leave(event.threadId) : Effect.void,
    ).pipe(
      // Without these events nobody would leave.
      Effect.tapCause((cause) =>
        Effect.logWarning("the bots' design cursors lost the thread events", { cause }).pipe(
          Effect.andThen(Effect.sync(() => bots.clear())),
          Effect.andThen(tell),
        ),
      ),
      Effect.retry(Schedule.spaced("5 seconds")),
    ),
  );

  return DesignGestures.of({
    made: Effect.fn("DesignGestures.made")(function* ({ botId, threadId, elementId, gesture }) {
      bots.set(threadId, { botId, threadId, elementId, gesture, count: ++count });
      // Each gesture starts the wait of a background subagent over.
      runCheck(threadId, leaveWithoutATurn(threadId));
      yield* tell;
    }),
    atWork: Stream.unwrap(
      Effect.gen(function* () {
        const changes = yield* PubSub.subscribe(changed);
        return Stream.concat(Stream.succeed(undefined), Stream.fromSubscription(changes)).pipe(
          Stream.map(() => [...bots.values()]),
        );
      }),
    ),
  });
});

export const layer = Layer.effect(DesignGestures, make);
