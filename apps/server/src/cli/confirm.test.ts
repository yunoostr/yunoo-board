// @effect-diagnostics nodeBuiltinImport:off - the terminal is Node's own stream.
import * as NodeStream from "node:stream";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { confirm } from "./confirm.ts";

describe("confirm", () => {
  it.live.each([
    { name: "an answer", key: "\r", answer: true },
    { name: "Ctrl-C", key: "\u0003", answer: false },
  ])("gives the terminal back before it returns, after $name", ({ key, answer }) =>
    Effect.gen(function* () {
      const modes: Array<boolean> = [];
      const input = Object.assign(new NodeStream.PassThrough(), {
        isTTY: true,
        setRawMode: (raw: boolean) => modes.push(raw),
      });
      const stdin = Object.getOwnPropertyDescriptor(process, "stdin")!;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          Object.defineProperty(process, "stdin", { value: input, configurable: true }),
        ),
        () => Effect.sync(() => Object.defineProperty(process, "stdin", stdin)),
      );

      // Typed once the question listens for keys.
      input.on("newListener", (event) => {
        if (event === "keypress") queueMicrotask(() => input.write(key));
      });
      assert.strictEqual(yield* confirm("Go on?", true), answer);
      assert.deepStrictEqual(modes, [true, false]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
