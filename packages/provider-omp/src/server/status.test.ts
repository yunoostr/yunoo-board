import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind } from "@yunoo/contracts";
import { writeFakeCli } from "@yunoo/provider-testing/fakeCli";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { OmpSettings } from "../settings.ts";
import { checkOmpProviderStatus } from "./status.ts";

const settings = Schema.decodeSync(OmpSettings);

/** The policy in model-manifest.json: nothing older than 19.7.0, which the fixtures run on. */
const policy = (_driver: ProviderDriverKind, version: string) => {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return Effect.succeed({
    status: major < 19 || (major === 19 && minor < 7) ? "broken" : "supported",
    message: null,
    recommendedVersion: null,
    recommendedRange: ">=19.7.0",
  } as const);
};

// Answers `--version` and nothing else, so a probe that started a session or listed models
// would get exit code 3.
const fakeOmp = (version: string, extra = "") =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-status-test-" });
    return writeFakeCli({
      directory,
      name: "omp",
      source: `${extra}
if (process.argv.slice(2).join(" ") !== "--version") process.exit(3);
process.stdout.write(${JSON.stringify(version)});`,
    });
  });

describe("checkOmpProviderStatus", () => {
  it.layer(NodeServices.layer)("with omp", (it) => {
    it.effect("is ready on a supported version", () =>
      Effect.gen(function* () {
        const binaryPath = yield* fakeOmp("omp/19.7.0\n");
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          policy,
        );
        assert.equal(snapshot.status, "ready");
        assert.equal(snapshot.installed, true);
        assert.equal(snapshot.version, "19.7.0");
        assert.isUndefined(snapshot.message);
        assert.deepEqual(
          snapshot.models.map((model) => model.slug),
          ["default"],
        );
        assert.equal(snapshot.displayName, "OhMyPi");
        assert.deepEqual(snapshot.supportedRuntimeModes, ["approval-required", "full-access"]);
      }),
    );

    it.effect("runs omp with the instance environment", () =>
      Effect.gen(function* () {
        const binaryPath = yield* fakeOmp(
          "omp/19.7.0\n",
          'if (process.env.OPENAI_API_KEY !== "sk-test") process.exit(4);',
        );
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          { OPENAI_API_KEY: "sk-test" },
          policy,
        );
        assert.equal(snapshot.status, "ready");
      }),
    );

    it.effect("reports a version below the policy minimum as too old", () =>
      Effect.gen(function* () {
        const binaryPath = yield* fakeOmp("omp/19.6.2\n");
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          policy,
        );
        assert.equal(snapshot.status, "error");
        assert.equal(snapshot.installed, true);
        assert.equal(snapshot.version, "19.6.2");
        assert.equal(snapshot.message, "OhMyPi 19.6.2 is too old. Update it with `omp update`.");
      }),
    );

    it.effect("reports unreadable output with the output cut short", () =>
      Effect.gen(function* () {
        const binaryPath = yield* fakeOmp(`no version here ${"x".repeat(500)}\n`);
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          policy,
        );
        assert.equal(snapshot.status, "error");
        assert.equal(snapshot.version, null);
        assert.match(
          snapshot.message ?? "",
          /^Couldn't read the OhMyPi version from `omp --version`: no version here x+…$/,
        );
        assert.isBelow(snapshot.message?.length ?? 0, 300);
      }),
    );

    it.effect("reports a failing omp with its output", () =>
      Effect.gen(function* () {
        const binaryPath = yield* fakeOmp(
          "",
          'process.stderr.write("bun: segfault\\n");process.exit(2);',
        );
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          policy,
        );
        assert.equal(snapshot.status, "error");
        assert.equal(snapshot.installed, true);
        assert.equal(snapshot.message, "`omp --version` failed with exit code 2: bun: segfault");
      }),
    );

    it.effect("adds custom models after OhMyPi default", () =>
      Effect.gen(function* () {
        const binaryPath = yield* fakeOmp("omp/19.7.0\n");
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath, customModels: ["openai/gpt-5"] }),
          {},
          policy,
        );
        assert.deepEqual(
          snapshot.models.map((model) => model.slug),
          ["default", "openai/gpt-5"],
        );
      }),
    );
  });

  it.layer(NodeServices.layer)("without omp", (it) => {
    it.effect("says omp isn't installed, with both install commands", () =>
      Effect.gen(function* () {
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath: "/nonexistent/omp-yb247" }),
          {},
          policy,
        );
        assert.equal(snapshot.status, "error");
        assert.equal(snapshot.installed, false);
        assert.equal(
          snapshot.message,
          "OhMyPi isn't installed. Install it with `curl -fsSL https://omp.sh/install | sh` or `brew install can1357/tap/omp`.",
        );
      }),
    );

    it.effect("starts nothing while disabled", () =>
      Effect.gen(function* () {
        const snapshot = yield* checkOmpProviderStatus(
          settings({ binaryPath: "/nonexistent/omp-yb247" }),
          {},
          policy,
        );
        assert.equal(snapshot.status, "disabled");
        assert.equal(snapshot.message, "OhMyPi is disabled in yunoo settings.");
      }),
    );
  });
});
