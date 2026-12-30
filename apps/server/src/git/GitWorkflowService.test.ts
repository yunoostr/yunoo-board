// @effect-diagnostics nodeBuiltinImport:off -- an entry's owner and mode, as the server reads them.
import * as NodeFSP from "node:fs/promises";

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";

import * as ServerConfig from "../config.ts";
import { LookAt } from "../protect/botsCommand.ts";
import { BOTS_HOME } from "../protect/scripts.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as GitManager from "./GitManager.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";

/** A machine with the bots' home; everyone may enter the folders above a test's own. */
const lookAtWithBots: (typeof LookAt)["Service"] = async (file) => {
  if (file === BOTS_HOME) return { uid: 4242, gid: 4242, mode: 0o40711, kind: "folder" };
  const info = await NodeFSP.lstat(file).catch(() => undefined);
  return (
    info && {
      uid: info.uid,
      gid: info.gid,
      mode: file.includes("yunoo-refused-") ? info.mode : 0o40755,
      kind: info.isSymbolicLink() ? "link" : info.isDirectory() ? "folder" : "other",
    }
  );
};

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("GitWorkflowService", (it) => {
  it.effect("finds a name among the refs of every namespace", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-ref-named-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
        ["update-ref", "refs/remotes/upstream/feature/topic", "HEAD"],
        ["symbolic-ref", "refs/remotes/origin/alias", "refs/heads/main"],
        ["update-ref", "refs/mirror/origin/mirrored", "HEAD"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      const found = yield* Effect.forEach(
        ["main", "feature/topic", "alias", "mirrored", "yunoo/renamed", "feature/*"],
        (refName) => workflow.hasRefNamed({ cwd, refName }),
      );
      assert.deepEqual(found, [true, true, true, true, false, false]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        GitWorkflowService.layer.pipe(
          Layer.provide(
            Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
              resolve: () => Effect.succeed({ kind: "git" } as VcsDriverRegistry.VcsDriverHandle),
            }),
          ),
          Layer.provide(Layer.mock(GitManager.GitManager)({})),
          Layer.provideMerge(GitVcsDriver.layer),
          Layer.provideMerge(VcsProcess.layer),
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-ref-named-" }).pipe(
              Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
            ),
          ),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );

  it.effect("says why git may not run in a repository, never that there is none", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const root = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-refused-" }),
      );
      yield* fileSystem.chmod(root, 0o755);
      const own = `${root}/own`;
      const open = `${root}/open`;
      const config = `${open}/.git/config`;
      const registry = yield* VcsDriverRegistry.VcsDriverRegistry;
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      for (const cwd of [own, open]) {
        yield* fileSystem.makeDirectory(cwd);
        yield* driver.execute({ operation: "test.setupRepo", cwd, args: ["init", "-b", "main"] });
        // Whatever the machine's umask: the owner's alone to write.
        for (const name of ["", "/.git", "/.git/hooks", "/.git/config"]) {
          if (yield* fileSystem.exists(`${cwd}${name}`)) {
            yield* fileSystem.chmod(`${cwd}${name}`, 0o755);
          }
        }
      }
      // The bots, who can enter these folders, may write this one's settings.
      yield* fileSystem.chmod(config, 0o666);

      const refused = yield* Effect.flip(registry.detect({ cwd: open }));
      assert.equal(refused._tag, "VcsGitRefusedError");
      const answers = yield* Effect.all([
        Effect.flip(workflow.localStatus({ cwd: open })),
        Effect.flip(workflow.status({ cwd: open })),
        Effect.flip(workflow.currentBranch(open)),
        Effect.flip(workflow.repositoryRoot(open)),
        Effect.flip(workflow.listRefs({ cwd: open })),
        Effect.flip(workflow.listLocalBranchNames(open)),
        Effect.flip(driver.execute({ operation: "test.status", cwd: open, args: ["status"] })),
        // A command that accepts a failing git doesn't take this for its answer.
        Effect.flip(
          driver.execute({
            operation: "test.status",
            cwd: open,
            args: ["status"],
            allowNonZeroExit: true,
          }),
        ),
      ]);
      for (const { message } of [refused, ...answers]) {
        assert.include(message, `can write ${config}`);
        assert.include(message, "chown and chmod");
      }

      // Another repository, and a folder without one, stay as they were.
      assert.equal(yield* workflow.repositoryRoot(own), own);
      assert.equal(yield* workflow.currentBranch(own), "main");
      assert.isTrue((yield* workflow.listRefs({ cwd: own })).isRepo);
      assert.isFalse((yield* workflow.localStatus({ cwd: root })).isRepo);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        GitWorkflowService.layer.pipe(
          Layer.provideMerge(VcsDriverRegistry.layer),
          Layer.provide(Layer.mock(GitManager.GitManager)({})),
          Layer.provideMerge(GitVcsDriver.layer),
          Layer.provideMerge(VcsProcess.layer),
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-refused-config-" }),
          ),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          Layer.provideMerge(Layer.succeed(LookAt, lookAtWithBots)),
        ),
      ),
    ),
  );
});
