import { assert, it } from "@effect/vitest";
import {
  BotId,
  DesignElementId,
  type OrchestrationV2DomainEvent,
  RunId,
  ThreadId,
  type OrchestrationV2ShownTarget,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ShownCards from "../orchestration-v2/ShownCards.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as DesignGestures from "./DesignGestures.ts";

const thread = ThreadId.make("thread:own");
const run = RunId.make("run:own");
const gesture = {
  botId: BotId.make("painter"),
  threadId: thread,
  elementId: DesignElementId.make("box"),
  gesture: "draw",
  page: null,
} as const;

const event = (type: string, payload: Record<string, string>) =>
  ({ type, threadId: thread, payload }) as unknown as OrchestrationV2DomainEvent;

/** One bot, whose thread works in `activeRunId`, and how many bots each list a screen gets has. */
const world = Effect.fnUntraced(function* (activeRunId: RunId | null) {
  const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
  const services = yield* Layer.build(
    DesignGestures.layer.pipe(
      Layer.provide(Layer.mock(ShownCards.ShownCards)({})),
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

/** The element a card leads to, on its page. */
const elementOf = (target: OrchestrationV2ShownTarget) =>
  target.tool === "design" ? target.elementId : target;

const pageId = (name: string) => DesignElementId.make(`page-${name}`);
const boxOn = (name: string, id = `box-${name}`) => ({
  elementId: DesignElementId.make(id),
  page: { id: pageId(name), name },
});

/** A bot in a chat, with an assistant that has one of its own, a side chat of it, and one of another bot. */
const chats = Effect.fnUntraced(function* () {
  const runs = new Map([[thread, run]]);
  const cards: Array<ShownCards.ShownCard> = [];
  const state = { isWritten: true };
  const parents = new Map([
    ["thread:assistant", { parentThreadId: thread, relationshipToParent: "subagent" as const }],
    [
      "thread:helper",
      {
        parentThreadId: ThreadId.make("thread:assistant"),
        relationshipToParent: "subagent" as const,
      },
    ],
    ["thread:side", { parentThreadId: thread, relationshipToParent: "fork" as const }],
    ["thread:colleague", { parentThreadId: thread, relationshipToParent: "subagent" as const }],
  ]);
  const services = yield* Layer.build(
    DesignGestures.layer.pipe(
      Layer.provide(
        Layer.mock(ShownCards.ShownCards)({
          write: (card) =>
            Effect.sync(() => {
              cards.push(card);
              return state.isWritten;
            }),
        }),
      ),
      Layer.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.sync(() => {
              const shell = liveThreadShell(id, {
                activeRunId: runs.get(id) ?? RunId.make(`run:${id}`),
              });
              return {
                ...shell,
                botId: id === "thread:colleague" ? BotId.make("colleague") : gesture.botId,
                lineage: { ...shell.lineage, ...parents.get(id) },
              };
            }),
          streamDomainEvents: Stream.never,
        }),
      ),
    ),
  );
  const { made, atWork } = yield* DesignGestures.DesignGestures.pipe(Effect.provide(services));
  const at = (name: string) => (name === "own" ? thread : ThreadId.make(`thread:${name}`));
  return {
    runs,
    cards,
    state,
    does: (
      name: string,
      what: DesignGestures.DesignGesture["gesture"],
      where: Pick<DesignGestures.DesignGesture, "elementId" | "page">,
    ) => made({ botId: gesture.botId, threadId: at(name), gesture: what, ...where }),
    viewOf: (name: string) =>
      atWork.pipe(
        Stream.runHead,
        Effect.map((bots) => Option.getOrThrow(bots).find(({ threadId }) => threadId === at(name))),
        Effect.map((bot) => bot?.view),
      ),
  };
});

it.effect(
  "brings the view in front at a page's first change of the turn, and at what is shown",
  () =>
    Effect.gen(function* () {
      const { does, runs, viewOf } = yield* chats();
      yield* does("own", "point", boxOn("home"));
      assert.isNull((yield* viewOf("own"))!.opened);

      yield* does("own", "draw", boxOn("home"));
      const first = (yield* viewOf("own"))!;
      assert.deepEqual(
        [first.threadId, first.runId, first.pageId, first.opened!.isShown],
        [thread, run, pageId("home"), false],
      );
      yield* does("own", "grab", boxOn("home", "other-box"));
      assert.deepEqual((yield* viewOf("own"))!.opened, first.opened);

      yield* does("own", "draw", boxOn("menu"));
      const second = (yield* viewOf("own"))!.opened!;
      assert.isAbove(second.count, first.opened!.count);
      yield* does("own", "show", boxOn("home"));
      const shown = (yield* viewOf("own"))!.opened!;
      assert.isAbove(shown.count, second.count);
      assert.deepEqual([shown.isShown, shown.elementId], [true, boxOn("home").elementId]);

      runs.set(thread, RunId.make("run:next"));
      yield* does("own", "grab", boxOn("home"));
      const next = (yield* viewOf("own"))!;
      assert.isAbove(next.opened!.count, shown.count);
      assert.equal(next.runId, RunId.make("run:next"));
    }).pipe(Effect.scoped),
);

it.effect("leaves one card for each page a turn changed, which leads to what was shown on it", () =>
  Effect.gen(function* () {
    const { cards, does, runs, state } = yield* chats();
    yield* does("own", "point", boxOn("home"));
    yield* does("own", "draw", { ...boxOn("home"), page: null });
    assert.deepEqual(cards, []);

    yield* does("own", "draw", boxOn("home"));
    yield* does("own", "grab", boxOn("home", "other-box"));
    assert.deepEqual(cards.splice(0), [
      {
        threadId: thread,
        runId: run,
        key: "design:page-home",
        name: "home",
        target: { tool: "design", threadId: thread, pageId: pageId("home") },
      },
    ]);

    // The same card again, with its new name, then with what it leads to.
    yield* does("own", "grab", {
      ...boxOn("home"),
      page: { id: pageId("home"), name: "Welcome" },
    });
    const box = { ...boxOn("home"), page: { id: pageId("home"), name: "Welcome" } };
    yield* does("own", "show", box);
    yield* does("own", "grab", box);
    assert.deepEqual(
      cards.splice(0).map(({ key, name, target }) => [key, name, elementOf(target)]),
      [
        ["design:page-home", "Welcome", undefined],
        ["design:page-home", "Welcome", box.elementId],
      ],
    );
    yield* does("own", "show", { ...box, elementId: pageId("home") });
    assert.deepEqual(
      cards.splice(0).map(({ target }) => elementOf(target)),
      [undefined],
    );

    // One that could not be written is written with the next change.
    state.isWritten = false;
    yield* does("own", "draw", boxOn("menu"));
    state.isWritten = true;
    yield* does("own", "draw", boxOn("menu"));
    yield* does("own", "draw", boxOn("menu"));
    assert.lengthOf(cards.splice(0), 2);

    runs.set(thread, RunId.make("run:next"));
    yield* does("own", "draw", boxOn("menu"));
    assert.deepEqual(
      cards.map(({ runId }) => runId),
      [RunId.make("run:next")],
    );
  }).pipe(Effect.scoped),
);

it.effect("shows what an assistant draws beside the chat of its bot", () =>
  Effect.gen(function* () {
    const { cards, does, viewOf } = yield* chats();
    yield* does("helper", "draw", boxOn("home"));
    const view = (yield* viewOf("helper"))!;
    assert.deepEqual([view.threadId, view.runId], [thread, run]);
    assert.isNotNull(view.opened);
    // The card leads to the file the assistant draws in, from the chat of the bot.
    assert.deepEqual(
      cards.map(({ threadId, runId, target }) => [
        threadId,
        runId,
        target.tool === "design" && target.threadId,
      ]),
      [[thread, run, ThreadId.make("thread:helper")]],
    );

    // Another one on the same page brings nothing in front, and adds no card.
    yield* does("assistant", "draw", boxOn("home"));
    assert.isNull((yield* viewOf("assistant"))!.opened);
    assert.lengthOf(cards, 1);

    for (const name of ["side", "colleague"]) {
      yield* does(name, "draw", boxOn("home"));
      assert.equal((yield* viewOf(name))!.threadId, ThreadId.make(`thread:${name}`));
    }
  }).pipe(Effect.scoped),
);
