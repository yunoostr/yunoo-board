import { assert, it } from "@effect/vitest";
import { DesignElementId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { ask, byHand, inFile, layerWorld, makeWorld } from "./designTools.testkit.ts";

const created = (elements: ReadonlyArray<object>) =>
  Effect.map(ask("design_create", { elements }), (answer) => {
    assert.isFalse(answer.isError, answer.text);
    const ids = new Map(answer.data.created.map(({ key, id }) => [key, id]));
    return { get: (key: string) => ids.get(key)! };
  });
const palette = [
  { key: "clay", type: "color", settings: { name: "Clay", light: "#c2410c", dark: "#fdba74" } },
  { key: "sand", type: "color", settings: { name: "Sand", light: "#fde68a" } },
  {
    key: "title",
    type: "text-style",
    settings: { name: "Title", fontSize: 58, fontFamily: "Literata", fontWeight: 700 },
  },
];

it.effect("a bot saves colors and styles, uses them by name, and reads the names back", () =>
  Effect.gen(function* () {
    const ids = yield* created([
      ...palette,
      {
        key: "night",
        type: "frame",
        settings: { width: 300, height: 200, colorMode: "dark", fill: "clay" },
      },
      {
        key: "words",
        type: "text",
        parent: "night",
        settings: { text: "Kiln open", textStyle: "Title", fill: "Sand", grow: "width" },
      },
    ]);
    const list = yield* ask("design_list", {});
    assert.deepEqual(list.data.saved?.split("\n"), [
      `${ids.get("clay")} color "Clay" v1 #c2410c dark #fdba74`,
      `${ids.get("sand")} color "Sand" v1 #fde68a`,
      `${ids.get("title")} text-style "Title" v1 58 Literata 700`,
    ]);
    // They are no part of the drawing, on any part of the list but the first.
    assert.equal(list.data.total, 3);
    assert.isUndefined((yield* ask("design_list", { inside: ids.get("night") })).data.saved);
    assert.equal((yield* ask("design_list", { inside: "library" })).data.total, 3);

    const night = yield* ask("design_read", { id: ids.get("night") });
    assert.equal(night.data.settings.fill, "Clay");
    const words = (yield* ask("design_read", { id: ids.get("words") })).data;
    assert.deepInclude(words.settings, { fill: "Sand", textStyle: "Title", fontSize: 58 });
    assert.deepInclude((yield* inFile(ids.get("words")))?.props, {
      textStyle: ids.get("title"),
      fills: {
        main: { order: "a0", kind: "solid", color: "#fde68a", colorId: ids.get("sand") },
      },
    });

    // Another color, and one setting of the text said otherwise: neither follows any more.
    yield* ask("design_update", {
      id: words.id,
      version: 1,
      settings: { fill: "#111111", fontSize: 40 },
    });
    const props = (yield* inFile(words.id))?.props;
    assert.notProperty(props, "textStyle");
    assert.deepInclude(props, {
      fontSize: 40,
      fontFamily: "Literata",
      fontWeight: 700,
      fills: { main: { order: "a0", kind: "solid", color: "#111111" } },
    });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("changing a saved color or style reaches what follows it", () =>
  Effect.gen(function* () {
    const ids = yield* created([
      ...palette,
      {
        key: "words",
        type: "text",
        settings: { text: "Kiln open", textStyle: "Title", fill: "Sand", grow: "width" },
      },
    ]);
    const [words, title] = [ids.get("words"), ids.get("title")];
    // The size that a screen measured.
    yield* byHand({
      type: "update",
      id: DesignElementId.make(words),
      expectedVersion: 1,
      props: { width: 260, height: 70 },
    });
    const settings = Effect.map(ask("design_read", { id: words }), ({ data }) => data.settings);
    assert.deepInclude(yield* settings, { width: 260, height: 70 });
    yield* ask("design_update", { id: title, version: 1, settings: { fontSize: 20 } });
    const now = yield* settings;
    assert.equal(now.fontSize, 20);
    // Nobody measured it since.
    assert.notProperty(now, "width");

    yield* ask("design_delete", { id: ids.get("sand"), version: 1 });
    assert.equal((yield* settings).fill, "#fde68a");
    assert.notInclude((yield* ask("design_list", {})).data.saved ?? "", "Sand");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("says which colors and styles there are when a name is wrong", () =>
  Effect.gen(function* () {
    yield* created([...palette, { type: "color", settings: { name: "Sand", light: "#000000" } }]);
    const refused = (element: object) =>
      Effect.map(ask("design_create", { elements: [element] }), ({ isError, data }) => {
        assert.isTrue(isError);
        return data.message;
      });
    const unknown = yield* refused({ type: "ellipse", settings: { fill: "Moss" } });
    assert.match(
      unknown,
      /fill: expected a color.*or a saved one: Clay, [a-z0-9]{8}, [a-z0-9]{8}\./,
    );
    assert.include(
      yield* refused({ type: "text", settings: { text: "a", textStyle: "Moss" } }),
      "textStyle: expected one of Title.",
    );
    assert.include(
      yield* refused({ type: "text", settings: { text: "a", textStyle: "Title", fontSize: 9 } }),
      "fontSize: the text style says it",
    );
    assert.include(
      yield* refused({ type: "color", parent: "nowhere", settings: { light: "#000000" } }),
      "it has no parent",
    );
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);
