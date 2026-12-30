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

it.effect("offers protection on Linux, and elsewhere in that system's trial only", () =>
  Effect.gen(function* () {
    const trial = { YUNOO_PROTECT_MACOS_TRIAL: "1" };
    assert.isTrue(yield* offersProtection.pipe(on("linux")));
    assert.isFalse(yield* offersProtection.pipe(on("darwin")));
    assert.isFalse(yield* offersProtection.pipe(on("darwin", { YUNOO_PROTECT_MACOS_TRIAL: "" })));
    assert.isTrue(yield* offersProtection.pipe(on("darwin", trial)));
    assert.isFalse(yield* offersProtection.pipe(on("win32", trial)));
    const windowsTrial = { YUNOO_PROTECT_WINDOWS_TRIAL: "1" };
    assert.isTrue(yield* offersProtection.pipe(on("win32", windowsTrial)));
    assert.isFalse(yield* offersProtection.pipe(on("darwin", windowsTrial)));
  }),
);

it.layer(NodeServices.layer)("releaseTargets", (it) => {
  it.effect("names a Mac and a Windows computer as each agent's publisher does", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* releaseTargets.pipe(on("darwin")), {
        claude: "darwin-arm64",
        codex: "aarch64-apple-darwin",
      });
      assert.deepStrictEqual(yield* releaseTargets.pipe(on("win32")), {
        claude: "win32-arm64",
        codex: "aarch64-pc-windows-msvc",
      });
    }),
  );
});
