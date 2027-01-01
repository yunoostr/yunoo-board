// What a bot does with a frame that lays out what it holds.
import { assert, it } from "@effect/vitest";
import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { layoutChange } from "./designPlaces.ts";
import { ask, byHand, inFile, layerWorld, makeWorld, theFile } from "./designTools.testkit.ts";
import { designTree } from "./designTree.ts";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

/** Draws a frame named `frame` and what it holds, and gives their ids by key. */
const drawn = (
  frame: DesignProps,
  ...held: ReadonlyArray<
    readonly [key: string, type: string, settings: DesignProps, parent?: string]
  >
) =>
  Effect.gen(function* () {
    const { data, isError, text } = yield* ask("design_create", {
      elements: [
        { key: "frame", type: "frame", settings: frame },
        ...held.map(([key, type, settings, parent = "frame"]) => ({ key, type, settings, parent })),
      ],
    });
    assert.isFalse(isError, text);
    const ids = new Map(data.created.map(({ key, id }) => [key!, id]));
    return (key: string) => ids.get(key)!;
  });
const update = (id: string, settings: object) =>
  Effect.gen(function* () {
    const { version } = (yield* inFile(id))!;
    return yield* ask("design_update", { id, version, settings });
  });
const settingsOf = (id: string) => Effect.map(inFile(id), (element) => element!.props);
const setByHand = (id: string, props: DesignProps) =>
  Effect.gen(function* () {
    const { version } = (yield* inFile(id))!;
    const operation = { type: "update", id: DesignElementId.make(id) } as const;
    yield* byHand({ ...operation, expectedVersion: version, props });
  });
const lock = (id: string) => setByHand(id, { locked: true });
/** What a screen saves with a text it has measured. */
const measured = setByHand;
/** The ids listed in an element, with their lines. */
const listed = (inside: string) =>
  Effect.map(ask("design_list", { inside }), ({ data }) => data.elements.split("\n"));
const COLUMN = { mode: "column", gap: 10, padding: { top: 20, left: 20 } };

it.effect("a bot draws a frame that lays out what it holds, and reads it as such", () =>
  Effect.gen(function* () {
    const id = yield* drawn(
      { width: 300, layout: { ...COLUMN, align: "stretch" }, sizing: { vertical: "hug" } },
      ["row", "rectangle", { height: 40, sizing: { horizontal: "fill" } }],
      ["words", "text", { text: "Hello", grow: "width" }],
      ["dot", "ellipse", { width: 12, height: 12 }],
    );
    const lines = yield* listed(id("frame"));
    assert.deepStrictEqual(lines, [
      `${id("row")} rectangle v1 fill×40`,
      `${id("words")} text v1 hug×hug text "Hello"`,
      `${id("dot")} ellipse v1 12×12`,
    ]);
    const { data } = yield* ask("design_list", {});
    assert.include(data.elements, `${id("frame")} frame v1 0,0 300×hug column holds 3`);
    const look = yield* ask("design_look", { id: id("row") });
    assert.include(look.data.description, "fill×40, number 1 of 3");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a look says what does not fit in a frame with a layout, without a browser too", () =>
  Effect.gen(function* () {
    const id = yield* drawn(
      { name: "Login", width: 320, height: 300, fill: "#ffffff", layout: COLUMN },
      ["pale", "text", { text: "Almost white", fill: "#f7f7f7", sizing: { horizontal: "fill" } }],
      ["long", "text", { text: "word ".repeat(40), fontSize: 20, width: 280, height: 40 }],
      ["tall", "rectangle", { name: "Tall", width: 200, height: 400, fill: "#3366ff" }],
      ["wide", "rectangle", { name: "Wide", width: 360, height: 10, fill: "#3366ff" }],
    );
    const { description } = (yield* ask("design_look", { id: id("frame") })).data;
    assert.match(description, /is hard to read: #f7f7f7 on #ffffff/);
    assert.match(description, /needs about \d+ of height for \d+ lines, and has 40/);
    assert.match(description, /"Tall" \(\w+\) goes about \d+ past the bottom edge of "Login"/);
    assert.match(description, /"Wide" \(\w+\) goes about 60 past the right edge of "Login"/);

    // One that is as large as what it holds, and one with room, have nothing to say.
    const fine = yield* drawn(
      { width: 320, layout: COLUMN, sizing: { vertical: "hug" } },
      [
        "long",
        "text",
        { text: "word ".repeat(40), grow: "height", sizing: { horizontal: "fill" } },
      ],
      ["tall", "rectangle", { width: 200, height: 400, fill: "#3366ff" }],
    );
    const look = yield* ask("design_look", { id: fine("frame") });
    assert.include(look.data.description, "No problem found");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a layout puts elements in the order they are read, in one change", () =>
  Effect.gen(function* () {
    const id = yield* drawn(
      box(0, 0, 300, 400),
      ["last", "rectangle", box(20, 210, 200, 40)],
      ["gone", "rectangle", { ...box(0, 0, 9, 9), hidden: true }],
      ["first", "rectangle", box(22, 20, 200, 40)],
      ["middle", "rectangle", box(18, 110, 200, 40)],
    );
    const { revision } = yield* theFile;
    const answer = yield* update(id("frame"), { layout: COLUMN });
    assert.isFalse(answer.isError, answer.text);
    assert.notProperty(answer.data, "note");
    assert.equal((yield* theFile).revision, revision + 1);
    const order = (yield* listed(id("frame"))).map((line) => line.split(" ")[0]);
    assert.deepStrictEqual(order, ["first", "middle", "last", "gone"].map(id));
    // Another setting of the layout leaves the order alone.
    yield* update(id("first"), { y: 390 });
    yield* update(id("frame"), { layout: { gap: 4 } });
    assert.deepStrictEqual(
      (yield* listed(id("frame"))).map((line) => line.split(" ")[0]),
      order,
    );
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect.each([{ layout: null }, { layout: { mode: "free" } }])(
  "everything stays where it was once $layout ends a layout",
  (settings) =>
    Effect.gen(function* () {
      const id = yield* drawn(
        { width: 300, layout: { ...COLUMN, padding: { top: 20, left: 20, right: 30 } } },
        ["wide", "rectangle", { ...box(7, 7, 1, 40), sizing: { horizontal: "fill" } }],
        ["turned", "rectangle", { ...box(500, 500, 60, 20), rotation: 90 }],
        ["group", "group", { x: 90, y: 90 }],
        ["held", "rectangle", box(10, 10, 30, 30), "group"],
        ["inner", "frame", { layout: { mode: "row", gap: 5 } }],
        ["one", "rectangle", box(0, 0, 10, 15), "inner"],
        ["two", "rectangle", box(0, 0, 10, 25), "inner"],
      );
      const answer = yield* update(id("frame"), settings);
      assert.isFalse(answer.isError, answer.text);
      assert.notProperty(answer.data, "note");
      assert.deepInclude(yield* settingsOf(id("frame")), { width: 300, height: 205 });
      assert.deepStrictEqual(yield* settingsOf(id("wide")), {
        ...box(20, 20, 250, 40),
        sizing: {},
      });
      // 20 wide and 60 high once turned, at 20,70.
      assert.deepInclude(yield* settingsOf(id("turned")), box(0, 90, 60, 20));
      assert.deepStrictEqual(yield* settingsOf(id("group")), { x: 10, y: 130 });
      // It is still as large as what it holds, and says no number for that.
      const inner = yield* settingsOf(id("inner"));
      assert.deepInclude(inner, { x: 20, y: 180 });
      assert.notProperty(inner, "width");
      // The inner frame still lays out what it holds.
      assert.deepInclude(yield* settingsOf(id("two")), { x: 0 });
    }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("says when the size of a text had to be estimated", () =>
  Effect.gen(function* () {
    const id = yield* drawn(
      { width: 300, layout: COLUMN },
      ["seen", "text", { text: "Seen once", grow: "width" }],
      ["new", "text", { text: "Never seen", grow: "width" }],
      ["under", "rectangle", { width: 10, height: 10 }],
    );
    yield* measured(id("seen"), { width: 90, height: 21 });
    const answer = yield* update(id("frame"), { layout: null });
    assert.include(answer.data.note, "the size of 1 text was estimated");
    assert.deepInclude(yield* settingsOf(id("seen")), box(20, 20, 90, 21));
    const settings = yield* settingsOf(id("new"));
    assert.deepInclude(settings, { x: 20, y: 51 });
    // An estimate is not written down as if it had been measured.
    assert.notProperty(settings, "height");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("estimates a text word by word, and one without room for a word", () =>
  Effect.gen(function* () {
    const text = { fontSize: 10, grow: "height", sizing: { horizontal: "fill" } };
    const id = yield* drawn(
      { width: 100, layout: { mode: "column" } },
      // 4.6 a letter: three words of 5 letters go on one line of 100, not four.
      ["words", "text", { ...text, text: "aaaaa aaaaa aaaaa aaaaa\nb" }],
      ["long", "text", { ...text, text: "a".repeat(40) }],
      ["under", "rectangle", { width: 10, height: 10 }],
    );
    yield* update(id("frame"), { layout: null });
    assert.deepInclude(yield* settingsOf(id("long")), { y: 36, width: 100 });
    assert.deepInclude(yield* settingsOf(id("under")), { y: 60 });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("does not move what the user locked by giving or ending a layout", () =>
  Effect.gen(function* () {
    const id = yield* drawn(
      box(0, 0, 300, 400),
      ["one", "rectangle", box(20, 20, 200, 40)],
      ["two", "rectangle", box(20, 90, 200, 40)],
    );
    yield* lock(id("two"));
    const before = yield* theFile;
    const refused = yield* update(id("frame"), { layout: COLUMN });
    assert.equal(refused.data.code, "capability_denied", refused.text);
    assert.include(refused.data.message, `The user locked "${id("two")}"`);
    assert.deepStrictEqual(yield* theFile, before);

    // Where it is already, it does not move.
    const kept = yield* update(id("frame"), { layout: { ...COLUMN, gap: 30 } });
    assert.isFalse(kept.isError, kept.text);
    const freed = yield* update(id("frame"), { layout: null });
    assert.isFalse(freed.isError, freed.text);
    yield* update(id("frame"), { layout: { ...COLUMN, gap: 30 } });
    yield* update(id("frame"), { layout: { gap: 99 } });
    const stays = yield* update(id("frame"), { layout: null });
    assert.equal(stays.data.code, "capability_denied", stays.text);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("places an element of a layout by its order, and lets it out with its size", () =>
  Effect.gen(function* () {
    const id = yield* drawn(
      { width: 300, layout: COLUMN },
      ["one", "rectangle", { height: 40, sizing: { horizontal: "fill" } }],
      ["two", "rectangle", { width: 10, height: 10 }],
    );
    const nowhere = yield* ask("design_move", { id: id("two"), version: 1, x: 4 });
    assert.equal(nowhere.data.code, "invalid_request", nowhere.text);
    assert.include(nowhere.data.message, "places what it holds");
    const first = yield* ask("design_move", { id: id("two"), version: 1, before: id("one") });
    assert.isFalse(first.isError, first.text);
    const page = (yield* inFile(id("frame")))!.parentId!;
    const out = { id: id("one"), version: 1, parent: page, x: 400, y: 5 };
    const moved = yield* ask("design_move", out);
    assert.isFalse(moved.isError, moved.text);
    assert.deepInclude(yield* settingsOf(id("one")), box(400, 5, 280, 40));
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect.each([
  { text: "Much longer than it was, on several lines from now on" },
  { fontSize: 40 },
  { lineHeight: 3 },
  { fontFamily: "JetBrains Mono" },
  { list: "bullet" },
  { width: 60 },
  // Not measured either: a bot cannot know it.
  { text: "Longer than it was before", height: 20 },
])("does not take a size measured before a bot set %o", (settings) =>
  Effect.gen(function* () {
    const id = yield* drawn(
      { width: 300, layout: { mode: "column", gap: 10 } },
      ["words", "text", { width: 90, text: "Seen once", grow: "height" }],
      ["under", "rectangle", { width: 10, height: 10 }],
    );
    yield* measured(id("words"), { height: 7 });
    // Its look has nothing to do with its size.
    yield* update(id("words"), { fill: "#112233" });
    assert.deepInclude(yield* settingsOf(id("words")), { height: 7 });
    assert.isFalse((yield* update(id("words"), settings)).isError);
    // Another call, which knows nothing of the one before.
    const answer = yield* update(id("frame"), { layout: null });
    assert.include(answer.data.note, "the size of 1 text was estimated");
    const { y } = yield* settingsOf(id("under"));
    assert.isAbove(Number(y), 25);
    // Nor does the one after take the estimate for a measure.
    yield* update(id("frame"), { layout: { mode: "column", gap: 10 } });
    const again = yield* update(id("frame"), { layout: null });
    assert.include(again.data.note, "the size of 1 text was estimated");
    assert.deepInclude(yield* settingsOf(id("under")), { y });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a text that says nothing of its size is measured by the screen once it is let go", () =>
  Effect.gen(function* () {
    const COLUMNS = { mode: "column", gap: 10 };
    const draw = drawn(
      { width: 300, layout: COLUMNS },
      ["free", "text", { text: "Welcome", fontSize: 32 }],
      ["wide", "text", { text: "Welcome", fontSize: 32, width: 120 }],
      ["filled", "text", { text: "Welcome", sizing: { horizontal: "fill" } }],
      ["tall", "text", { text: "Welcome", grow: "height" }],
      ["fixed", "text", { text: "Welcome", width: 120, height: 50 }],
    );
    const id = yield* draw;
    for (const _ of [1, 2]) {
      const answer = yield* update(id("frame"), { layout: null });
      assert.include(answer.data.note, "the size of 4 texts was estimated");
      const free = yield* settingsOf(id("free"));
      assert.include(free, { grow: "width" });
      assert.notProperty(free, "width");
      assert.notProperty(free, "height");
      const wide = yield* settingsOf(id("wide"));
      assert.include(wide, { grow: "height", width: 120 });
      assert.notProperty(wide, "height");
      const filled = yield* settingsOf(id("filled"));
      assert.include(filled, { grow: "height", width: 300 });
      assert.notProperty(filled, "height");
      const tall = yield* settingsOf(id("tall"));
      assert.include(tall, { grow: "width" });
      assert.notProperty(tall, "width");
      const fixed = yield* settingsOf(id("fixed"));
      assert.include(fixed, { width: 120, height: 50 });
      assert.notProperty(fixed, "grow");
      const given = yield* update(id("frame"), { layout: COLUMNS });
      assert.include(given.data.note, "estimated to read the order");
    }

    // Taken out of the frame, too.
    const other = yield* draw;
    const page = (yield* inFile(other("frame")))!.parentId!;
    for (const [key, grow] of [
      ["free", "width"],
      ["wide", "height"],
    ] as const) {
      const out = { id: other(key), version: 1, parent: page, x: 400, y: 5 };
      const moved = yield* ask("design_move", out);
      assert.isFalse(moved.isError, moved.text);
      const settings = yield* settingsOf(other(key));
      assert.include(settings, { x: 400, y: 5, grow });
      assert.notProperty(settings, "height");
      assert.equal(settings.width, key === "wide" ? 120 : undefined);
    }
    // It has no number to show yet.
    const lines = yield* listed(page);
    const lineOf = (key: string) => lines.find((line) => line.trimStart().startsWith(other(key)));
    assert.include(lineOf("free"), " 400,5 hug×hug ");
    assert.include(lineOf("wide"), " 400,5 120×hug ");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect.each(["row", "column"] as const)(
  "a frame that a %s stretches stays as large once it is let go",
  (mode) =>
    Effect.gen(function* () {
      const outer = { width: 300, height: 200, layout: { mode, align: "stretch" } };
      const hug = { sizing: { horizontal: "hug", vertical: "hug" } };
      // The other side goes on following what it holds.
      const size =
        mode === "row"
          ? { height: 200, sizing: { horizontal: "hug" } }
          : { width: 300, sizing: { vertical: "hug" } };
      const make = drawn(
        outer,
        ["in", "frame", { ...hug, layout: { mode, align: "end", justify: "end" } }],
        ["x", "rectangle", { width: 40, height: 30 }, "in"],
      );
      const id = yield* make;
      yield* update(id("frame"), { layout: null });
      const other = yield* make;
      const page = (yield* inFile(other("frame")))!.parentId!;
      const out = { id: other("in"), version: 1, parent: page, x: 400, y: 5 };
      const moved = yield* ask("design_move", out);
      assert.isFalse(moved.isError, moved.text);
      for (const inner of [id("in"), other("in")]) {
        assert.deepInclude(yield* settingsOf(inner), size);
      }
    }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("words in the middle of a tall row stay there once it is let go", () =>
  Effect.gen(function* () {
    const id = yield* drawn(
      { width: 300, height: 200, layout: { mode: "row", align: "stretch" } },
      ["low", "text", { width: 90, text: "Low tide", grow: "height", verticalAlign: "middle" }],
    );
    yield* update(id("frame"), { layout: null });
    assert.deepInclude(yield* settingsOf(id("low")), { width: 90, height: 200, grow: "none" });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a height that comes from an estimate is not written on words in the middle of it", () =>
  Effect.gen(function* () {
    const low = { width: 90, text: "Low tide", grow: "height", verticalAlign: "middle" };
    const make = (height: number) =>
      drawn(
        { width: 300, layout: { mode: "row", align: "stretch" } },
        ["low", "text", low],
        ["beside", "rectangle", { width: 10, height }],
      );
    // As high as its words, which nobody has measured.
    const guessed = yield* make(5);
    yield* update(guessed("frame"), { layout: null });
    const settings = yield* settingsOf(guessed("low"));
    assert.deepInclude(settings, { width: 90, grow: "height" });
    assert.notProperty(settings, "height");
    // As high as what is beside it, however high the words are.
    const known = yield* make(200);
    yield* update(known("frame"), { layout: null });
    assert.deepInclude(yield* settingsOf(known("low")), { height: 200, grow: "none" });
    // Taken out of the frame, too.
    const other = yield* make(5);
    const page = (yield* inFile(other("frame")))!.parentId!;
    const out = { id: other("low"), version: 1, parent: page, x: 400, y: 5 };
    assert.isFalse((yield* ask("design_move", out)).isError);
    assert.notProperty(yield* settingsOf(other("low")), "height");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it("works each of 64 frames in each other out once", () => {
  const LEVELS = 64;
  const frame = (level: number, props: DesignProps): DesignElement => ({
    id: DesignElementId.make(`f${level}`),
    parentId: level === 0 ? null : DesignElementId.make(`f${level - 1}`),
    order: "a0",
    type: "frame",
    version: 1,
    props,
  });
  const elements = Array.from({ length: LEVELS }, (_, level) =>
    // One side is fixed, so each asks the next one for its size.
    frame(level, { height: 20, layout: { mode: "row", padding: { left: 1 } } }),
  );
  const tree = designTree(elements);
  let asked = 0;
  const counted = {
    ...tree,
    childrenOf: (id: string | null) => {
      asked++;
      // Before the time it would take is what fails.
      if (asked > 40 * LEVELS ** 2) throw new Error("worked out again and again");
      return tree.childrenOf(id);
    },
  };
  const change = layoutChange(counted, elements, elements[0]!, { layout: null });
  assert.deepInclude(change?.props, { width: LEVELS });
});
