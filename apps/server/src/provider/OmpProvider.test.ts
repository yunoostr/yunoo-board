import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { OmpSettings } from "@yunoo/provider-omp/settings";
import { checkOmpProviderStatus } from "@yunoo/provider-omp/testing";
import { writeFakeCli } from "@yunoo/provider-testing/fakeCli";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import * as ModelManifest from "./ModelManifest.ts";

const decodeSettings = Schema.decodeSync(OmpSettings);

// The probe rates the version with the bundled policy, the one a server without network uses.
const check = (version: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-provider-test-" });
    const binaryPath = writeFakeCli({
      directory,
      name: "omp",
      source: `process.stdout.write(${JSON.stringify(`omp/${version}\n`)});`,
    });
    return yield* checkOmpProviderStatus(
      decodeSettings({ enabled: true, binaryPath }),
      {},
      directory,
      (driver, detected) =>
        Effect.succeed(
          ModelManifest.providerCompatibility(
            ModelManifest.BUNDLED_MODEL_MANIFEST,
            driver,
            detected,
          ),
        ),
    );
  });

it.layer(NodeServices.layer)("OmpProvider", (it) => {
  it.effect("is too old below the bundled minimum", () =>
    Effect.gen(function* () {
      const snapshot = yield* check("19.6.0");
      assert.equal(snapshot.status, "error");
      assert.equal(snapshot.message, "OhMyPi 19.6.0 is too old. Update it with `omp update`.");
    }),
  );

  it.effect("is ready on the minimum", () =>
    Effect.gen(function* () {
      const snapshot = yield* check("19.7.0");
      assert.equal(snapshot.status, "ready");
    }),
  );
});
