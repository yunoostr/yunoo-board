import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { BOTS_PUSH_REFUSED, botsCommand } from "./botsCommand.ts";

const copy = "/var/lib/yunoo-bots/work/p1-abc.git";

it.layer(NodeServices.layer)("botsCommand", (it) => {
  it.effect("runs a command as the bots in their folders, whatever protection's state", () =>
    Effect.gen(function* () {
      const inTheirs = yield* botsCommand({
        command: "git",
        args: ["status"],
        cwd: copy,
        env: { GIT_OPTIONAL_LOCKS: "0", GIT_TRACE2_EVENT: "/tmp/x", API_KEY: "kept-out" },
      });
      assert.deepStrictEqual(
        Option.map(inTheirs, ({ command, cwd, args }) => [command, cwd, ...args.slice(-4)]),
        Option.some(["sudo", "/", copy, "GIT_OPTIONAL_LOCKS=0", "git", "status"]),
      );
      // Yunoo pushes nothing from there, and says what to do instead.
      const push = yield* botsCommand({
        command: "git",
        args: ["-c", "core.hooksPath=/dev/null", "push", "origin", "main"],
        cwd: copy,
      });
      assert.deepStrictEqual(
        Option.map(push, ({ command, args }) => [command, args.at(-1)]),
        Option.some(["/bin/sh", BOTS_PUSH_REFUSED]),
      );
    }),
  );

  it.effect("decides on every folder git opens, not just where it starts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const owners = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-command-" });
      const theirs = (args: ReadonlyArray<string>, env?: Record<string, string>) =>
        botsCommand({ command: "git", args, cwd: owners, ...(env ? { env } : {}) }).pipe(
          Effect.map(Option.isSome),
        );
      assert.isFalse(yield* theirs(["status"]));
      assert.isTrue(yield* theirs(["-C", copy, "status"]));
      assert.isTrue(yield* theirs([`--git-dir=${copy}`, "log"]));
      assert.isTrue(yield* theirs(["--work-tree", `${copy}-tasks/t1`, "status"]));
      assert.isTrue(yield* theirs(["status"], { GIT_DIR: copy }));
      assert.isTrue(yield* theirs(["status"], { GIT_WORK_TREE: `${copy}-tasks/t1` }));
      // Git by its file's name, wherever it is installed.
      for (const command of ["/usr/bin/git", "C:\\Program Files\\Git\\cmd\\git.exe"]) {
        assert.isTrue(
          yield* botsCommand({ command, args: ["-C", copy, "status"], cwd: owners }).pipe(
            Effect.map(Option.isSome),
          ),
        );
      }
      // A checkout whose `.git` file names a folder of theirs, found from a folder below it.
      yield* fs.makeDirectory(path.join(owners, "src"));
      yield* fs.writeFileString(path.join(owners, ".git"), `gitdir: ${copy}/worktrees/t1\n`);
      assert.isTrue(
        yield* botsCommand({ command: "git", args: ["diff"], cwd: path.join(owners, "src") }).pipe(
          Effect.map(Option.isSome),
        ),
      );
    }).pipe(Effect.scoped),
  );
});
