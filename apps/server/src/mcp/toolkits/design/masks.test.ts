import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { ask, inFile, layerWorld, makeWorld } from "./designTools.testkit.ts";

it.effect("a bot cuts a picture along a shape, and is told when nothing is cut", () =>
  Effect.gen(function* () {
    const { data, isError, text } = yield* ask("design_create", {
      elements: [
        { key: "cut", type: "mask", settings: { name: "Sun" } },
        {
          key: "sky",
          type: "rectangle",
          parent: "cut",
          settings: { width: 300, height: 200, fill: "#ff8800" },
        },
        {
          key: "disc",
          type: "ellipse",
          parent: "cut",
          settings: { x: 100, y: 50, width: 80, height: 80 },
        },
      ],
    });
    assert.isFalse(isError, text);
    const ids = new Map(data.created.map(({ key, id }) => [key, id]));
    assert.equal((yield* inFile(ids.get("cut")!))?.type, "mask");
    // The shape is not drawn, so having no color is no mistake.
    const cut = yield* ask("design_look", { id: ids.get("cut")! });
    assert.notInclude(cut.text, "neither fill nor stroke");
    assert.notInclude(cut.text, "nothing is cut");

    const bare = yield* ask("design_create", {
      elements: [
        { key: "bare", type: "mask" },
        { type: "text", parent: "bare", settings: { text: "Whole" } },
      ],
    });
    assert.isFalse(bare.isError, bare.text);
    const look = yield* ask("design_look", { id: bare.data.created[0]!.id });
    assert.include(look.text, "nothing is cut");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);
