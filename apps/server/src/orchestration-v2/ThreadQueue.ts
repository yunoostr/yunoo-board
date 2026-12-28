import {
  BOT_THREADS_AT_ONCE_DEFAULT,
  type BotId,
  CommandId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadQueueBlocker,
  type OrchestrationV2ThreadQueueHold,
  type RunId,
  type ThreadId,
  isThreadQueued,
} from "@yunoo/contracts";
import { makeProviderFailure } from "@yunoo/provider-core/server/failure";
import { turnItemCanChangeUserWait } from "@yunoo/shared/agentAwareness";
import { threadIsAtWork, threadOutcome, type ThreadOutcome } from "@yunoo/shared/threadQueue";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as Bots from "../bots/Bots.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import {
  userFacingDatabaseErrorMessage,
  userFacingDispatchErrorMessage,
} from "./UserFacingErrors.ts";

const MAX_PREPARATIONS = 3;

type QueueError =
  | ProjectionStore.ProjectionStoreV2Error
  | EffectOutbox.EffectOutboxError
  | Effect.Error<
      ReturnType<ThreadManagementService.ThreadManagementService["Service"]["dispatch"]>
    >;

/**
 * Starts the threads that wait for their turn. Each pass decides from what is stored, never from
 * the event that caused it, so a missed event or a restart only delays a start: the next pass
 * makes it. The start itself is one command, which finds nothing left to start the second time.
 */
export class ThreadQueue extends Context.Service<
  ThreadQueue,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Starts every thread whose turn has come and records why the others wait. */
    readonly advance: Effect.Effect<void, QueueError>;
    /** The threads that have not started, those taken out of the queue left aside. */
    readonly queuedThreadIds: Effect.Effect<
      ReadonlySet<ThreadId>,
      ProjectionStore.ProjectionStoreV2Error
    >;
  }
>()("yunoo/orchestration-v2/ThreadQueue") {}

/** Whether an event can finish a thread, free a place, or leave a start to prepare. */
function canAdvanceQueue(event: OrchestrationV2DomainEvent): boolean {
  switch (event.type) {
    case "run.created":
    case "run.updated":
    case "runtime-request.updated":
    case "provider-thread.updated":
    case "thread.created":
    case "thread.metadata-updated":
    case "thread.settled":
    case "thread.unsettled":
    case "thread.archived":
    case "thread.unarchived":
    case "thread.deleted":
    case "thread.bot-changed":
    case "thread.pull-request-link-updated":
    case "thread.pull-request-synced":
      return true;
    case "turn-item.updated":
      // A dynamic tool can be the wait for another thread, which gives the place back.
      return event.payload.type === "dynamic_tool" || turnItemCanChangeUserWait(event.payload);
    default:
      return false;
  }
}

const sameHold = (left: OrchestrationV2ThreadQueueHold, right: OrchestrationV2ThreadQueueHold) =>
  JSON.stringify(left) === JSON.stringify(right);

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const outbox = yield* EffectOutbox.EffectOutboxV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const bots = yield* Bots.Bots;
  const random = yield* SecureRandom.SecureRandom;
  const passes = yield* Semaphore.make(1);
  // Runs this process already began to prepare. The others were left by a server that stopped.
  const begun = new Set<RunId>();
  // One slot: whatever changes during a pass asks for a single one after it.
  const wakes = yield* Queue.sliding<void>(1);
  const scope = yield* Effect.scope;
  const watched = new Set<string>();
  /** Runs a pass once a continuation settles: one given up leaves no event to wake for. */
  const wakeWhenSettled = (effectId: string) =>
    Effect.suspend(() => {
      if (watched.has(effectId)) return Effect.void;
      watched.add(effectId);
      return outbox
        .awaitSettled(effectId)
        .pipe(
          Effect.ignore({ log: true }),
          Effect.andThen(Effect.sync(() => watched.delete(effectId))),
          Effect.andThen(Queue.offer(wakes, undefined)),
          withoutParentSpan,
          Effect.forkIn(scope),
        );
    });

  const newCommandId = (operation: string, threadId: ThreadId) =>
    Effect.map(random.uuidV4(), (uuid) =>
      CommandId.make(`server:thread-queue:${operation}:${threadId}:${uuid}`),
    );

  const outcomeOf = Effect.fn("ThreadQueue.outcomeOf")(function* (
    threadId: ThreadId,
  ): Effect.fn.Return<ThreadOutcome, QueueError> {
    const shell = yield* projections.getThreadShell(threadId);
    if (shell !== null) return threadOutcome(shell);
    // Shells leave deleted threads out; one deleted after its merge still finished.
    const deleted = yield* projections.findThread(threadId);
    return deleted === null ? "deleted" : threadOutcome({ ...deleted, status: "idle" });
  });

  const threadsAtOnce = (botId: BotId) =>
    bots.get(botId).pipe(
      Effect.map((bot) => bot.threadsAtOnce),
      Effect.orElseSucceed(() => undefined),
      Effect.map((limit) => limit ?? BOT_THREADS_AT_ONCE_DEFAULT),
    );

  /**
   * How many threads each bot has at work, of those opened with `create_threads`. One whose turn a
   * restart cut has no active run until it goes on, but keeps its place until then.
   */
  const threadsAtWork = Effect.fn("ThreadQueue.threadsAtWork")(function* () {
    const working = new Map<ThreadId, BotId>();
    const count = Effect.fnUntraced(function* (threadId: ThreadId, isResuming: boolean) {
      if (working.has(threadId)) return;
      const shell = yield* projections.getThreadShell(threadId);
      if (shell?.botId === undefined || shell.spawnedBy === undefined) return;
      if (isResuming || threadIsAtWork(shell)) working.set(threadId, shell.botId);
    });
    const countResuming = Effect.gen(function* () {
      for (const { effectId, threadId } of yield* outbox.listRestartContinuations) {
        yield* wakeWhenSettled(effectId);
        yield* count(threadId, true);
      }
    });
    // Read on both sides of the runs: a turn can be cut, or taken up again, between two reads.
    yield* countResuming;
    for (const threadId of yield* projections.getRecoveryThreadIds("runtime")) {
      yield* count(threadId, false);
    }
    yield* countResuming;
    const atWork = new Map<BotId, number>();
    for (const botId of working.values()) atWork.set(botId, (atWork.get(botId) ?? 0) + 1);
    return atWork;
  });

  const decide = Effect.fn("ThreadQueue.decide")(function* () {
    const waiting = (yield* projections.getQueuedThreads()).filter(
      ({ queue, archivedAt, settledOverride }) =>
        queue.hold.type !== "removed" &&
        queue.hold.type !== "start_failed" &&
        archivedAt === null &&
        settledOverride !== "settled",
    );
    if (waiting.length === 0) return;
    const outcomes = new Map<ThreadId, ThreadOutcome>();
    const places = new Map<BotId, number>();
    let atWork: ReadonlyMap<BotId, number> | undefined;
    for (const { id: threadId, botId, queue } of waiting) {
      const waitsFor = queue.waitsFor.map((link) => link.threadId);
      const unfinished: Array<ThreadId> = [];
      const blockers: Array<OrchestrationV2ThreadQueueBlocker> = [];
      for (const awaited of waitsFor) {
        const outcome = outcomes.get(awaited) ?? (yield* outcomeOf(awaited));
        outcomes.set(awaited, outcome);
        if (outcome === "unfinished") unfinished.push(awaited);
        else if (outcome !== "finished") blockers.push({ threadId: awaited, reason: outcome });
      }
      let hold: OrchestrationV2ThreadQueueHold | null = null;
      if (blockers.length > 0) hold = { type: "blocked", blockers };
      else if (unfinished.length > 0) hold = { type: "threads", threadIds: unfinished };
      else if (botId !== undefined) {
        atWork ??= yield* threadsAtWork();
        const free = places.get(botId) ?? (yield* threadsAtOnce(botId)) - (atWork.get(botId) ?? 0);
        places.set(botId, free);
        if (free <= 0) hold = { type: "place" };
      }
      if (hold !== null) {
        if (sameHold(hold, queue.hold)) continue;
        yield* threads.dispatch({
          type: "thread.queue.advance",
          commandId: yield* newCommandId("hold", threadId),
          threadId,
          waitsFor,
          hold,
        });
        continue;
      }
      const started = yield* threads
        .dispatch({
          type: "thread.queue.advance",
          commandId: yield* newCommandId("start", threadId),
          threadId,
          waitsFor,
          hold: null,
        })
        .pipe(
          Effect.map(({ storedEvents }) => storedEvents.length > 0),
          Effect.catch((error) =>
            Effect.gen(function* () {
              // A database that does not answer refused nothing: the pass runs again.
              if (userFacingDatabaseErrorMessage(error) !== undefined) return yield* error;
              yield* Effect.logWarning("a queued thread could not start", {
                threadId,
                cause: error,
              });
              yield* threads.dispatch({
                type: "thread.queue.advance",
                commandId: yield* newCommandId("refused", threadId),
                threadId,
                waitsFor,
                hold: {
                  type: "start_failed",
                  message: userFacingDispatchErrorMessage(error) ?? error.message,
                },
              });
              return false;
            }),
          ),
        );
      if (started && botId !== undefined) places.set(botId, (places.get(botId) ?? 1) - 1);
    }
  });

  /** Prepares the workspace of the threads that started, those a stop of the server cut included. */
  const prepareStarted = Effect.fn("ThreadQueue.prepareStarted")(function* () {
    for (const run of yield* projections.getPreparingQueueStarts()) {
      if (begun.has(run.id)) continue;
      const { id: runId, threadId } = run;
      const preparations = run.queueStart?.preparations ?? 0;
      if (preparations >= MAX_PREPARATIONS) {
        const message = `The server stopped ${preparations} times while it prepared this thread's workspace.`;
        yield* threads.dispatch({
          type: "prepared-run.fail",
          commandId: yield* newCommandId("give-up", threadId),
          threadId,
          runId,
          failure: makeProviderFailure({
            cause: message,
            message,
            class: "validation_error",
            retryable: false,
          }),
        });
        continue;
      }
      const counted = yield* threads
        .dispatch({
          type: "thread.queue.prepare",
          commandId: yield* newCommandId("prepare", threadId),
          threadId,
          runId,
        })
        .pipe(
          Effect.as(true),
          Effect.catchTags({
            // Stopped or deleted since it was read: nothing is left to prepare.
            OrchestratorDispatchError: (error) =>
              userFacingDatabaseErrorMessage(error) === undefined
                ? Effect.succeed(false)
                : Effect.fail(error),
          }),
        );
      if (!counted) continue;
      // Cut between the two, the run would count as begun and keep its place until a restart.
      yield* Effect.sync(() => begun.add(runId)).pipe(
        Effect.andThen(
          launches.prepareRun({
            commandId: CommandId.make(`server:thread-queue:workspace:${runId}:${preparations + 1}`),
            threadId,
            runId,
          }),
        ),
        Effect.uninterruptible,
      );
    }
  });

  const advance = passes.withPermit(
    // Between a start and its preparation, only a stop of the server may come.
    Effect.andThen(decide(), prepareStarted()).pipe(Effect.withSpan("ThreadQueue.advance")),
  );

  const start: ThreadQueue["Service"]["start"] = Effect.fn("ThreadQueue.start")(function* () {
    yield* Queue.offer(wakes, undefined);
    yield* forkParked(
      Stream.merge(
        threads.streamDomainEvents.pipe(Stream.filter(canAdvanceQueue)),
        // A bot's limit can change.
        bots.events.pipe(
          Stream.catchCause((cause) =>
            Stream.fromEffectDrain(Effect.logWarning("queue lost the bots' changes", { cause })),
          ),
        ),
      ).pipe(Stream.runForEach(() => Queue.offer(wakes, undefined))),
    );
    yield* forkParked(
      Queue.take(wakes).pipe(
        Effect.andThen(
          advance.pipe(
            Effect.tapCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : Effect.logWarning("queued threads could not advance", { cause }),
            ),
            Effect.retry(
              Schedule.exponential("1 second").pipe(
                Schedule.modifyDelay(({ duration }) =>
                  Effect.succeed(Duration.min(duration, Duration.seconds(30))),
                ),
              ),
            ),
            Effect.ignoreCause,
          ),
        ),
        Effect.forever,
      ),
    );
  });

  const queuedThreadIds = projections
    .getQueuedThreads()
    .pipe(Effect.map((threads) => new Set(threads.filter(isThreadQueued).map(({ id }) => id))));

  return ThreadQueue.of({ start, advance, queuedThreadIds });
});

export const layer = Layer.effect(ThreadQueue, make);
