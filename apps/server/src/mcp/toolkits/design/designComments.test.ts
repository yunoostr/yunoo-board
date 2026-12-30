import { assert, it } from "@effect/vitest";
import {
  ComposerContextId,
  DesignElementId,
  type DesignOperation,
  EnvironmentId,
  type OrchestrationV2ConversationMessage,
} from "@yunoo/contracts";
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
    world.messages.push({ ...commentsOn("title"), runId: asked });
    assert.isFalse((yield* x("title", 1)).isError);
    assert.equal((yield* x("other", 1)).data.code, "capability_denied");

    world.turn("own", { text: "Now the other card" });
    const free = yield* x("other", 1);
    assert.isFalse(free.isError, free.text);
    world.turn("own", { notification });
    assert.isFalse((yield* x("other", 2)).isError);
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
