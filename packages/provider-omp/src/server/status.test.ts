// @effect-diagnostics nodeBuiltinImport:off - the log is read synchronously inside `expect.poll`.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind } from "@yunoo/contracts";
import { writeFakeCli } from "@yunoo/provider-testing/fakeCli";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";

import { OmpSettings } from "../settings.ts";
import ompModelsFixture from "./fixtures/omp-models.json" with { type: "json" };
import { checkOmpProviderStatus } from "./status.ts";

const settings = Schema.decodeSync(OmpSettings);
/** Stands for yunoo's home, where the driver runs omp: no project folder. */
const neutralCwd = NodeOS.tmpdir();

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

const model = (provider: string, id: string, name: string) => ({
  provider,
  id,
  name,
  kind: "chat",
});
const TWO_PROVIDERS = JSON.stringify({
  models: [
    model("anthropic", "claude-sonnet-4-5", "Claude Sonnet 4.5"),
    model("anthropic", "claude-opus-4-5", "Claude Opus 4.5"),
    model("openai-codex", "gpt-5.2-codex", "GPT-5.2 Codex"),
    // Listed twice, as a catalog refresh can: the picker offers one.
    model("anthropic", "claude-sonnet-4-5", "Claude Sonnet 4.5"),
  ],
});

const CallLine = Schema.fromJsonString(Schema.Struct({ args: Schema.String, cwd: Schema.String }));

const decodeCallLine = Schema.decodeSync(CallLine);

// Answers `--version` and `models --json --no-extensions`, and nothing else: a probe that started a session
// (`acp`) or refreshed the catalog (`models refresh`) would get exit code 3. Every call lands in
// a log, so tests can assert which commands ran.
const fakeOmp = (
  version: string,
  options: { readonly extra?: string; readonly modelsSource?: string } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-status-test-" });
    const logPath = `${directory}/calls.log`;
    const binaryPath = writeFakeCli({
      directory,
      name: "omp",
      source: `import { appendFileSync } from "node:fs";
${options.extra ?? ""}
const args = process.argv.slice(2).join(" ");
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ args, cwd: process.cwd() }) + "\\n");
if (args === "--version") process.stdout.write(${JSON.stringify(version)});
else if (args === "models --json --no-extensions") {
  ${options.modelsSource ?? `process.stdout.write(${JSON.stringify(TWO_PROVIDERS)});`}
} else process.exit(3);`,
    });
    // The log doesn't exist before omp's first call.
    const runs = () =>
      fs.readFileString(logPath).pipe(
        Effect.map((log) =>
          log
            .split("\n")
            .filter((line) => line !== "")
            .map((line) => decodeCallLine(line)),
        ),
        Effect.orElseSucceed((): ReadonlyArray<typeof CallLine.Type> => []),
      );
    const calls = () => runs().pipe(Effect.map((all) => all.map((run) => run.args)));
    return { binaryPath, calls, runs, logPath };
  });

describe("checkOmpProviderStatus", () => {
  it.layer(NodeServices.layer)("with omp", (it) => {
    it.effect("is ready on a supported version", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.7.0\n");
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "ready");
        assert.equal(snapshot.installed, true);
        assert.equal(snapshot.version, "19.7.0");
        assert.isUndefined(snapshot.message);
        assert.equal(snapshot.displayName, "OhMyPi");
        assert.deepEqual(snapshot.supportedRuntimeModes, ["approval-required", "full-access"]);
        // "List sessions" and import work on an omp that runs, connected to a provider or not.
        assert.deepEqual(snapshot.nativeSessions, {
          canList: true,
          canLoad: true,
          canResume: true,
        });
      }),
    );

    it.effect("runs omp with the instance environment", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.7.0\n", {
          extra: 'if (process.env.OPENAI_API_KEY !== "sk-test") process.exit(4);',
        });
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          { OPENAI_API_KEY: "sk-test" },
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "ready");
      }),
    );

    it.effect("reports a version below the policy minimum as too old", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.6.2\n");
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "error");
        assert.equal(snapshot.installed, true);
        assert.equal(snapshot.version, "19.6.2");
        assert.equal(snapshot.message, "OhMyPi 19.6.2 is too old. Update it with `omp update`.");
        assert.isUndefined(snapshot.nativeSessions);
      }),
    );

    it.effect("reports unreadable output with the output cut short", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp(`no version here ${"x".repeat(500)}\n`);
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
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
        const { binaryPath } = yield* fakeOmp("", {
          extra: 'process.stderr.write("bun: segfault\\n");process.exit(2);',
        });
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "error");
        assert.equal(snapshot.installed, true);
        assert.equal(snapshot.message, "`omp --version` failed with exit code 2: bun: segfault");
      }),
    );

    it.effect("lists omp's models by provider after OhMyPi default", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.7.0\n");
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "ready");
        assert.deepEqual(snapshot.auth, { status: "authenticated", type: "omp" });
        assert.isUndefined(snapshot.message);
        assert.deepEqual(
          snapshot.models.map((entry) => [entry.slug, entry.name, entry.subProvider]),
          [
            ["default", "OhMyPi default", undefined],
            ["anthropic/claude-sonnet-4-5", "Claude Sonnet 4.5", "anthropic"],
            ["anthropic/claude-opus-4-5", "Claude Opus 4.5", "anthropic"],
            ["openai-codex/gpt-5.2-codex", "GPT-5.2 Codex", "openai-codex"],
          ],
        );
        assert.deepEqual(snapshot.subProviders, [{ name: "anthropic" }, { name: "openai-codex" }]);
      }),
    );

    it.effect("reads the model list a real omp 19.7.0 prints", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.7.0\n", {
          modelsSource: `process.stdout.write(${JSON.stringify(JSON.stringify(ompModelsFixture))});`,
        });
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
          policy,
        );
        assert.deepEqual(
          snapshot.models.map((entry) => entry.slug),
          [
            "default",
            "openrouter/~anthropic/claude-fable-latest",
            "openrouter/~anthropic/claude-haiku-latest",
            "openrouter/~deepseek/deepseek-flash-latest:tee",
            "openrouter/amazon/nova-lite-v1",
          ],
        );
        assert.deepEqual(snapshot.subProviders, [{ name: "openrouter" }]);
        // The model's `thinking` levels become its effort picker, after omp's Off and Auto.
        assert.deepEqual(snapshot.models[1]?.capabilities?.optionDescriptors, [
          {
            id: "thinking",
            label: "Thinking",
            type: "select",
            role: "reasoning",
            options: ["Off", "Auto", "Low", "Medium", "High", "Xhigh", "Max"].map((label) => ({
              id: label.toLowerCase(),
              label,
            })),
          },
        ]);
        // "OhMyPi default" and a model omp lists with `"thinking": null` offer no effort.
        assert.deepEqual(snapshot.models[0]?.capabilities?.optionDescriptors, []);
        assert.deepEqual(snapshot.models[4]?.capabilities?.optionDescriptors, []);
      }),
    );

    it.effect("only runs --version and models --json --no-extensions, outside any project", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "omp-home-test-" });
        const { binaryPath, runs } = yield* fakeOmp("omp/19.7.0\n");
        yield* checkOmpProviderStatus(settings({ enabled: true, binaryPath }), {}, home, policy);
        const realHome = yield* fs.realPath(home);
        assert.deepEqual(yield* runs(), [
          { args: "--version", cwd: realHome },
          { args: "models --json --no-extensions", cwd: realHome },
        ]);
      }),
    );

    it.effect("warns that no model is ready when omp lists none", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.7.0\n", {
          modelsSource: "process.stdout.write('{\"models\":[]}');",
        });
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "warning");
        assert.equal(snapshot.auth.status, "unauthenticated");
        assert.equal(
          snapshot.message,
          "No OhMyPi model is ready. Run `omp login` on the server, or add a provider API key in this instance's environment.",
        );
        assert.deepEqual(
          snapshot.models.map((entry) => entry.slug),
          ["default"],
        );
        assert.isUndefined(snapshot.subProviders);
      }),
    );

    it.effect("keeps OhMyPi default and says why when models --json fails", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.7.0\n", {
          modelsSource: 'process.stderr.write("catalog is locked\\n");process.exit(1);',
        });
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath, customModels: ["openai/gpt-5"] }),
          {},
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "ready");
        assert.equal(
          snapshot.message,
          "Couldn't list OhMyPi models: `omp models --json` failed with exit code 1: catalog is locked",
        );
        assert.deepEqual(
          snapshot.models.map((entry) => entry.slug),
          ["default", "openai/gpt-5"],
        );
      }),
    );

    it.effect("keeps OhMyPi default when models --json prints something else", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.7.0\n", {
          modelsSource: 'process.stdout.write("Models:\\n  anthropic");',
        });
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "ready");
        assert.equal(
          snapshot.message,
          "Couldn't list OhMyPi models: `omp models --json` printed output yunoo can't read",
        );
        assert.deepEqual(
          snapshot.models.map((entry) => entry.slug),
          ["default"],
        );
      }),
    );

    it.effect("keeps OhMyPi default when models --json outlasts its deadline", () =>
      Effect.gen(function* () {
        const { binaryPath, logPath } = yield* fakeOmp("omp/19.7.0\n", {
          modelsSource: "await new Promise((resolve) => setTimeout(resolve, 60_000));",
        });
        const fiber = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath }),
          {},
          neutralCwd,
          policy,
        ).pipe(Effect.forkChild);
        // The clock is the test's: wait in real time until omp has started its listing.
        yield* Effect.promise(() =>
          expect
            .poll(() => NodeFS.readFileSync(logPath, "utf8"))
            .toContain("models --json --no-extensions"),
        );
        yield* TestClock.adjust("10 seconds");
        const snapshot = yield* Fiber.join(fiber);
        assert.equal(snapshot.status, "ready");
        assert.equal(
          snapshot.message,
          "Couldn't list OhMyPi models: `omp models --json` timed out",
        );
      }),
    );

    it.effect("adds custom models after the listed ones", () =>
      Effect.gen(function* () {
        const { binaryPath } = yield* fakeOmp("omp/19.7.0\n");
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath, customModels: ["openai/gpt-5"] }),
          {},
          neutralCwd,
          policy,
        );
        assert.deepEqual(
          snapshot.models.map((entry) => entry.slug),
          [
            "default",
            "anthropic/claude-sonnet-4-5",
            "anthropic/claude-opus-4-5",
            "openai-codex/gpt-5.2-codex",
            "openai/gpt-5",
          ],
        );
        assert.equal(snapshot.models.at(-1)?.isCustom, true);
      }),
    );
  });

  it.layer(NodeServices.layer)("without omp", (it) => {
    it.effect("says omp isn't installed, with both install commands", () =>
      Effect.gen(function* () {
        const snapshot = yield* checkOmpProviderStatus(
          settings({ enabled: true, binaryPath: "/nonexistent/omp-yb247" }),
          {},
          neutralCwd,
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
          neutralCwd,
          policy,
        );
        assert.equal(snapshot.status, "disabled");
        assert.equal(snapshot.message, "OhMyPi is disabled in yunoo settings.");
      }),
    );
  });
});
