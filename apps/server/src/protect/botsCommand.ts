// @effect-diagnostics nodeBuiltinImport:off -- a link's own owner, which FileSystem doesn't tell.
import * as NodeFSP from "node:fs/promises";

import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { BOT_RUN_SCRIPT, BOTS_ACCOUNT, inBotsHome } from "./scripts.ts";
import { protects } from "./system.ts";

export const BOTS_PUSH_REFUSED =
  "Yunoo doesn't push from the protected bots' copy. Ask the bot to push from its thread, signed in as itself.";

interface CommandInput {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

interface Entry {
  readonly uid: number;
  readonly kind: "folder" | "link" | "other";
}

/** An entry as it is, a link not followed; nothing when it isn't there or can't be looked at. */
export const LookAt = Context.Reference<(file: string) => Promise<Entry | undefined>>(
  "yunoo/protect/LookAt",
  {
    defaultValue: () => (file) =>
      NodeFSP.lstat(file).then(
        (info) => ({
          uid: info.uid,
          kind: info.isSymbolicLink() ? "link" : info.isDirectory() ? "folder" : "other",
        }),
        () => undefined,
      ),
  },
);

/** Git's options that take the next argument as their value. */
const VALUED = new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
/** As many links as Linux follows in one path. */
const MAX_LINKS = 40;

/** Where git's options before the subcommand hold a folder, in order, and the subcommand. */
const gitFolders = (args: ReadonlyArray<string>) => {
  const folders: Array<{ readonly option: string; readonly index: number; readonly at: number }> =
    [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (!arg.startsWith("-")) return { folders, subcommand: arg };
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const option = equals === -1 ? arg : arg.slice(0, equals);
    if (!VALUED.has(option)) continue;
    if (equals === -1) index++;
    // `at`: where the value starts in that argument.
    if (option === "-C" || option === "--git-dir" || option === "--work-tree") {
      folders.push({ option, index, at: equals + 1 });
    }
  }
  return { folders, subcommand: undefined };
};

/** Follows paths as the system does, telling what is the bots' on the way. */
const makeFollow = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const ownerId = yield* HostProcess.UserId;
  const lookAt = yield* LookAt;
  // One command names the same folders several times.
  const seen = new Map<string, Entry | undefined>();
  const look = Effect.fnUntraced(function* (file: string) {
    if (!seen.has(file)) seen.set(file, yield* Effect.promise(() => lookAt(file)));
    return seen.get(file);
  });
  const lookUpBotsId = yield* Effect.cached(
    fs.readFileString("/etc/passwd").pipe(
      Effect.map((passwd) => {
        const line = passwd.split("\n").find((entry) => entry.startsWith(`${BOTS_ACCOUNT}:`));
        const id = line === undefined ? NaN : Number(line.split(":")[2]);
        return Number.isInteger(id) ? Option.some(id) : Option.none<number>();
      }),
      Effect.orElseSucceed(() => Option.none<number>()),
    ),
  );
  // A folder the bots' account owns is theirs wherever it is: a machine's git may be set to open
  // any folder, and then it would run their programs as the owner.
  const ownedByBots = Effect.fnUntraced(function* (entry: Entry | undefined) {
    if (entry === undefined || entry.uid === ownerId) return false;
    const bots = yield* lookUpBotsId;
    return Option.isSome(bots) && bots.value === entry.uid;
  });
  /**
   * `to` from the folder `from`, itself without links. `theirs`: the place is the bots', or the
   * nearest folder there is when it isn't there. `reached`: something on the way is, a link or a
   * folder above included, so what `to` leads to is theirs to change.
   */
  const follow = Effect.fn("protect.follow")(function* (from: string, to: string) {
    let real = path.isAbsolute(to) ? path.parse(to).root : from;
    let nearest = real;
    let reached = false;
    let links = 0;
    const left = to.split(path.sep);
    while (left.length > 0) {
      const name = left.shift();
      if (name === undefined || name === "" || name === ".") continue;
      if (name === "..") {
        real = path.dirname(real);
        nearest = real;
        continue;
      }
      const at = path.join(real, name);
      const entry = yield* look(at);
      reached ||= yield* ownedByBots(entry);
      if (entry?.kind === "link" && links < MAX_LINKS) {
        links++;
        const target = yield* fs.readLink(at).pipe(Effect.option);
        if (Option.isSome(target)) {
          if (inBotsHome(at)) reached = true;
          if (path.isAbsolute(target.value)) real = path.parse(target.value).root;
          nearest = real;
          left.unshift(...target.value.split(path.sep));
          continue;
        }
      }
      if (entry === undefined || entry.kind === "link") {
        real = path.join(at, ...left);
        break;
      }
      real = at;
      nearest = at;
      if (inBotsHome(at)) reached = true;
    }
    const theirs = inBotsHome(real) || (yield* ownedByBots(yield* look(nearest)));
    return { real, theirs, reached: reached || theirs };
  });
  return { follow, look, path, fs };
});

/**
 * Where a command works, decided once: `theirs` when a folder it opens is the bots' or is reached
 * through one. For git, that includes every folder it is given and the repository it finds.
 * `cwd`, `args` and `env` then name those places without a link.
 */
const place = Effect.fn("protect.place")(function* (input: CommandInput) {
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const pins = protects(platform);
  const git = isGit(input.command, path.basename);
  const { folders, subcommand } = git
    ? gitFolders(input.args)
    : { folders: [], subcommand: undefined };
  const args = [...input.args];
  const env: Record<string, string> = {};
  const placed = (theirs: boolean, cwd = input.cwd) => ({ theirs, cwd, args, env, subcommand });
  if (platform === "win32") return placed(false);
  const { follow, look, fs } = yield* makeFollow;
  // The spawner enters the folder's resolved path.
  const start = yield* follow("/", path.resolve(input.cwd));
  let dir = start.real;
  let theirs = start.reached;
  const open = Effect.fnUntraced(function* (value: string) {
    const found = yield* follow(dir, value);
    theirs ||= found.reached;
    // As written unless a link is on the way: git repeats some of these paths in its answers.
    const named = !pins || path.resolve(dir, value) === found.real ? value : found.real;
    return { real: found.real, named };
  });
  const rewrite = ({ index, at }: { index: number; at: number }, value: string) => {
    args[index] = `${(args[index] ?? "").slice(0, at)}${value}`;
  };
  for (const folder of folders.filter(({ option }) => option === "-C")) {
    const opened = yield* open((args[folder.index] ?? "").slice(folder.at));
    rewrite(folder, opened.named);
    dir = opened.real;
  }
  // Relative to where every `-C` leads, wherever they stand.
  let gitDir: string | undefined;
  for (const folder of folders.filter(({ option }) => option !== "-C")) {
    const opened = yield* open((args[folder.index] ?? "").slice(folder.at));
    rewrite(folder, opened.named);
    if (folder.option === "--git-dir") gitDir = opened.real;
  }
  for (const name of git ? ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"] : []) {
    const value = input.env?.[name];
    if (value === undefined || value === "") continue;
    const opened = yield* open(value);
    if (opened.named !== value) env[name] = opened.named;
    if (name === "GIT_DIR") gitDir ??= opened.real;
  }
  if (git && !theirs) {
    // The repository git finds from there: the first `.git` up the way, or what it names.
    for (let folder = dir; gitDir === undefined; folder = path.dirname(folder)) {
      if ((yield* look(path.join(folder, ".git"))) !== undefined) {
        const dotGit = yield* follow(folder, ".git");
        theirs ||= dotGit.reached;
        gitDir = dotGit.real;
        if ((yield* look(dotGit.real))?.kind === "other") {
          const text = yield* fs.readFileString(dotGit.real).pipe(Effect.orElseSucceed(() => ""));
          const named = /^gitdir: (.+)$/m.exec(text)?.[1]?.trim();
          if (named !== undefined) {
            const found = yield* follow(folder, named);
            theirs ||= found.reached;
            gitDir = found.real;
          }
        }
      }
      if (folder === path.dirname(folder)) break;
    }
    // A worktree's own folder names the repository whose settings git reads.
    if (gitDir !== undefined && !theirs) {
      const common = yield* fs
        .readFileString(path.join(gitDir, "commondir"))
        .pipe(Effect.orElseSucceed(() => ""));
      if (common.trim() !== "") theirs ||= (yield* follow(gitDir, common.trim())).reached;
    }
  }
  return placed(theirs, pins ? start.real : input.cwd);
});

/** Whether a command works in a folder of the bots' (see `place`), or gets there through one. */
export const opensBotsFolder = Effect.fn("protect.opensBotsFolder")(function* (
  input: CommandInput,
) {
  return (yield* place(input)).theirs;
});

/** Whether `folder` itself is the bots', wherever the path that names it goes. */
export const isBotsFolder = Effect.fn("protect.isBotsFolder")(function* (folder: string) {
  const path = yield* Path.Path;
  if ((yield* HostProcess.Platform) === "win32") return false;
  const { follow } = yield* makeFollow;
  return (yield* follow("/", path.resolve(folder))).theirs;
});

/**
 * Where a program of the owner's may start for `folder`: its path without a link, or nothing when
 * it is the bots', whose files such a program would obey. Same rule as git's.
 */
export const ownersFolder = Effect.fn("protect.ownersFolder")(function* (folder: string) {
  const { theirs, cwd } = yield* place({ command: "git", args: [], cwd: folder });
  return theirs ? Option.none() : Option.some(cwd);
});

/** Git by its file's name, wherever it is installed: `git`, `/usr/bin/git`, `git.exe`. */
const isGit = (command: string, basename: (file: string) => string) =>
  /^git(\.exe|\.cmd)?$/i.test(basename(command.replaceAll("\\", "/")));

/**
 * A command as it must start. In a folder of the bots' it runs as their account (`asBots`), in an
 * empty environment but git's settings and the language, without a terminal; it never runs as the
 * owner there: without protection, sudo refuses and the command fails. Anywhere else it is the
 * owner's, in the very folders that were looked at, even if a link on the way changes meanwhile.
 */
export const placeCommand = Effect.fn("protect.placeCommand")(function* (input: CommandInput) {
  const placed = yield* place(input);
  if (!placed.theirs) {
    return {
      asBots: false,
      command: input.command,
      args: placed.args,
      cwd: placed.cwd,
      env: { ...input.env, ...placed.env },
    };
  }
  const env = input.env ?? {};
  if (placed.subcommand === "push") {
    return {
      asBots: true,
      command: "/bin/sh",
      args: ["-c", 'printf "%s\\n" "$1" >&2; exit 1', "yunoo", BOTS_PUSH_REFUSED],
      cwd: "/",
      env,
    };
  }
  // Only git's settings and the language pass, as `NAME=value` for env(1): no secret. Git's trace
  // goes to a file of the owner's, which the bots can't write.
  const passed = Object.entries(env).flatMap(([name, value]) =>
    value !== undefined && /^(GIT_\w+|LC_ALL|LANGUAGE)$/.test(name) && !name.startsWith("GIT_TRACE")
      ? [`${name}=${value}`]
      : [],
  );
  return {
    asBots: true,
    command: "sudo",
    args: [
      "-n",
      "-H",
      "-u",
      BOTS_ACCOUNT,
      "--",
      "/bin/sh",
      "-c",
      BOT_RUN_SCRIPT,
      "yunoo-bot",
      input.cwd,
      ...passed,
      input.command,
      ...input.args,
    ],
    cwd: "/",
    env,
  };
});
