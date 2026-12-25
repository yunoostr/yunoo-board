import * as NodeUtil from "node:util";

import { assert, it } from "@effect/vitest";
import { AutomationStorageError } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import * as Schema from "effect/Schema";

import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import { RpcInstrumentation, rpcInstrumentationLayer } from "./RpcInstrumentation.ts";

const SECRET = "planted-9f27c1d4";

/** It holds itself, many times over: each object is gone through once. */
const refused = () => {
  const again: Array<Error> = [];
  const error = Object.assign(new TypeError(`Refused with ${SECRET}.`), {
    request: { url: `https://api.example.com/?key=${SECRET}` },
    again,
  });
  again.push(...Array.from({ length: 20 }, () => error));
  return error;
};

const group = RpcGroup.make(
  Rpc.make("read", { error: AutomationStorageError }),
  Rpc.make("die"),
).middleware(RpcInstrumentation);

const encodeError = Schema.encodeEffect(Schema.toCodecJson(AutomationStorageError));

it.effect("a failed call is answered with its error, and no secret of the server in it", () =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(group, { disableFatalDefects: true });

    const failed = yield* Effect.flip(client.read());
    assert.instanceOf(failed, AutomationStorageError);
    assert.strictEqual(failed.operation, "read");
    assert.instanceOf(failed.cause, TypeError);
    assert.notInclude(NodeUtil.inspect(failed, { depth: null }), SECRET);
    assert.include(failed.cause.stack ?? "", "TypeError: Refused with [withheld].");
    const sent = JSON.stringify(yield* encodeError(failed));
    assert.include(sent, "Refused with [withheld].");
    assert.notInclude(sent, SECRET);
    assert.notInclude(Cause.pretty(Cause.fail(failed)), SECRET);

    const died = Cause.pretty(yield* Effect.flip(Effect.sandbox(client.die())));
    assert.include(died, "Broke on [withheld].");
    assert.notInclude(died, SECRET);
  }).pipe(
    Effect.scoped,
    Effect.provide([
      group.toLayer({
        read: () =>
          Effect.fail(
            new AutomationStorageError({
              operation: "read",
              cause: refused(),
            }),
          ),
        die: () => Effect.die(new Error(`Broke on ${SECRET}.`)),
      }),
      rpcInstrumentationLayer.pipe(
        Layer.provide(
          Layer.succeed(KnownSecrets.KnownSecrets, {
            mask: Effect.succeed(
              KnownSecrets.maskOf({
                text: (text) => text.replaceAll(SECRET, "[withheld]"),
                cut: (_, at) => at,
              }),
            ),
          }),
        ),
      ),
    ]),
  ),
);
