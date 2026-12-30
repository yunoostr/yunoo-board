import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";

import { offersProtection, releaseTargets } from "./system.ts";

const on =
  (platform: NodeJS.Platform, env: NodeJS.ProcessEnv = {}) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(HostProcess.Architecture, "arm64"),
      Effect.provideService(HostProcess.Environment, env),
    );

it.effect("offers protection on Linux, and on macOS in its trial only", () =>
  Effect.gen(function* () {
    const trial = { YUNOO_PROTECT_MACOS_TRIAL: "1" };
    assert.isTrue(yield* offersProtection.pipe(on("linux")));
    assert.isFalse(yield* offersProtection.pipe(on("darwin")));
    assert.isFalse(yield* offersProtection.pipe(on("darwin", { YUNOO_PROTECT_MACOS_TRIAL: "" })));
    assert.isTrue(yield* offersProtection.pipe(on("darwin", trial)));
    assert.isFalse(yield* offersProtection.pipe(on("win32", trial)));
  }),
);

it.layer(NodeServices.layer)("releaseTargets", (it) => {
  it.effect("names a Mac as each agent's publisher does", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* releaseTargets.pipe(on("darwin")), {
        claude: "darwin-arm64",
        codex: "aarch64-apple-darwin",
      });
      assert.isUndefined(yield* releaseTargets.pipe(on("win32")));
    }),
  );
});
