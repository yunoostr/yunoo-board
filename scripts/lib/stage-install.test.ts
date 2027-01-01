import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { ChildProcess } from "effect/process";

import { installStageDependencies, withoutSigningVariables } from "./stage-install.ts";

const repositoryLockfile = `---
lockfileVersion: '9.0'
importers:
  .:
    configDependencies: {}
packages: {}
---
lockfileVersion: '9.0'
importers:
  apps/server:
    dependencies:
      native:
        specifier: ^1.0.0
        version: 1.0.0(peer@1.0.0)
  apps/web:
    dependencies:
      native:
        specifier: ^2.0.0
        version: 2.0.0
packages:
  native@1.0.0:
    resolution: {integrity: sha512-native1}
  native@2.0.0:
    resolution: {integrity: sha512-native2}
  helper@1.0.0:
    resolution: {integrity: sha512-helper1}
  helper@2.0.0:
    resolution: {integrity: sha512-helper2}
snapshots:
  native@1.0.0(peer@1.0.0):
    dependencies:
      helper: 1.0.0
  native@2.0.0:
    dependencies:
      helper: 2.0.0
  helper@1.0.0: {}
  helper@2.0.0: {}
`;

const stageLockfile = ({ native = "1.0.0", helper = "1.0.0", hash = "sha512-helper1" } = {}) => `
lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      native:
        specifier: ^1.0.0
        version: ${native}
packages:
  native@${native}:
    resolution: {integrity: sha512-native${native[0]}}
  helper@${helper}:
    resolution: {integrity: ${hash}}
snapshots:
  native@${native}:
    dependencies:
      helper: ${helper}
  helper@${helper}: {}
`;

/** Installs a stage whose package manager resolves `resolved`, and returns the commands it ran. */
const install = Effect.fn("test.install")(function* (resolved: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repoRoot = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-stage-install-" });
  const stageDir = path.join(repoRoot, "stage");
  yield* fs.makeDirectory(stageDir);
  yield* fs.writeFileString(path.join(repoRoot, "pnpm-lock.yaml"), repositoryLockfile);
  yield* fs.writeFileString(
    path.join(stageDir, "package.json"),
    `{"dependencies":{"native":"^1.0.0","helper":"1.0.0"}}`,
  );
  const commands: Array<ChildProcess.StandardCommand> = [];
  let startedFrom = "";
  const result = yield* installStageDependencies({
    repoRoot,
    stageDir,
    folders: ["apps/server"],
    label: "test",
    run: (command) =>
      Effect.gen(function* () {
        const lockfile = path.join(stageDir, "pnpm-lock.yaml");
        if (commands.push(command) > 1) return;
        startedFrom = yield* fs.readFileString(lockfile);
        yield* fs.writeFileString(lockfile, resolved);
      }),
  }).pipe(
    Effect.as(""),
    Effect.catchTags({
      StageLockfileDriftError: (error) => Effect.succeed(error.differences.join("\n")),
    }),
  );
  return { commands, drift: result, startedFrom };
});

describe("installStageDependencies", () => {
  it.effect("installs the repository's locked versions, without the signing variables", () =>
    Effect.gen(function* () {
      const { commands, drift, startedFrom } = yield* install(stageLockfile());
      assert.equal(drift, "");
      // pnpm starts from the repository's choices for this stage, and from all its packages.
      assert.include(startedFrom, "version: 1.0.0(peer@1.0.0)");
      assert.include(
        startedFrom,
        "      helper:\n        specifier: 1.0.0\n        version: 1.0.0\n",
      );
      assert.notInclude(startedFrom, "apps/web");
      assert.notInclude(startedFrom, "---");
      assert.include(startedFrom, "helper@2.0.0");
      assert.deepEqual(
        commands.map((command) => command.args.slice(-3)),
        [
          ["--lockfile-only", "--no-frozen-lockfile", "--ignore-scripts"],
          ["install", "--prod", "--frozen-lockfile"],
        ],
      );
      for (const { options } of commands) {
        assert.deepEqual(options.env, { PATH: "/bin" });
        assert.notEqual(options.extendEnv, true);
      }
    }).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, { PATH: "/bin", CSC_LINK: "cert.p12" }),
      Effect.provide(NodeServices.layer),
    ),
  );

  it.effect.each([
    ["a package the lockfile lacks", { helper: "1.0.1" }, "helper@1.0.1 is not locked"],
    ["another content hash", { hash: "sha512-other" }, "helper@1.0.0 has another content hash"],
    [
      "a version locked for another package",
      { helper: "2.0.0", hash: "sha512-helper2" },
      "native@1.0.0 > helper resolves to 2.0.0",
    ],
    [
      "a version locked for another workspace",
      { native: "2.0.0", helper: "2.0.0", hash: "sha512-helper2" },
      "native resolves to 2.0.0",
    ],
  ] as const)("refuses %s", ([, resolved, expected]) =>
    Effect.gen(function* () {
      const { commands, drift } = yield* install(stageLockfile(resolved));
      assert.include(drift, expected);
      assert.lengthOf(commands, 1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

it("removes what signs and notarizes a build from the environment", () => {
  const signing = {
    CSC_LINK: "1",
    CSC_KEY_PASSWORD: "1",
    WIN_CSC_LINK: "1",
    APPLE_API_KEY: "1",
    APPLE_API_KEY_ID: "1",
    APPLE_API_ISSUER: "1",
    AZURE_CLIENT_SECRET: "1",
    YUNOO_APPLE_TEAM_ID: "1",
    YUNOO_MACOS_PROVISIONING_PROFILE: "1",
    YUNOO_CLI_MAC_SIGN_IDENTITY: "1",
  };
  const kept = { PATH: "/bin", HOME: "/home/dev", npm_config_python: "python3" };
  assert.deepEqual(withoutSigningVariables({ ...signing, ...kept }), kept);
});
