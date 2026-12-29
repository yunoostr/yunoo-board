#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off - Hashes the patches with node:crypto.
// Prints the runtime version of the store app for a platform: the hash of everything native in this
// checkout (apps/mobile/fingerprint.config.js). A build and the updates it can run share it.
// It must come out the same on every machine, so the app config is loaded with fixed values.
// See docs/operations/03_release.md#runtime-version.
import * as NodeCrypto from "node:crypto";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command } from "effect/cli";
import { parse } from "yaml";

import { commandOutput } from "./lib/command-output.ts";
import { FingerprintSource, runtimeVersionHash } from "./lib/runtime-version-hash.ts";

export const MobilePlatform = Schema.Literals(["ios", "android"]);
export type MobilePlatform = typeof MobilePlatform.Type;

/**
 * Every variable apps/mobile/app.config.ts reads. An empty value counts as unset and still wins
 * over the root .env files.
 */
export const APP_CONFIG_ENVIRONMENT = {
  APP_VARIANT: "production",
  EAS_BUILD_PLATFORM: "",
  EAS_BUILD_PROFILE: "",
  GOOGLE_SERVICES_JSON: "",
  YUNOO_APPLE_TEAM_ID: "AAAAAAAAAA",
  YUNOO_EAS_PROJECT_ID: "00000000-0000-4000-8000-000000000000",
  YUNOO_EXPO_OWNER: "owner",
  YUNOO_IOS_PERSONAL_TEAM: "",
  YUNOO_IOS_PERSONAL_TEAM_BUNDLE_ID: "",
  YUNOO_IOS_SIGNED_BUILD: "1",
  YUNOO_MOBILE_RUNTIME_VERSION: "runtime",
  YUNOO_MOBILE_STORE_BUILD: "1",
  YUNOO_SHOWCASE_CAPTURE_BUILD: "",
} as const;

export class RuntimeVersionError extends Schema.TaggedError<RuntimeVersionError>()(
  "RuntimeVersionError",
  { message: Schema.String },
) {}

const decodeSources = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(FingerprintSource)));
const decodeWorkspace = Schema.decodeUnknownEffect(
  Schema.Struct({
    patchedDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
);

/** The hash of each pnpm patch, by the `name@version` it applies to. */
const readPatches = Effect.fn("mobileRuntimeVersion.readPatches")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspace = yield* decodeWorkspace(
    parse(yield* fs.readFileString(path.join(root, "pnpm-workspace.yaml"))),
  );
  const patches = yield* Effect.forEach(
    Object.entries(workspace.patchedDependencies ?? {}),
    ([name, file]) =>
      fs
        .readFile(path.join(root, file))
        .pipe(
          Effect.map(
            (patch) => [name, NodeCrypto.createHash("sha1").update(patch).digest("hex")] as const,
          ),
        ),
    { concurrency: 10 },
  );
  return new Map(patches);
});

export const mobileRuntimeVersion = Effect.fn("mobileRuntimeVersion")(function* (
  platform: MobilePlatform,
) {
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, "..");
  const environment = yield* HostProcess.Environment;
  const machine = Object.fromEntries(
    ["PATH", "HOME", "TMPDIR"].flatMap((name) => {
      const value = environment[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
  const output = yield* commandOutput(
    yield* HostProcess.ExecutablePath,
    [
      "--eval",
      `require("expo/fingerprint").createFingerprintAsync(process.cwd(), { platforms: [process.argv[1]], silent: true, debug: true }).then(({ sources }) => console.log("SOURCES=" + JSON.stringify(sources))).catch((error) => { console.error(error); process.exitCode = 1; });`,
      platform,
    ],
    {
      cwd: path.join(root, "apps/mobile"),
      env: { ...machine, ...APP_CONFIG_ENVIRONMENT, CI: "1", EXPO_NO_GIT_STATUS: "1" },
    },
  );
  const json = /^SOURCES=(.*)$/m.exec(output)?.[1];
  if (json === undefined) {
    return yield* new RuntimeVersionError({
      message: `Expo returned no fingerprint for ${platform}: ${output.trim()}`,
    });
  }
  const [sources, patches] = yield* Effect.all([decodeSources(json), readPatches(root)]);
  return yield* Effect.try({
    try: () => runtimeVersionHash(platform, sources, patches),
    catch: (cause) => new RuntimeVersionError({ message: String(cause) }),
  });
});

const command = Command.make(
  "mobile-runtime-version",
  { platform: Argument.Literals("platform", MobilePlatform.literals) },
  ({ platform }) => mobileRuntimeVersion(platform).pipe(Effect.flatMap(Console.log)),
).pipe(Command.withDescription("Print the runtime version of the store app for a platform."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
