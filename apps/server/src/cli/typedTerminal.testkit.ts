// @effect-diagnostics nodeBuiltinImport:off - the terminal is Node's own stream.
import * as NodeStream from "node:stream";

import * as Effect from "effect/Effect";

/**
 * Stands in for the terminal until the scope ends, where `keys` are typed, one for each question.
 * Gives the raw modes it was set to: the last one is false once it is given back.
 */
export const typeInTerminal = Effect.fn("typeInTerminal")(function* (keys: ReadonlyArray<string>) {
  const modes: Array<boolean> = [];
  const left = [...keys];
  const input = Object.assign(new NodeStream.PassThrough(), {
    isTTY: true,
    setRawMode: (raw: boolean) => modes.push(raw),
  });
  // Typed once a question listens for keys.
  input.on("newListener", (event) => {
    if (event !== "keypress") return;
    const key = left.shift();
    if (key !== undefined) queueMicrotask(() => input.write(key));
  });
  const stdin = Object.getOwnPropertyDescriptor(process, "stdin")!;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      Object.defineProperty(process, "stdin", { value: input, configurable: true }),
    ),
    () => Effect.sync(() => Object.defineProperty(process, "stdin", stdin)),
  );
  return modes;
});
