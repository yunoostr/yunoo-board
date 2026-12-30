import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { ask, inFile, layerWorld, makeWorld } from "./designTools.testkit.ts";

it.effect("a bot combines shapes, and reads them back as one with what it holds", () =>
  Effect.gen(function* () {
    const { data, isError, text } = yield* ask("design_create", {
      elements: [
        { key: "moon", type: "combination", settings: { operation: "subtract", fill: "#ffcc00" } },
        { key: "disc", type: "ellipse", parent: "moon", settings: { width: 80, height: 80 } },
        {
          key: "bite",
          type: "ellipse",
          parent: "moon",
          settings: { x: 30, y: -10, width: 80, height: 80 },
        },
      ],
    });
    assert.isFalse(isError, text);
    const ids = new Map(data.created.map(({ key, id }) => [key, id]));
    assert.equal((yield* inFile(ids.get("moon")!))?.props.operation, "subtract");
    // A shape inside has no color of its own, and is not said to be invisible for it.
    assert.notInclude(text, "no fill");
    const { data: list } = yield* ask("design_list", {});
    assert.include(list.elements, `${ids.get("moon")} combination v1`);
    assert.include(list.elements, "holds 2");

    const refused = yield* ask("design_create", {
      elements: [{ type: "text", parent: ids.get("moon"), settings: { text: "No" } }],
    });
    assert.isTrue(refused.isError);
    assert.include(refused.data.message, "Its parent is a page, a frame or a group.");
    const wrong = yield* ask("design_update", {
      id: ids.get("moon"),
      version: 1,
      settings: { operation: "melt" },
    });
    assert.isTrue(wrong.isError);
    assert.include(wrong.data.message, "operation");
  }).pipe(Effect.provide(layerWorld(makeWorld()))),
);
