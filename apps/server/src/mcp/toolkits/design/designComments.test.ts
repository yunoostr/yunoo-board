import { assert, it } from "@effect/vitest";
import {
  ComposerContextId,
  DesignElementId,
  type DesignOperation,
  EnvironmentId,
  MessageId,
  NodeId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type RunId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import {
  ask,
  byHand,
  inApp,
  inFile,
  layerWorld,
  makeWorld,
  theFile,
} from "./designTools.testkit.ts";

const element = (id: string) => DesignElementId.make(id);

/** A message with a comment on each of these elements. */
const commentsOn = (
  ...ids: ReadonlyArray<string>
): Partial<OrchestrationV2ConversationMessage> => ({
  text: "",
  context: {
    version: 1,
    records: ids.map((id) => ({
      version: 1,
      kind: "design-element",
      contextId: ComposerContextId.make(`design-element_comment-${id}`),
      label: "frame",
      environmentId: EnvironmentId.make("here"),
      design: inApp,
      elementId: element(id),
      elementType: "frame",
      elementVersion: 1,
      name: null,
      commentId: `comment-${id}`,
    })),
  },
});

const create = (id: string, parentId: string, elementType = "rectangle"): DesignOperation => ({
  type: "create",
  id: element(id),
  parentId: element(parentId),
  order: "a5",
  elementType,
  props: {},
});

/** Two cards and a title on a page. The siblings share an order key, so making room moves them. */
const draw = Effect.gen(function* () {
  const page = (yield* theFile).elements[0]!.id;
  yield* byHand(
    create("card", page, "frame"),
    create("box", "card"),
    create("other", page, "frame"),
    create("inside", "other"),
    create("title", page, "text"),
  );
});

const x = (id: string, version: number, value = 5) =>
  ask("design_update", { id, version, settings: { x: value } });

it.effect("a bot that answers comments changes the commented elements and nothing else", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    world.turn("own", commentsOn("card", "title"));
    const before = (yield* theFile).elements.filter(({ id }) => id === "other" || id === "inside");

    const allowed = [
      yield* x("card", 1),
      yield* x("box", 1),
      yield* x("title", 1),
      yield* ask("design_create", { elements: [{ type: "star", parent: "card", before: "box" }] }),
    ];
    for (const answer of allowed) assert.isFalse(answer.isError, answer.text);

    const refused = [
      yield* x("other", 1),
      yield* x("inside", 1),
      yield* ask("design_delete", { id: "inside", version: 1 }),
      // Beside a commented element, or on the page when nothing says where.
      yield* ask("design_create", { elements: [{ type: "star", before: "title" }] }),
      yield* ask("design_create", { elements: [{ type: "star" }] }),
      yield* ask("design_create", { elements: [{ type: "star", parent: "other" }] }),
      // Nothing comes into a commented frame, and nothing leaves it.
      yield* ask("design_move", { id: "inside", version: 1, parent: "card" }),
      yield* ask("design_move", {
        id: "box",
        version: (yield* inFile("box"))!.version,
        parent: "other",
      }),
    ];
    for (const answer of refused) {
      assert.equal(answer.data.code, "capability_denied", answer.text);
      assert.include(answer.data.message, '"card", "title"');
      assert.include(answer.data.message, "trying again will be refused too");
    }
    const after = (yield* theFile).elements.filter(({ id }) => id === "other" || id === "inside");
    assert.deepStrictEqual(after, before);

    // The commented element itself may be moved among the others, and deleted.
    const moved = yield* ask("design_move", {
      id: "title",
      version: (yield* inFile("title"))!.version,
      before: "other",
    });
    assert.isFalse(moved.isError, moved.text);
    const gone = yield* ask("design_delete", {
      id: "title",
      version: (yield* inFile("title"))!.version,
    });
    assert.isFalse(gone.isError, gone.text);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("the limit goes on with the work when Yunoo wakes the bot, and ends with it", () => {
  const world = makeWorld();
  const notification = {
    source: { kind: "system" },
    outcome: "updated",
    summary: "Yunoo restarted and resumed this turn",
  } as const;
  return Effect.gen(function* () {
    yield* draw;
    const asked = world.turn("own", commentsOn("card"));
    world.turn("own", { notification }, { restartContinuationOfRunId: asked });
    assert.equal((yield* x("other", 1)).data.code, "capability_denied");
    world.turn("own", { notification });
    assert.equal((yield* x("other", 1)).data.code, "capability_denied");

    // More comments put into the same work open their elements too.
    world.messages.push({ id: MessageId.make("more"), ...commentsOn("title"), runId: asked });
    assert.isFalse((yield* x("title", 1)).isError);
    assert.equal((yield* x("other", 1)).data.code, "capability_denied");

    // So do those put into the turn that a wake opened.
    const wake = world.turn("own", { notification });
    world.messages.push({ id: MessageId.make("even-more"), ...commentsOn("inside"), runId: wake });
    assert.isFalse((yield* x("inside", 1)).isError);
    assert.isFalse((yield* x("title", 2)).isError);
    world.turn("own", { notification });
    assert.isFalse((yield* x("inside", 2)).isError);
    assert.equal((yield* x("other", 1)).data.code, "capability_denied");

    world.turn("own", { text: "Now the other card" });
    const free = yield* x("other", 1);
    assert.isFalse(free.isError, free.text);
    world.turn("own", { notification });
    assert.isFalse((yield* x("other", 2)).isError);
  }).pipe(Effect.provide(layerWorld(world)));
});

const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 0, 1, 0, minute));
/** A turn that ran, from one minute to the next. */
const ran = (minute: number): Partial<OrchestrationV2Run> => ({
  status: "completed",
  startedAt: at(minute),
  completedAt: at(minute + 1),
});
/** Taken out of the queue, or put into the work in progress: it never ran. */
const neverRan = (minute: number): Partial<OrchestrationV2Run> => ({
  status: "cancelled",
  startedAt: null,
  completedAt: at(minute),
});
const running: Partial<OrchestrationV2Run> = {
  status: "running",
  startedAt: at(30),
  completedAt: null,
};
const ordinary = { text: "Draw a home page" };
const compact = { role: "user", text: "/compact" } as const;
const woken: Partial<OrchestrationV2ConversationMessage> = {
  notification: { source: { kind: "command" }, outcome: "completed", summary: "It ended" },
};
const resultOf = (parentRunId: RunId): Partial<OrchestrationV2ConversationMessage> => ({
  delegatedCompletion: { parentRunId, generation: 1, taskIds: [NodeId.make("task")] },
});

/** Each ends with the turn that Yunoo opened, and says whether that work answers comments. */
const wakes: ReadonlyArray<{
  readonly name: string;
  readonly isLimited: boolean;
  readonly turns: (turn: (...args: ReadonlyArray<object>) => RunId) => void;
}> = [
  {
    name: "ordinary work gets its task's result after a turn on comments",
    isLimited: false,
    turns: (turn) => {
      const asked = turn(ordinary, ran(1));
      turn(commentsOn("card"), ran(3));
      turn(resultOf(asked), running);
    },
  },
  {
    name: "ordinary work is woken after comments left the queue",
    isLimited: false,
    turns: (turn) => {
      turn(ordinary, ran(1));
      turn(commentsOn("card"), neverRan(3));
      turn(woken, running);
    },
  },
  {
    name: "ordinary work is woken after comments were put into it",
    isLimited: false,
    turns: (turn) => {
      const asked = turn(ordinary, ran(4));
      turn({ ...commentsOn("card"), runId: asked }, neverRan(3));
      turn(woken, running);
    },
  },
  {
    name: "work on comments gets its task's result after a compaction",
    isLimited: true,
    turns: (turn) => {
      const asked = turn(commentsOn("card"), ran(1));
      turn(compact, ran(3));
      turn(resultOf(asked), running);
    },
  },
  {
    name: "work on comments is woken after a compaction",
    isLimited: true,
    turns: (turn) => {
      turn(commentsOn("card"), ran(1));
      turn(compact, ran(3));
      turn(woken, running);
    },
  },
  {
    name: "work on comments is woken after an ordinary message left the queue",
    isLimited: true,
    turns: (turn) => {
      turn(commentsOn("card"), ran(1));
      turn(ordinary, neverRan(3));
      turn(woken, running);
    },
  },
  {
    name: "work on comments is woken while an ordinary message waits",
    isLimited: true,
    turns: (turn) => {
      turn(commentsOn("card"), ran(1));
      turn(ordinary, { status: "queued", startedAt: null, completedAt: null });
      turn(woken, running);
    },
  },
  {
    name: "work on comments gets its task's result after an ordinary turn",
    isLimited: true,
    turns: (turn) => {
      const asked = turn(commentsOn("card"), ran(1));
      turn(ordinary, ran(3));
      turn(resultOf(asked), running);
    },
  },
  {
    name: "ordinary work held behind comments ran last",
    isLimited: false,
    turns: (turn) => {
      turn(ordinary, ran(5));
      turn(commentsOn("card"), ran(1));
      turn(woken, running);
    },
  },
];
it.effect.each(wakes)("a wake has the limit of its own work: $name", ({ isLimited, turns }) => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    turns((message = {}, run = {}) => world.turn("own", message, run));
    assert.isFalse((yield* x("card", 1)).isError);
    const other = yield* x("other", 1);
    assert.equal(other.isError, isLimited, other.text);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("an element that is only named in a message limits nothing", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    const { context } = commentsOn("card");
    const records = context!.records.map((record) => {
      const { commentId: _, ...named } = record as typeof record & { commentId?: string };
      return named;
    });
    world.turn("own", { context: { version: 1, records } });
    assert.isFalse((yield* x("other", 1)).isError);
  }).pipe(Effect.provide(layerWorld(world)));
});
