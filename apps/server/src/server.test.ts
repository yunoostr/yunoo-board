import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NetService from "@yunoo/shared/Net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ServerConfig from "./config.ts";
import { runServer } from "./server.ts";
import { ServerStop } from "./serverStop.ts";

it.effect("each server has a stop of its own, and not the one there is without a server", () =>
  Effect.gen(function* () {
    const seen: Array<typeof ServerStop.Service> = [];
    // The first thing a server does is to draw its id: it sees what the server is given, and
    // goes no further.
    const random = Layer.mock(SecureRandom.SecureRandom)({
      uuidV4: () =>
        Effect.flatMap(ServerStop, (stop) => {
          seen.push(stop);
          return Effect.die(new Error("Seen enough."));
        }),
    });
    yield* Effect.exit(runServer).pipe(Effect.provide(random));
    yield* Effect.exit(runServer).pipe(Effect.provide(random));
    assert.lengthOf(seen, 2);
    assert.lengthOf(new Set([...seen, yield* ServerStop]), 3);
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-server-test-" }).pipe(
        Layer.provideMerge(Layer.merge(NodeServices.layer, NetService.layer)),
      ),
    ),
  ),
);
