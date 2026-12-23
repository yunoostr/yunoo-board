// @effect-diagnostics processEnvInEffect:off -- the test sets the live environment a server starts with.
import { it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A child process shows what agents inherit.
import * as NodeChildProcess from "node:child_process";
import { assert } from "vite-plus/test";

import { withholdServerSecrets } from "./server.ts";

it.effect("keeps Yunoo's secrets from the processes the server starts", () =>
  Effect.gen(function* () {
    process.env.YUNOO_EXPO_ACCESS_TOKEN = "fake-expo-token";
    yield* Effect.addFinalizer(() => Effect.sync(() => delete process.env.YUNOO_EXPO_ACCESS_TOKEN));
    const provider = yield* withholdServerSecrets;

    const read = yield* Config.Redacted("YUNOO_EXPO_ACCESS_TOKEN").pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, provider),
    );
    assert.strictEqual(Redacted.value(read), "fake-expo-token");
    const child = NodeChildProcess.execFileSync(process.execPath, [
      "-e",
      "process.stdout.write(String(process.env.YUNOO_EXPO_ACCESS_TOKEN))",
    ]);
    assert.strictEqual(child.toString(), "undefined");
  }).pipe(Effect.scoped),
);
