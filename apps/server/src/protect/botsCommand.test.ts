// @effect-diagnostics nodeBuiltinImport:off -- a link's own owner, which FileSystem doesn't tell.
import * as NodeFSP from "node:fs/promises";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import {
  BOTS_PUSH_REFUSED,
  isBotsFolder,
  LookAt,
  opensBotsFolder,
  ownersFolder,
  placeCommand,
  refusesGit,
} from "./botsCommand.ts";
import { BotsWrite } from "./botsWrite.ts";
import { BOTS_HOME } from "./scripts.ts";

const copy = "/var/lib/yunoo-bots/work/p1-abc.git";
const BOTS_ID = 4242;

/**
 * On Linux unless said, with a bots' account that owns `theirs`, each an entry of its own. It is known by its
 * `home` when there is one, by the machine's accounts otherwise.
 */
const withBots =
  (
    theirs: ReadonlyArray<string>,
    {
      home = false,
      platform = "linux",
    }: { readonly home?: boolean; readonly platform?: NodeJS.Platform } = {},
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return yield* effect.pipe(
        Effect.provideService(HostProcess.Platform, platform),
        Effect.provideService(LookAt, async (file) => {
          if (file === BOTS_HOME) {
            return home
              ? { uid: BOTS_ID, gid: BOTS_ID, mode: 0o40711, kind: "folder" as const }
              : undefined;
          }
          const info = await NodeFSP.lstat(file).catch(() => undefined);
          return (
            info && {
              uid: theirs.includes(file) ? BOTS_ID : info.uid,
              gid: info.gid,
              // Everyone may enter the folders above a test's own, wherever it runs.
              mode: file.includes("yunoo-bots-command-") ? info.mode : 0o40755,
              kind: info.isSymbolicLink() ? "link" : info.isDirectory() ? "folder" : "other",
            }
          );
        }),
        Effect.provideService(
          FileSystem.FileSystem,
          FileSystem.FileSystem.of({
            ...fs,
            readFileString: (file, encoding) =>
              file === "/etc/passwd"
                ? Effect.succeed(
                    `root:x:0:0::/root:/bin/sh\n${home ? "" : `yunoo-bots:x:${BOTS_ID}:${BOTS_ID}::/:/x`}`,
                  )
                : fs.readFileString(file, encoding),
          }),
        ),
      );
    });

const makeFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-command-" }));
});

it.layer(NodeServices.layer)("placeCommand", (it) => {
  it.effect("runs a command as the bots in their folders, whatever protection's state", () =>
    Effect.gen(function* () {
      const inTheirs = yield* placeCommand({
        command: "git",
        args: ["status"],
        cwd: copy,
        env: { GIT_OPTIONAL_LOCKS: "0", GIT_TRACE2_EVENT: "/tmp/x", API_KEY: "kept-out" },
      });
      assert.isTrue(inTheirs.asBots);
      assert.deepStrictEqual(
        [inTheirs.command, inTheirs.cwd, ...inTheirs.args.slice(-4)],
        ["sudo", "/", copy, "GIT_OPTIONAL_LOCKS=0", "git", "status"],
      );
      // Yunoo pushes nothing from there, and says what to do instead.
      const push = yield* placeCommand({
        command: "git",
        args: ["-c", "core.hooksPath=/dev/null", "push", "origin", "main"],
        cwd: copy,
      }).pipe(Effect.flip);
      assert.deepStrictEqual([push._tag, push.message], ["VcsGitRefusedError", BOTS_PUSH_REFUSED]);
    }),
  );

  it.effect("decides on every folder git opens, not just where it starts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const owners = yield* makeFolder;
      const theirs = (args: ReadonlyArray<string>, env?: Record<string, string>) =>
        opensBotsFolder({ command: "git", args, cwd: owners, ...(env ? { env } : {}) });
      assert.isFalse(yield* theirs(["status"]));
      assert.isTrue(yield* theirs(["-C", copy, "status"]));
      assert.isTrue(yield* theirs([`--git-dir=${copy}`, "log"]));
      assert.isTrue(yield* theirs(["--work-tree", `${copy}-tasks/t1`, "status"]));
      assert.isTrue(yield* theirs(["status"], { GIT_DIR: copy }));
      assert.isTrue(yield* theirs(["status"], { GIT_WORK_TREE: `${copy}-tasks/t1` }));
      // Relative to where `-C` leads, before or after it.
      assert.isTrue(
        yield* theirs(["--git-dir=work/p1-abc.git", "-C", "/var/lib/yunoo-bots", "log"]),
      );
      // Git by its file's name, wherever it is installed.
      for (const command of ["/usr/bin/git", "C:\\Program Files\\Git\\cmd\\git.exe"]) {
        assert.isTrue(
          yield* opensBotsFolder({ command, args: ["-C", copy, "status"], cwd: owners }),
        );
      }
      // A checkout whose `.git` file names a folder of theirs, found from a folder below it.
      yield* fs.makeDirectory(path.join(owners, "src"));
      yield* fs.writeFileString(path.join(owners, ".git"), `gitdir: ${copy}/worktrees/t1\n`);
      const src = path.join(owners, "src");
      assert.isTrue(yield* opensBotsFolder({ command: "git", args: ["diff"], cwd: src }));
      // The same through the repository a worktree of the owner's says it belongs to.
      yield* fs.makeDirectory(path.join(owners, "tree"));
      yield* fs.writeFileString(path.join(owners, ".git"), `gitdir: ${owners}/tree\n`);
      assert.isFalse(yield* opensBotsFolder({ command: "git", args: ["diff"], cwd: src }));
      yield* fs.writeFileString(path.join(owners, "tree/commondir"), `${copy}\n`);
      assert.isTrue(yield* opensBotsFolder({ command: "git", args: ["diff"], cwd: src }));
    }).pipe(Effect.scoped),
  );

  it.effect("starts in the folders it looked at, even if a link changes meanwhile", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const owners = yield* makeFolder;
      const at = (name: string) => path.join(owners, name);
      yield* fs.makeDirectory(at("project/src"), { recursive: true });
      yield* fs.symlink(at("project"), at("link"));
      yield* fs.symlink(at("project/src"), at("inside"));
      const place = (args: ReadonlyArray<string>, cwd = owners, env = {}) =>
        placeCommand({ command: "git", args, cwd, env }).pipe(withBots([]));

      const started = yield* place(["status"], at("link/src"));
      assert.deepStrictEqual(started, {
        asBots: false,
        command: "git",
        args: ["status"],
        cwd: at("project/src"),
        env: {},
      });
      const named = yield* place(["-C", at("link"), "--git-dir=../link/.git", "log"], owners, {
        GIT_WORK_TREE: at("link"),
      });
      assert.deepStrictEqual(named.args, [
        "-C",
        at("project"),
        `--git-dir=${at("project/.git")}`,
        "log",
      ]);
      assert.deepStrictEqual(named.env, { GIT_WORK_TREE: at("project") });
      // `..` from a link is the parent of where it leads, as for the system.
      const up = yield* place(["-C", "..", "status"], at("inside"));
      assert.deepStrictEqual([up.cwd, up.args[1]], [at("project/src"), ".."]);
      // Without a link, a path stays as it was written: git repeats it in its answers.
      const plain = yield* place(["-C", "project", "--git-dir=.git", "log"]);
      assert.deepStrictEqual(plain.args, ["-C", "project", "--git-dir=.git", "log"]);
    }).pipe(Effect.scoped),
  );

  it.effect("runs as the bots what is reached through a link or a folder of theirs", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* makeFolder;
      const at = (name: string) => path.join(root, name);
      yield* fs.makeDirectory(at("project"));
      yield* fs.makeDirectory(at("theirs/inner"), { recursive: true });
      yield* fs.symlink(at("project"), at("their-link"));
      yield* fs.symlink(at("project"), at("theirs/out"));
      const bots = withBots([at("their-link"), at("theirs")]);
      const asBots = (cwd: string) =>
        placeCommand({ command: "git", args: ["status"], cwd }).pipe(
          Effect.map((placed) => placed.asBots),
          bots,
        );
      assert.isFalse(yield* asBots(at("project")));
      // They choose where these lead at any time.
      assert.isTrue(yield* asBots(at("their-link")));
      assert.isTrue(yield* asBots(at("theirs/out")));
      assert.isTrue(yield* asBots(at("theirs/inner")));
      // A folder that isn't there yet belongs to the one it would be made in.
      assert.isTrue(yield* asBots(at("theirs/new")));

      // What git itself names counts for where it is, not for the way to it.
      assert.isTrue(yield* isBotsFolder(at("theirs")).pipe(bots));
      assert.isFalse(yield* isBotsFolder(at("theirs/out")).pipe(bots));
      assert.isFalse(yield* isBotsFolder(at("project")).pipe(bots));

      // An owner's program starts in the folder, whose real path git gets, or not at all.
      yield* fs.symlink(at("project"), at("link"));
      assert.deepStrictEqual(
        yield* ownersFolder(at("link")).pipe(bots),
        Option.some(at("project")),
      );
      assert.isTrue(Option.isNone(yield* ownersFolder(at("their-link")).pipe(bots)));
    }).pipe(Effect.scoped),
  );

  it.effect("knows their files by the owner of their home, once their account is gone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* makeFolder;
      yield* fs.makeDirectory(`${root}/theirs`);
      const bots = withBots([`${root}/theirs`], { home: true });
      assert.isTrue(yield* isBotsFolder(`${root}/theirs`).pipe(bots));
      assert.isFalse(yield* isBotsFolder(root).pipe(bots));
    }).pipe(Effect.scoped),
  );

  it.effect("on a Mac, runs commands as they are written until bots have a home there", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* makeFolder;
      yield* fs.makeDirectory(`${root}/project`);
      yield* fs.makeDirectory(`${root}/theirs`);
      yield* fs.symlink(`${root}/project`, `${root}/link`);
      const place = (home: boolean, folder: string) =>
        placeCommand({ command: "git", args: ["-C", folder, "status"], cwd: `${root}/link` }).pipe(
          withBots([`${root}/theirs`], { home, platform: "darwin" }),
        );
      const before = yield* place(false, `${root}/link`);
      assert.deepStrictEqual(
        [before.asBots, before.cwd, before.args],
        [false, `${root}/link`, ["-C", `${root}/link`, "status"]],
      );
      const since = yield* place(true, `${root}/link`);
      assert.deepStrictEqual(
        [since.asBots, since.cwd, since.args],
        [false, `${root}/project`, ["-C", `${root}/project`, "status"]],
      );
      assert.isTrue((yield* place(true, `${root}/theirs`)).asBots);
    }).pipe(Effect.scoped),
  );

  it.effect("on Windows, asks the bots' service what they can write of git's settings", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* makeFolder;
      const project = `${root}/project`;
      yield* fs.makeDirectory(`${project}/.git`, { recursive: true });
      yield* fs.symlink(copy, `${root}/link`);
      const asked: Array<ReadonlyArray<string>> = [];
      const on =
        (answer: string | undefined | null, { home = true, isTheirs = false } = {}) =>
        <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(
            Effect.provideService(BotsWrite, async (gitDirs) => {
              asked.push(gitDirs);
              return typeof answer === "string" ? { file: answer, isTheirs } : answer;
            }),
            withBots([], { home, platform: "win32" }),
          );
      // Until bots have a home there, commands run as they are written and nobody is asked.
      const before = yield* opensBotsFolder({ command: "git", args: ["status"], cwd: copy }).pipe(
        on(null, { home: false }),
      );
      assert.isFalse(before);
      assert.isUndefined(yield* refusesGit(project).pipe(on(null, { home: false })));
      assert.deepStrictEqual(asked, []);
      // Their home is closed to the owner: it is known by its path, once links are followed.
      for (const cwd of [copy, `${root}/link`]) {
        const placed = yield* opensBotsFolder({ command: "git", args: ["status"], cwd }).pipe(
          on(null),
        );
        assert.isTrue(placed);
      }
      assert.isTrue(yield* isBotsFolder(`${root}/link`).pipe(on(null)));
      assert.isFalse(yield* isBotsFolder(project).pipe(on(null)));
      assert.isUndefined(yield* refusesGit(project).pipe(on(undefined)));
      assert.deepStrictEqual(asked, [[`${project}/.git`]]);
      const config = `${project}/.git/config`;
      const open = yield* refusesGit(project).pipe(on(config));
      assert.include(open, config);
      assert.include(open, `icacls "${project}"`);
      // What is the bots' own stays theirs once closed: nothing says to close it.
      const theirs = yield* refusesGit(project).pipe(on(config, { isTheirs: true }));
      assert.include(theirs, `${config}, which git obeys, belongs to the protected bots' account`);
      assert.notInclude(theirs, "icacls");
      // For a worktree, the project to close is its repository's; a bare one is closed by itself.
      const tree = `${root}/tree`;
      yield* fs.makeDirectory(tree);
      yield* fs.makeDirectory(`${project}/.git/worktrees/tree`, { recursive: true });
      yield* fs.writeFileString(`${tree}/.git`, `gitdir: ${project}/.git/worktrees/tree\n`);
      yield* fs.writeFileString(`${project}/.git/worktrees/tree/commondir`, "../..\n");
      assert.include(yield* refusesGit(tree).pipe(on(config)), `icacls "${project}"`);
      const bare = `${root}/bare.git`;
      const inBare = yield* placeCommand({
        command: "git",
        args: [`--git-dir=${bare}`, "log"],
        cwd: root,
      }).pipe(on(`${bare}/config`), Effect.flip);
      assert.include(inBare.message, `icacls "${bare}"`);
      // Without an answer, git doesn't run.
      assert.include(yield* refusesGit(project).pipe(on(null)), "couldn't check");
    }).pipe(Effect.scoped),
  );

  it.effect("doesn't run git where the bots may have written what git obeys", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* makeFolder;
      const project = `${root}/project`;
      const config = `${project}/.git/config`;
      const hook = `${project}/.git/hooks/pre-commit`;
      const tree = `${root}/tree`;
      yield* fs.makeDirectory(`${project}/.git/hooks`, { recursive: true });
      yield* fs.makeDirectory(`${project}/.git/worktrees/tree`, { recursive: true });
      yield* fs.makeDirectory(tree);
      yield* fs.writeFileString(config, "");
      yield* fs.writeFileString(hook, "");
      yield* fs.writeFileString(`${tree}/.git`, `gitdir: ${project}/.git/worktrees/tree\n`);
      yield* fs.writeFileString(`${project}/.git/worktrees/tree/commondir`, "../..\n");
      const folders = [
        root,
        project,
        tree,
        `${project}/.git`,
        `${project}/.git/hooks`,
        `${project}/.git/worktrees`,
        `${project}/.git/worktrees/tree`,
      ];
      for (const folder of folders) yield* fs.chmod(folder, 0o755);
      yield* fs.chmod(config, 0o644);
      yield* fs.chmod(hook, 0o755);
      const refusal = (cwd: string, theirs: ReadonlyArray<string> = [], home = true) =>
        refusesGit(cwd).pipe(withBots(theirs, { home }));

      assert.isUndefined(yield* refusal(project));
      assert.isUndefined(yield* refusal(tree));
      // Theirs, or open to them; a worktree obeys its repository.
      assert.include(yield* refusal(project, [hook]), hook);
      assert.include(yield* refusal(tree, [config]), config);
      yield* fs.chmod(config, 0o666);
      assert.include(yield* refusal(project), config);
      assert.include(yield* refusal(tree), config);
      // Refused before anything starts, with the reason; only git obeys them.
      const place = (command: string) =>
        placeCommand({ command, args: ["status"], cwd: project }).pipe(
          withBots([], { home: true }),
        );
      const refused = yield* Effect.flip(place("git"));
      assert.deepStrictEqual([refused._tag, refused.cwd], ["VcsGitRefusedError", project]);
      assert.include(refused.message, config);
      assert.isFalse((yield* place("ls")).asBots);
      // Without their home on the machine, there is nothing to look for.
      assert.isUndefined(yield* refusal(project, [], false));
      // Nor is there when they can't enter the folder it is in.
      yield* fs.chmod(project, 0o700);
      assert.isUndefined(yield* refusal(project));
      yield* fs.chmod(project, 0o755);
      yield* fs.chmod(config, 0o644);
      yield* fs.chmod(`${project}/.git`, 0o777);
      assert.isDefined(yield* refusal(project));
    }).pipe(Effect.scoped),
  );
});
