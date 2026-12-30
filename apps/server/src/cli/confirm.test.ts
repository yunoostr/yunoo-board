import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { confirm } from "./confirm.ts";
import { typeInTerminal } from "./typedTerminal.testkit.ts";

describe("confirm", () => {
  it.live.each([
    { name: "an answer", key: "\r", answer: true },
    { name: "Ctrl-C", key: "\u0003", answer: false },
  ])("gives the terminal back before it returns, after $name", ({ key, answer }) =>
    Effect.gen(function* () {
      const modes = yield* typeInTerminal([key]);
      assert.strictEqual(yield* confirm("Go on?", true), answer);
      assert.deepStrictEqual(modes, [true, false]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
