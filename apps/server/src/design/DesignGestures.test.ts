import { assert, it } from "@effect/vitest";
import {
  BotId,
  DesignElementId,
  type OrchestrationV2DomainEvent,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as DesignGestures from "./DesignGestures.ts";

const thread = ThreadId.make("thread:own");
const run = RunId.make("run:own");
const gesture = {
  botId: BotId.make("painter"),
  threadId: thread,
  elementId: DesignElementId.make("box"),
  gesture: "draw",
} as const;

const event = (type: string, payload: Record<string, string>) =>
  ({ type, threadId: thread, payload }) as unknown as OrchestrationV2DomainEvent;

/** One bot, whose thread works in `activeRunId`, and how many bots each list a screen gets has. */
const world = Effect.fnUntraced(function* (activeRunId: RunId | null) {
  const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
  const services = yield* Layer.build(
    DesignGestures.layer.pipe(
      Layer.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(liveThreadShell(id, { activeRunId })),
          streamDomainEvents: Stream.fromQueue(events),
        }),
      ),
    ),
  );
  const { made, atWork } = yield* DesignGestures.DesignGestures.pipe(Effect.provide(services));
  const seen = yield* Queue.unbounded<number>();
  yield* atWork.pipe(
    Stream.runForEach((bots) => Queue.offer(seen, bots.length)),
    Effect.forkScoped,
  );
  assert.equal(yield* Queue.take(seen), 0);
  return { events, made: made(gesture), next: Queue.take(seen) };
});

it.effect("lets no bot stay on screen once it stopped working", () =>
  Effect.gen(function* () {
    const { events, made, next } = yield* world(run);
    for (const end of [
      event("run.updated", { id: run, status: "completed" }),
      event("run.updated", { id: run, status: "failed" }),
      event("run.updated", { id: run, status: "interrupted" }),
      event("turn-item.updated", { type: "run_interrupt_request", status: "completed" }),
      event("runtime-request.updated", { status: "pending" }),
      event("thread.deleted", {}),
    ]) {
      yield* made;
      assert.equal(yield* next, 1);
      yield* Queue.offer(events, event("run.updated", { id: run, status: "running" }));
      yield* Queue.offer(events, end);
      assert.equal(yield* next, 0, end.type);
    }
    // While its turn goes on, a bot may think for as long as it wants.
    yield* made;
    assert.equal(yield* next, 1);
    yield* TestClock.adjust("1 hour");
    yield* made;
    assert.equal(yield* next, 1);
  }).pipe(Effect.scoped),
);

it.effect("lets a background subagent leave a while after its last gesture", () =>
  Effect.gen(function* () {
    const { made, next } = yield* world(null);
    yield* made;
    assert.equal(yield* next, 1);
    yield* TestClock.adjust("15 seconds");
    yield* made;
    assert.equal(yield* next, 1);
    yield* TestClock.adjust("15 seconds");
    yield* made;
    assert.equal(yield* next, 1);
    yield* TestClock.adjust("20 seconds");
    assert.equal(yield* next, 0);
  }).pipe(Effect.scoped),
);
