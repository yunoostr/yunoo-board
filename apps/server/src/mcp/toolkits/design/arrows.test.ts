import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  ask,
  byHand,
  dragged,
  inFile,
  layerWorld,
  makeWorld,
  theFile,
} from "./designTools.testkit.ts";

type Element = Record<string, unknown>;
const at = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height });

/** Draws elements in one call, and gives their ids by key. */
const draw = (...elements: ReadonlyArray<Element>) =>
  Effect.map(ask("design_create", { elements }), (answer) => {
    assert.isFalse(answer.isError, answer.text);
    return new Map(answer.data.created.map(({ key, id }) => [key, id]));
  });
const box = (key: string, x: number, y: number, more: Element = {}) => ({
  key,
  type: "rectangle",
  settings: { ...at(x, y), fill: "#dbe7f0" },
  ...more,
});
const line = (from: string, to: string, settings: Element = {}, more: Element = {}) => ({
  key: "arrow",
  type: "line",
  settings: { from, to, end: "arrow", ...settings },
  ...more,
});

it.effect("draws a diagram of ten boxes in one call, each arrow on the two it joins", () =>
  Effect.gen(function* () {
    const keys = Array.from({ length: 10 }, (_, index) => `box-${index}`);
    const ids = yield* draw(
      ...keys.map((key, index) => box(key, (index % 5) * 200, Math.floor(index / 5) * 200)),
      ...keys.slice(1).map((key, index) => ({ ...line(keys[index]!, key), key: `arrow-${index}` })),
    );
    const { elements } = yield* theFile;
    const lines = elements.filter(({ type }) => type === "line");
    assert.lengthOf(lines, 9);
    for (const [index, each] of keys.slice(1).entries()) {
      const { props } = lines.find(({ id }) => id === ids.get(`arrow-${index}`))!;
      assert.deepInclude(props, { from: ids.get(keys[index]!), to: ids.get(each), end: "arrow" });
      // It shows, whoever draws it.
      assert.isDefined(props.strokes);
    }
    // What it says of its own place is where it goes, short of its head.
    const first = lines.find(({ id }) => id === ids.get("arrow-0"))!;
    assert.deepInclude(first.props, { x: 100, y: 30, width: 96 });
    const { data } = yield* ask("design_list", {});
    assert.include(data.elements, ` ${ids.get("box-0")}→${ids.get("box-1")}`);
    const look = yield* ask("design_look", {
      id: elements.find(({ type }) => type === "page")!.id,
    });
    assert.include(look.data.description, "No problem found");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("refuses ends on what is not there or cannot hold one, before anything is drawn", () =>
  Effect.gen(function* () {
    const { created } = (yield* ask("design_create", {
      elements: [box("a", 0, 0), { key: "page-2", type: "page" }, box("b", 200, 0)],
    })).data;
    const [a, page, b] = created.map(({ id }) => id) as [string, string, string];
    const before = (yield* theFile).elements.length;
    for (const [from, to, why] of [
      [a, "nobody", 'to: there is no element "nobody"'],
      [page, a, "from: a line hangs on an element of its own page"],
      [a, a, "from and to are the same element"],
    ] as const) {
      const refused = yield* ask("design_create", {
        elements: [box("more", 0, 0), line(from, to)],
      });
      assert.isTrue(refused.isError);
      assert.include(refused.data.message, "Nothing was drawn.");
      assert.include(refused.data.message, why);
    }
    const inside = yield* ask("design_create", {
      elements: [
        { key: "frame", type: "frame", settings: at(0, 0, 400, 400) },
        line("frame", b, {}, { parent: "frame" }),
      ],
    });
    assert.include(inside.data.message, "from: a line hangs on");
    assert.lengthOf((yield* theFile).elements, before);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("puts an arrow in what holds both of its ends, and takes no place in a layout", () =>
  Effect.gen(function* () {
    const ids = yield* draw(
      {
        key: "row",
        type: "frame",
        settings: { ...at(100, 100, 400, 200), layout: { mode: "row", gap: 40 } },
      },
      box("a", 0, 0, { parent: "row" }),
      box("b", 0, 0, { parent: "row" }),
      line("a", "b"),
      box("out", 100, 500),
      { ...line("b", "out", { curved: true }), key: "down" },
    );
    const arrow = (yield* inFile(ids.get("arrow")!))!;
    assert.equal(arrow.parentId, ids.get("row"));
    assert.deepInclude(arrow.props, { x: 100, y: 30, width: 36 });
    const down = (yield* inFile(ids.get("down")!))!;
    assert.notEqual(down.parentId, ids.get("row"));
    assert.deepInclude(down.props, { curved: true });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("joins copies of a component, and boxes at one place", () =>
  Effect.gen(function* () {
    const ids = yield* draw(
      {
        key: "card",
        type: "frame",
        settings: { ...at(0, 0, 200, 100), name: "Card", role: "component" },
      },
      { key: "copy", type: "instance", settings: { component: "Card", x: 0, y: 400 } },
      line("card", "copy"),
      box("one", 600, 0),
      box("two", 600, 0),
      { ...line("one", "two"), key: "none" },
    );
    const arrow = (yield* inFile(ids.get("arrow")!))!;
    assert.deepInclude(arrow.props, { x: -48, y: 248, width: 296, rotation: 90 });
    const none = (yield* inFile(ids.get("none")!))!;
    assert.deepInclude(none.props, { x: 650, y: 30, width: 0 });
    const { data } = yield* ask("design_look", { id: ids.get("none")! });
    assert.include(data.description, "No problem found");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("joins combined shapes from outside of what they are combined in", () =>
  Effect.gen(function* () {
    const ids = yield* draw(
      { key: "both", type: "combination", settings: { operation: "unite", fill: "#dbe7f0" } },
      box("one", 0, 0, { parent: "both" }),
      box("two", 50, 0, { parent: "both" }),
      box("b", 300, 0),
      line("both", "b"),
      { ...line("one", "two"), key: "inner" },
    );
    const [both, page] = [ids.get("both")!, (yield* inFile(ids.get("b")!))!.parentId];
    const arrow = (yield* inFile(ids.get("arrow")!))!;
    assert.equal(arrow.parentId, page);
    assert.deepInclude(arrow.props, { from: both, x: 150, y: 30, width: 146 });
    assert.equal((yield* inFile(ids.get("inner")!))!.parentId, page);
    const refused = yield* ask("design_create", {
      elements: [line("one", "two", {}, { parent: both })],
    });
    assert.isTrue(refused.isError);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("moves a box and its arrow follows, and never the arrow itself", () =>
  Effect.gen(function* () {
    const ids = yield* draw(box("a", 0, 0), box("b", 200, 0), line("a", "b"));
    const [b, arrow] = [ids.get("b")!, ids.get("arrow")!];
    const moved = yield* ask("design_move", { id: b, version: 1, x: 400 });
    assert.isFalse(moved.isError, moved.text);
    assert.equal((yield* inFile(arrow))!.version, 1);
    for (const [tool, args] of [
      ["design_move", { x: 5 }],
      ["design_update", { settings: { y: 5 } }],
    ] as const) {
      const refused = yield* ask(tool, { id: arrow, version: 1, ...args });
      assert.include(refused.data.message, "Both ends of this line hang on elements");
    }
    // Let go, the end stays where it was at that moment.
    const free = yield* ask("design_update", { id: arrow, version: 1, settings: { to: null } });
    assert.isFalse(free.isError, free.text);
    const { props } = (yield* inFile(arrow))!;
    assert.notProperty(props, "to");
    assert.deepInclude(props, { from: ids.get("a"), x: 100, width: 296 });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("takes the arrow along when a box goes into the frame of the other", () =>
  Effect.gen(function* () {
    const ids = yield* draw(
      { key: "frame", type: "frame", settings: at(0, 300, 600, 300) },
      box("a", 10, 10, { parent: "frame" }),
      box("b", 200, 0),
      line("a", "b"),
    );
    const [frame, b, arrow] = ["frame", "b", "arrow"].map((key) => ids.get(key)!);
    assert.notEqual((yield* inFile(arrow!))!.parentId, frame);
    const moved = yield* ask("design_move", { id: b, version: 1, parent: frame, x: 300, y: 10 });
    assert.isFalse(moved.isError, moved.text);
    const after = (yield* inFile(arrow!))!;
    assert.equal(after.parentId, frame);
    assert.deepInclude(after.props, { x: 110, y: 40, width: 186 });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("leaves an arrow where it was when its box goes to another page", () =>
  Effect.gen(function* () {
    const ids = yield* draw(box("a", 0, 0), box("b", 200, 0), line("a", "b"), {
      key: "other",
      type: "page",
    });
    const [b, arrow, other] = ["b", "arrow", "other"].map((key) => ids.get(key)!);
    yield* dragged(b!, 500);
    const moved = yield* ask("design_move", { id: b, version: 2, parent: other });
    assert.isFalse(moved.isError, moved.text);
    assert.equal((yield* inFile(b!))!.parentId, other);
    const left = (yield* inFile(arrow!))!;
    assert.notEqual(left.parentId, other);
    assert.deepInclude(left.props, { x: 100, y: 30, width: 396 });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("leaves an arrow where it was when its box is deleted, locked or not", () =>
  Effect.gen(function* () {
    const ids = yield* draw(box("a", 0, 0), box("b", 200, 0), box("c", 0, 300), line("a", "b"), {
      ...line("c", "b"),
      key: "held",
    });
    const [b, arrow, held] = ["b", "arrow", "held"].map((key) => ids.get(key)!);
    const heldBefore = (yield* inFile(held!))!;
    yield* byHand({
      type: "update",
      id: heldBefore.id,
      expectedVersion: heldBefore.version,
      props: { locked: true },
    });
    yield* dragged(b!, 500);
    const gone = yield* ask("design_delete", { id: b, version: 2 });
    assert.isFalse(gone.isError, gone.text);
    assert.isUndefined(yield* inFile(b!));
    const left = (yield* inFile(arrow!))!;
    assert.deepInclude(left.props, { x: 100, y: 30, width: 396 });
    assert.equal((yield* inFile(held!))!.version, 2);
    const { data } = yield* ask("design_list", {});
    assert.include(data.elements, ` ${ids.get("a")}→\n`);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("writes notes by the name of a color, as tall as their words", () =>
  Effect.gen(function* () {
    const ids = yield* draw(
      {
        key: "note",
        type: "text",
        settings: { note: "blue", x: 20, y: 20, text: "Ask the baker" },
      },
      { key: "wide", type: "text", settings: { note: "#ffeedd", width: 300, text: "Flour" } },
    );
    const note = (yield* inFile(ids.get("note")!))!;
    assert.deepInclude(note.props, { note: "#a8d3f5", grow: "height", width: 212 });
    assert.notProperty(note.props, "height");
    assert.isDefined(note.props.fills);
    assert.deepInclude((yield* inFile(ids.get("wide")!))!.props, { note: "#ffeedd", width: 300 });
    const list = yield* ask("design_list", {});
    assert.include(list.data.elements, 'note #a8d3f5 text "Ask the baker"');
    const change = (settings: Element) =>
      ask("design_update", { id: note.id, version: 1, settings });
    assert.include((yield* change({ note: "beige" })).data.message, "note: expected yellow, pink");
    assert.include((yield* change({ grow: "none" })).data.message, "as tall as its words");
    assert.isFalse((yield* change({ note: "green", fill: "#c0e0b0" })).isError);
    const look = yield* ask("design_look", { id: note.id });
    assert.include(look.data.description, "is hard to read: #c0e0b0 on #b5dea0");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);
