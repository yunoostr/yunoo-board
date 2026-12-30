import { assert, it } from "@effect/vitest";
import {
  ComposerContextId,
  type DesignCommentRow,
  DesignElementId,
  type DesignOperation,
  EnvironmentId,
  type OrchestrationV2ConversationMessage,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as DesignFiles from "../../../design/DesignFiles.ts";
import {
  ask,
  byHand,
  dragged,
  inApp,
  inFile,
  layerWorld,
  makeWorld,
  theFile,
} from "./designTools.testkit.ts";

const element = (id: string) => DesignElementId.make(id);

/** A message as the app writes it: a numbered list, each comment after the marker of its element. */
const comments = (
  ...said: ReadonlyArray<readonly [elementId: string, text: string]>
): Partial<OrchestrationV2ConversationMessage> => {
  const contextId = (index: number) => ComposerContextId.make(`design-element_note-${index}`);
  return {
    text: [
      "My comments on the design:",
      "",
      ...said.map(([, text], index) => {
        const mark = `${index + 1}. `;
        const words = text.replaceAll("\n", `\n${" ".repeat(mark.length)}`);
        return `${mark}[text](yunoo-context://v1/design-element/${contextId(index)}) ${words}`;
      }),
    ].join("\n"),
    context: {
      version: 1,
      records: said.map(([id], index) => ({
        version: 1,
        kind: "design-element",
        contextId: contextId(index),
        label: "text",
        environmentId: EnvironmentId.make("here"),
        design: inApp,
        elementId: element(id),
        elementType: "text",
        elementVersion: 1,
        name: null,
        commentId: `note-${index}`,
      })),
    },
  };
};
const THREE = comments(["title", "Shorter"], ["card", "Bigger\nand in green"], ["note", "Why?"]);

const create = (id: string, parentId: string, elementType = "rectangle"): DesignOperation => ({
  type: "create",
  id: element(id),
  parentId: element(parentId),
  order: "a5",
  elementType,
  props: { x: 1, y: 1 },
});
const draw = Effect.gen(function* () {
  const page = (yield* theFile).elements[0]!.id;
  yield* byHand(
    create("title", page, "text"),
    create("card", page, "frame"),
    create("box", "card"),
    create("note", page, "text"),
    create("other", page, "frame"),
  );
});

const versionOf = (id: string) => Effect.map(inFile(id), (found) => found!.version);
/** The bot changes an element as it is now. */
const change = Effect.fn(function* (
  id: string,
  settings: Record<string, unknown>,
  answer?: string,
) {
  const said = yield* ask("design_update", {
    id,
    version: yield* versionOf(id),
    settings,
    ...(answer !== undefined && { answer }),
  });
  assert.isFalse(said.isError, said.text);
});

const files = DesignFiles.DesignFiles;
const review = files.pipe(
  Effect.flatMap((service) => service.commentWork(inApp).pipe(Stream.runHead)),
  Effect.map((work) => Option.getOrThrow(work).rows),
);
const states = Effect.map(review, (rows) =>
  Object.fromEntries(rows.map(({ elementId, state }) => [elementId, state])),
);
const asked = (rows: ReadonlyArray<DesignCommentRow>, ...ids: ReadonlyArray<string>) =>
  rows.filter(({ elementId }) => ids.includes(elementId));
let undos = 0;
const undo = Effect.fn(function* (...ids: ReadonlyArray<string>) {
  const elements = asked(yield* review, ...ids);
  const { left } = yield* (yield* files).undoComments({
    target: inApp,
    batchId: `undo-${++undos}`,
    elements,
  });
  return left.map(({ elementId }) => elementId as string);
});
/** The drawing, without what goes up with each change. */
const drawing = Effect.map(theFile, ({ elements }) =>
  elements.map(({ version: _, ...each }) => each),
);

it.effect("three comments in one message have three answers, each with its own changes", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    assert.deepStrictEqual(yield* review, []);
    world.turn("own", THREE);
    yield* change("title", { x: 5 }, "  Two words now.  ");
    // From the first one on, the others are listed too.
    assert.deepStrictEqual(yield* states, { title: "made", card: "none", note: "none" });

    yield* change("card", { fill: "#00ff00" });
    yield* change("box", { x: 5 });
    yield* change("card", {}, "Green, and its box moved.");
    const before = yield* theFile;
    yield* change("note", {}, "It says when to leave: I left it.");
    assert.deepStrictEqual(yield* theFile, before);

    const rows = yield* review;
    assert.deepStrictEqual(
      rows.map(({ elementId, comments: said, answer, state }) => [elementId, said, answer, state]),
      [
        ["title", ["Shorter"], "Two words now.", "made"],
        ["card", ["Bigger\nand in green"], "Green, and its box moved.", "made"],
        ["note", ["Why?"], "It says when to leave: I left it.", "none"],
      ],
    );
    assert.equal(new Set(rows.map(({ messageId }) => messageId)).size, 1);
    // The drawing by hand is what was there before the first change.
    assert.equal(rows[0]!.before?.revision, 1);
    assert.equal(rows[2]!.before, null);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect(
  "taking one change back leaves the others, and what was created or deleted follows",
  () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* draw;
      const before = yield* drawing;
      world.turn("own", THREE);
      yield* change("title", { x: 5 }, "Moved");
      yield* change("card", { x: 7 });
      yield* change("card", { x: 9, name: "Card" });
      const made = yield* ask("design_create", {
        elements: [{ type: "star", parent: "card", before: "box" }],
      });
      assert.isFalse(made.isError, made.text);
      const gone = yield* ask("design_delete", { id: "box", version: yield* versionOf("box") });
      assert.isFalse(gone.isError, gone.text);
      const removed = yield* ask("design_delete", { id: "note", version: 1 });
      assert.isFalse(removed.isError, removed.text);
      // Its element is gone, and its comment still gets an answer.
      const answered = yield* ask("design_update", {
        id: "note",
        version: 1,
        settings: {},
        answer: "Gone",
      });
      assert.isFalse(answered.isError, answered.text);

      assert.deepStrictEqual(yield* undo("card"), []);
      assert.deepStrictEqual(yield* states, { title: "made", card: "undone", note: "made" });
      const ids = (yield* theFile).elements.map(({ id }) => id as string);
      assert.isTrue(ids.includes("box"));
      assert.isFalse(ids.includes(made.data.created[0]!.id));
      assert.deepStrictEqual((yield* inFile("card"))!.props, { x: 1, y: 1 });
      assert.equal((yield* inFile("title"))!.props.x, 5);
      assert.equal(yield* inFile("note"), undefined);

      assert.deepStrictEqual(yield* undo("title", "note"), []);
      assert.deepStrictEqual(yield* drawing, before);
    }).pipe(Effect.provide(layerWorld(world)));
  },
);

it.effect("a correction by hand is never taken back, and the rest still is", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    world.turn("own", THREE);
    yield* change("title", { x: 5 }, "Moved");
    yield* change("card", { x: 5 }, "Moved");
    yield* change("note", { x: 5 }, "Moved");
    // On another setting, and even when the bot changed the element once more after it.
    yield* dragged("title", 40);
    yield* change("title", { name: "Title" });
    const title = yield* inFile("title");

    assert.deepStrictEqual(yield* undo("title"), ["title"]);
    assert.deepStrictEqual(yield* undo("title", "card", "note"), ["title"]);
    assert.deepStrictEqual(yield* inFile("title"), title);
    assert.deepStrictEqual(yield* states, { title: "made", card: "undone", note: "undone" });
    assert.equal((yield* inFile("card"))!.props.x, 1);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("what a hand put into a bot's frame, or deleted around its work, stays as it is", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    world.turn("own", THREE);
    const made = yield* ask("design_create", { elements: [{ type: "frame", parent: "card" }] });
    const frame = made.data.created[0]!.id;
    yield* byHand(create("mine", frame));
    assert.deepStrictEqual(yield* undo("card"), ["card"]);
    assert.notEqual(yield* inFile("mine"), undefined);

    // The bot takes the title out of a frame, and the user deletes that frame.
    yield* byHand({
      type: "move",
      id: element("title"),
      expectedVersion: yield* versionOf("title"),
      parentId: element("other"),
      order: "a1",
    });
    world.turn("own", comments(["title", "Out of there"], ["card", "In here"]));
    const moved = yield* ask("design_move", {
      id: "title",
      version: yield* versionOf("title"),
      parent: "card",
    });
    assert.isFalse(moved.isError, moved.text);
    yield* byHand({
      type: "delete",
      id: element("other"),
      expectedVersion: 1,
      seenRevision: (yield* theFile).revision,
    });
    assert.include(yield* undo("title"), "title");
    assert.equal((yield* inFile("title"))!.parentId, "card");
    assert.equal(yield* inFile("other"), undefined);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("a neighbour that only made room does not keep a change from being taken back", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    yield* byHand(create("twin", "card"));
    world.turn("own", THREE);
    const made = yield* ask("design_create", {
      elements: [{ type: "star", parent: "card", before: "twin" }],
    });
    assert.isFalse(made.isError, made.text);
    yield* dragged("box", 60);
    yield* dragged("twin", 60);
    assert.deepStrictEqual(yield* undo("card"), []);
    assert.equal(yield* inFile(made.data.created[0]!.id), undefined);
    assert.equal((yield* inFile("box"))!.props.x, 60);
    assert.equal((yield* inFile("twin"))!.props.x, 60);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect(
  "changes of two comments that meet can be taken back together, or one after the other",
  () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* draw;
      const before = yield* drawing;
      const inside = comments(["card", "Remove it"], ["box", "Move it"]);
      world.turn("own", inside);
      yield* change("box", { x: 5 });
      yield* ask("design_delete", {
        id: "card",
        version: 1,
        code: (yield* ask("design_read", { id: "card" })).data.holds.code,
      });
      assert.equal(yield* inFile("card"), undefined);
      // Its element is in what was deleted since: that goes first.
      assert.deepStrictEqual(yield* undo("box"), ["box"]);
      assert.deepStrictEqual(yield* undo("card"), []);
      assert.equal((yield* inFile("box"))!.props.x, 5);
      assert.deepStrictEqual(yield* undo("box"), []);
      assert.deepStrictEqual(yield* drawing, before);

      world.turn("own", inside);
      yield* change("box", { x: 5 });
      yield* change("card", { x: 5 });
      yield* change("box", { x: 6 });
      assert.deepStrictEqual(yield* undo("card", "box"), []);
      assert.deepStrictEqual(yield* drawing, before);
    }).pipe(Effect.provide(layerWorld(world)));
  },
);

it.effect("asked again after a lost answer, a change is taken back once", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    world.turn("own", THREE);
    yield* change("title", { x: 5 }, "Moved");
    const input = {
      target: inApp,
      batchId: "undo-again",
      elements: asked(yield* review, "title"),
    };
    const service = yield* files;
    assert.deepStrictEqual(yield* service.undoComments(input), { left: [] });
    const { revision } = yield* theFile;
    assert.deepStrictEqual(yield* service.undoComments(input), { left: [] });
    // As from another window, which asks on its own.
    assert.deepStrictEqual(yield* service.undoComments({ ...input, batchId: "undo-other" }), {
      left: [],
    });
    assert.equal((yield* theFile).revision, revision);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("kept changes leave the list, and come back when the bot goes on", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    world.turn("own", THREE);
    yield* change("title", { x: 5 }, "Moved");
    const service = yield* files;
    yield* service.keepComments({ target: inApp, elements: yield* review });
    assert.deepStrictEqual(yield* review, []);
    assert.equal((yield* inFile("title"))!.props.x, 5);

    yield* change("title", { x: 6 });
    assert.deepStrictEqual(
      (yield* review).map(({ elementId, answer }) => [elementId, answer]),
      [["title", "Moved"]],
    );
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("what was kept is the new start: only what the bot did after it is taken back", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    world.turn("own", THREE);
    yield* change("title", { x: 5 }, "Moved");
    yield* change("card", { x: 5 }, "Moved");
    yield* undo("card");
    const service = yield* files;
    yield* service.keepComments({ target: inApp, elements: yield* review });
    const kept = yield* theFile;

    // Only words, on what was kept and on what was undone: there is nothing to take back.
    yield* change("title", {}, "It is where it should be.");
    yield* change("card", {}, "As you like.");
    assert.deepStrictEqual(yield* states, { title: "none", card: "none" });
    assert.deepStrictEqual(yield* undo("title", "card"), []);
    assert.deepStrictEqual(yield* theFile, kept);

    yield* change("title", { x: 6, name: "Title" });
    const [title] = yield* review;
    assert.deepStrictEqual([title!.state, title!.before?.revision], ["made", kept.revision]);
    assert.deepStrictEqual(yield* undo("title"), []);
    assert.deepStrictEqual((yield* inFile("title"))!.props, { x: 5, y: 1 });
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("an undo is a version of its own, after what a hand just drew", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    world.turn("own", THREE);
    yield* change("title", { x: 5 }, "Moved");
    yield* dragged("other", 40);
    const mine = yield* drawing;
    yield* undo("title");
    yield* dragged("other", 60);
    // The bot goes on, and does not take the undo into its own version.
    yield* change("card", { x: 5 });

    const service = yield* files;
    const { versions } = yield* service.versions(inApp);
    assert.deepStrictEqual(
      versions.map(({ kind, by }) => [kind, by.type]),
      [
        ["drawn", "bot"],
        ["drawn", "owner"],
        ["undone", "owner"],
        ["drawn", "owner"],
        ["drawn", "bot"],
        ["drawn", "owner"],
      ],
    );
    const { id, revision } = versions[3]!;
    const parts = yield* service
      .readVersion({ target: inApp, versionId: id, revision })
      .pipe(Stream.runCollect);
    assert.deepStrictEqual(
      parts.flatMap((part) =>
        part.type === "snapshot" ? part.elements.map(({ version: _, ...each }) => each) : [],
      ),
      mine,
    );
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("elements put inside each other since are not said to be undone", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    yield* byHand(create("inner", "other", "frame"));
    world.turn("own", comments(["inner", "Out of there"], ["card", "Here"], ["title", "Move it"]));
    const moved = yield* ask("design_move", { id: "inner", version: 1, parent: "card" });
    assert.isFalse(moved.isError, moved.text);
    yield* change("title", { x: 5 });
    yield* byHand({
      type: "move",
      id: element("other"),
      expectedVersion: 1,
      parentId: element("inner"),
      order: "a1",
    });
    const before = yield* theFile;
    assert.deepStrictEqual(yield* undo("inner"), ["inner"]);
    assert.deepStrictEqual(yield* theFile, before);
    assert.deepStrictEqual(yield* undo("inner", "title"), ["inner"]);
    assert.deepStrictEqual(yield* states, { inner: "made", card: "none", title: "undone" });
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("an answer goes under a comment of this work, and nowhere else", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    const { revision } = yield* theFile;
    const tried = (id: string, settings: object) =>
      ask("design_update", { id, version: 1, settings, answer: "Done" });
    // Work without comments, then an element that has none.
    for (const settings of [{}, { x: 5 }]) {
      const refused = yield* tried("title", settings);
      assert.equal(refused.data.code, "invalid_request", refused.text);
      assert.include(refused.data.message, "Leave answer out");
    }
    world.turn("own", THREE);
    assert.isTrue((yield* tried("other", {})).isError);
    assert.isTrue((yield* tried("other", { x: 5 })).isError);
    assert.equal((yield* theFile).revision, revision);
    assert.deepStrictEqual(yield* review, []);
  }).pipe(Effect.provide(layerWorld(world)));
});

it.effect("what is forgotten by the journal is said, and not taken back", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* draw;
    world.turn("own", THREE);
    yield* change("title", { x: 5 }, "Moved");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE design_changes SET before_json = NULL`;
    const [title] = yield* review;
    assert.deepStrictEqual([title!.state, title!.before], ["lost", null]);
    assert.deepStrictEqual(yield* undo("title"), ["title"]);
    assert.equal((yield* inFile("title"))!.props.x, 5);
  }).pipe(Effect.provide(layerWorld(world)));
});
