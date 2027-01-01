import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { ask, inFile, layerWorld, makeWorld } from "./designTools.testkit.ts";

const card = [
  {
    key: "card",
    type: "frame",
    settings: { name: "Card", role: "component", width: 200, height: 80, fill: "#ffffff" },
  },
  {
    key: "title",
    type: "text",
    parent: "card",
    settings: { name: "Title", text: "Bowl", fontSize: 20, x: 10, y: 10 },
  },
  {
    key: "dot",
    type: "ellipse",
    parent: "card",
    settings: { name: "Dot", width: 10, height: 10, fill: "#c2410c" },
  },
];
const created = (elements: ReadonlyArray<object>) =>
  Effect.map(ask("design_create", { elements }), (answer) => {
    assert.isFalse(answer.isError, answer.text);
    const ids = new Map(answer.data.created.map(({ key, id }) => [key, id]));
    return { get: (key: string) => ids.get(key)! };
  });
const read = (id: string) => Effect.map(ask("design_read", { id }), ({ data }) => data);

it.effect("a bot links screens of one call, and is told of a link that opens nothing", () =>
  Effect.gen(function* () {
    const screen = (key: string) => ({
      key,
      type: "frame",
      settings: { name: key, width: 100, height: 100, fill: "#ffffff" },
    });
    const ids = yield* created([
      screen("today"),
      {
        key: "see",
        type: "rectangle",
        parent: "today",
        settings: {
          width: 50,
          height: 20,
          fill: "#c2410c",
          link: { to: "bowl", transition: "fade" },
        },
      },
      screen("bowl"),
    ]);
    const see = ids.get("see");
    const link = { to: ids.get("bowl"), transition: "fade" };
    assert.deepEqual((yield* inFile(see))?.props.link, link);
    assert.notInclude((yield* ask("design_look", { id: see })).text, "opens nothing");
    yield* ask("design_update", { id: see, version: 1, settings: { link: { to: see } } });
    assert.include((yield* ask("design_look", { id: see })).text, "a tap opens nothing");

    const wrong = yield* ask("design_create", {
      elements: [{ type: "ellipse", settings: { link: { to: "cellar" } } }],
    });
    assert.include(wrong.text, "neither an element of this file nor a key of this call");

    // A page names its first screen before that one is drawn.
    const more = yield* created([
      { key: "shop", type: "page", settings: { name: "Shop", start: "door" } },
      { ...screen("window"), parent: "shop" },
      { ...screen("door"), parent: "shop" },
    ]);
    assert.equal((yield* inFile(more.get("shop")))?.props.start, more.get("door"));
    const lost = yield* ask("design_create", {
      elements: [{ type: "page", settings: { start: "cellar" } }],
    });
    assert.match(lost.text, /start \\?"cellar\\?" is neither an element of this file/);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a bot makes a component, shows it again by its name, and changes one copy", () =>
  Effect.gen(function* () {
    const ids = yield* created([
      ...card,
      {
        key: "mug",
        type: "instance",
        settings: { component: "Card", x: 300, y: 40, parts: { Title: { text: "Mug" } } },
      },
    ]);
    const mug = ids.get("mug");
    assert.deepEqual((yield* inFile(mug))?.type, "instance");
    const settings = (yield* read(mug)).settings;
    assert.deepInclude(settings, {
      component: "Card",
      x: 300,
      y: 40,
      width: 200,
      parts: { Title: { text: "Mug" } },
    });
    const { data: list } = yield* ask("design_list", {});
    assert.match(list.elements, /component frame "Card"/);
    assert.match(list.elements, /instance "Card"/);
    const { description } = (yield* ask("design_look", { id: mug })).data;
    assert.match(description, /"Card" .*instance, 200×80, .*holds 2/);

    // The component changes: the copy follows, and keeps its text.
    yield* ask("design_update", { id: ids.get("card"), version: 1, settings: { fill: "#000000" } });
    yield* ask("design_update", { id: ids.get("title"), version: 1, settings: { text: "Vase" } });
    const after = yield* read(mug);
    assert.deepInclude(after.settings, { fill: "#000000", parts: { Title: { text: "Mug" } } });

    const changed = yield* ask("design_update", {
      id: mug,
      version: after.version,
      settings: { parts: { Dot: { fill: "#00ff00" }, Title: null } },
    });
    assert.isFalse(changed.isError, changed.text);
    assert.deepEqual((yield* read(mug)).settings.parts, {
      Title: { text: "Vase" },
      Dot: { fill: "#00ff00" },
    });
    const moved = yield* ask("design_move", { id: mug, version: changed.data.version, x: 500 });
    assert.isFalse(moved.isError, moved.text);
    assert.equal((yield* inFile(mug))?.props.x, 500);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a look takes a copy for the frame that it shows", () =>
  Effect.gen(function* () {
    const ids = yield* created([
      {
        key: "button",
        type: "frame",
        settings: {
          name: "Button",
          role: "component",
          width: 120,
          height: 40,
          fill: "#ffffff",
          layout: { mode: "row", padding: { left: 20, top: 10 } },
        },
      },
      {
        key: "label",
        type: "text",
        parent: "button",
        settings: { name: "Label", text: "Go", fontSize: 16, fill: "#111111", grow: "width" },
      },
      { key: "icon", type: "rectangle", parent: "button", settings: { width: 130, height: 10 } },
      {
        key: "night",
        type: "frame",
        settings: { x: 300, y: 0, width: 400, height: 200, fill: "#111111" },
      },
      { key: "copy", type: "instance", parent: "night", settings: { component: "Button" } },
    ]);
    const { description } = (yield* ask("design_look", { id: ids.get("night") })).data;
    assert.notInclude(description, "hard to read");
    assert.match(description, /rectangle \S+ goes about \d+ past the right edge of "Button"/);
    const copy = (yield* ask("design_look", { id: ids.get("copy") })).data.description;
    assert.match(copy, /"Button" .*: instance, 120×40/);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("tells a bot what a copy cannot do", () =>
  Effect.gen(function* () {
    const refused = (name: string, args: Record<string, unknown>) =>
      Effect.map(ask(name, args), ({ isError, data, text }) => {
        assert.isTrue(isError, text);
        return data.message;
      });
    const alone = { elements: [{ type: "instance", settings: { component: "Card" } }] };
    assert.include(yield* refused("design_create", alone), "this file has none");
    const ids = yield* created([
      ...card,
      { key: "mug", type: "instance", settings: { component: "Card" } },
    ]);
    assert.include(
      yield* refused("design_create", {
        elements: [{ type: "instance", settings: { component: "Moss" } }],
      }),
      "component: expected one of Card.",
    );
    const update = (parts: object) =>
      refused("design_update", { id: ids.get("mug"), version: 1, settings: { parts } });
    assert.include(yield* update({ Handle: { text: "a" } }), "this copy has ");
    assert.include(yield* update({ Title: { fontSize: 9 } }), "Change the component for the rest");
    // It would show itself without end.
    yield* refused("design_create", {
      elements: [{ type: "instance", parent: ids.get("card"), settings: { component: "Card" } }],
    });
    assert.equal((yield* inFile(ids.get("mug")))?.version, 1);
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a bot gives a combination in a copy a color of its own, and combines no component", () =>
  Effect.gen(function* () {
    const ids = yield* created([
      ...card,
      {
        key: "moon",
        type: "combination",
        parent: "card",
        settings: { name: "Moon", operation: "subtract", fill: "#ffcc00" },
      },
      { key: "disc", type: "ellipse", parent: "moon", settings: { width: 40, height: 40 } },
      { key: "bite", type: "ellipse", parent: "moon", settings: { x: 9, width: 40, height: 40 } },
      {
        key: "mug",
        type: "instance",
        settings: { component: "Card", parts: { Moon: { fill: "#0000ff" } } },
      },
    ]);
    assert.deepInclude((yield* read(ids.get("mug"))).settings.parts, {
      Moon: { fill: "#0000ff" },
    });
    const refused = yield* ask("design_create", {
      elements: [{ type: "instance", parent: ids.get("moon"), settings: { component: "Card" } }],
    });
    assert.isTrue(refused.isError);
    assert.include(refused.data.message, "a combination only holds shapes");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);

it.effect("a bot draws the states of a component, and gives a copy another one", () =>
  Effect.gen(function* () {
    const state = (key: string, name: string, text: string) => [
      { key, type: "frame", parent: "set", settings: { name, role: "component", width: 80 } },
      { type: "text", parent: key, settings: { name: "Label", text } },
    ];
    const ids = yield* created([
      { key: "set", type: "frame", settings: { name: "Button", role: "variants" } },
      ...state("normal", "Normal", "Send"),
      ...state("off", "Off", "Sent"),
      {
        key: "buy",
        type: "instance",
        settings: { component: "Button/Normal", parts: { Label: { text: "Buy" } } },
      },
    ]);
    const buy = ids.get("buy");
    assert.match((yield* ask("design_list", {})).data.elements, /"Button" of "Button\/Normal"/);
    const answer = yield* ask("design_update", {
      id: buy,
      version: 1,
      settings: { component: "Button/Off" },
    });
    assert.isFalse(answer.isError, answer.text);
    assert.deepInclude((yield* read(buy)).settings, {
      component: "Button/Off",
      parts: { Label: { text: "Buy" } },
    });
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);
