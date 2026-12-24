import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { BOT_RUN_SCRIPT, BOTS_ACCOUNT, inBotsHome } from "./scripts.ts";

export const BOTS_PUSH_REFUSED =
  "Yunoo doesn't push from the protected bots' copy. Ask the bot to push from its thread, signed in as itself.";

/** Git's options that take the next argument as their value. */
const VALUED = new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--config-env"]);

/** The folders git opens for these arguments and variables, past `-C` and to the subcommand. */
const gitOpens = (
  cwd: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
  resolve: (from: string, to: string) => string,
) => {
  let dir = cwd;
  const named: Array<string> = [];
  let subcommand: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    const [option, inline] =
      arg.startsWith("--") && arg.includes("=")
        ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]
        : [arg, undefined];
    if (!VALUED.has(option)) {
      if (!arg.startsWith("-")) {
        subcommand = arg;
        break;
      }
      continue;
    }
    const value = inline ?? args[++index] ?? "";
    if (option === "-C") dir = resolve(dir, value);
    else if (option === "--git-dir" || option === "--work-tree") named.push(resolve(dir, value));
  }
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) {
    const value = env[name];
    if (value !== undefined && value !== "") named.push(resolve(dir, value));
  }
  return { dir, named, subcommand };
};

/**
 * Whether a command opens a folder of the bots', in their home or owned by their account
 * elsewhere: where it starts, and for git any parent of it or of what `-C`, `--git-dir`,
 * `--work-tree`, `GIT_DIR` and `GIT_WORK_TREE` name, and what a `.git` file names. Decided on
 * real paths; for one that doesn't resolve, on its nearest folder that does.
 */
export const opensBotsFolder = Effect.fn("protect.opensBotsFolder")(function* (input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const ownerId = yield* HostProcess.UserId;
  // A folder the bots' account owns is theirs wherever it is: a machine's git may be set to open
  // any folder, and then it would run their programs as the owner.
  const botsId = Effect.cached(
    fs.readFileString("/etc/passwd").pipe(
      Effect.map((passwd) => {
        const line = passwd.split("\n").find((entry) => entry.startsWith(`${BOTS_ACCOUNT}:`));
        const id = line === undefined ? NaN : Number(line.split(":")[2]);
        return Number.isInteger(id) ? Option.some(id) : Option.none<number>();
      }),
      Effect.orElseSucceed(() => Option.none<number>()),
    ),
  );
  const lookUpBotsId = yield* botsId;
  const ownedByBots = Effect.fn("protect.ownedByBots")(function* (real: string) {
    const info = yield* fs.stat(real).pipe(Effect.option);
    if (Option.isNone(info) || Option.isNone(info.value.uid)) return false;
    const uid = info.value.uid.value;
    if (uid === ownerId) return false;
    const bots = yield* lookUpBotsId;
    return Option.isSome(bots) && bots.value === uid;
  });
  const theirs = Effect.fn("protect.theirs")(function* (folder: string) {
    const real = yield* fs.realPath(folder).pipe(Effect.option);
    if (Option.isSome(real)) return inBotsHome(real.value) || (yield* ownedByBots(real.value));
    if (inBotsHome(path.resolve(folder))) return true;
    for (let dir = path.dirname(path.resolve(folder)); ; dir = path.dirname(dir)) {
      const found = yield* fs.realPath(dir).pipe(Effect.option);
      if (Option.isSome(found)) return inBotsHome(found.value) || (yield* ownedByBots(found.value));
      if (dir === path.dirname(dir)) return false;
    }
  });
  // Git may open any folder above: a parent of theirs, at any height, makes it theirs.
  const theirsOrAbove = Effect.fn("protect.theirsOrAbove")(function* (folder: string) {
    let dir = path.resolve(folder);
    for (;;) {
      const found = yield* fs.realPath(dir).pipe(Effect.option);
      if (Option.isSome(found)) {
        dir = found.value;
        break;
      }
      if (inBotsHome(dir)) return true;
      if (dir === path.dirname(dir)) return false;
      dir = path.dirname(dir);
    }
    for (; ; dir = path.dirname(dir)) {
      if (inBotsHome(dir) || (yield* ownedByBots(dir))) return true;
      if (dir === path.dirname(dir)) return false;
    }
  });
  const git = isGit(input.command, path.basename);
  const opens = git
    ? gitOpens(input.cwd, input.args, input.env ?? {}, (from, to) => path.resolve(from, to))
    : { dir: input.cwd, named: [], subcommand: undefined };
  for (const folder of [input.cwd, opens.dir, ...opens.named]) {
    if (yield* git ? theirsOrAbove(folder) : theirs(folder)) return true;
  }
  if (!git) return false;
  // The repository git finds from there: the folder holding the first `.git` up the way, that
  // `.git`, and the folder a `.git` file names, maybe elsewhere.
  for (let dir = path.resolve(opens.dir); ; dir = path.dirname(dir)) {
    const dotGit = path.join(dir, ".git");
    const info = yield* fs.stat(dotGit).pipe(Effect.option);
    if (Option.isSome(info)) {
      if ((yield* theirs(dir)) || (yield* theirs(dotGit))) return true;
      if (info.value.type !== "File") return false;
      const text = yield* fs.readFileString(dotGit).pipe(Effect.orElseSucceed(() => ""));
      const named = /^gitdir: (.+)$/m.exec(text)?.[1]?.trim();
      return named !== undefined && (yield* theirs(path.resolve(dir, named)));
    }
    if (dir === path.dirname(dir)) return false;
  }
});

/** Git by its file's name, wherever it is installed: `git`, `/usr/bin/git`, `git.exe`. */
const isGit = (command: string, basename: (file: string) => string) =>
  /^git(\.exe|\.cmd)?$/i.test(basename(command.replaceAll("\\", "/")));

/**
 * A command that opens a folder of the bots', rewritten to run as their account in an empty
 * environment but git's settings and the language, without a terminal; none for any other. It
 * never runs as the owner there: without protection, sudo refuses and the command fails.
 */
export const botsCommand = Effect.fn("protect.botsCommand")(function* (input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}) {
  if (!(yield* opensBotsFolder(input))) return Option.none();
  const path = yield* Path.Path;
  if (
    isGit(input.command, path.basename) &&
    gitOpens(input.cwd, input.args, {}, (from, to) => path.resolve(from, to)).subcommand === "push"
  ) {
    return Option.some({
      command: "/bin/sh",
      args: ["-c", 'printf "%s\\n" "$1" >&2; exit 1', "yunoo", BOTS_PUSH_REFUSED],
      cwd: "/",
    });
  }
  // Only git's settings and the language pass, as `NAME=value` for env(1): no secret. Git's trace
  // goes to a file of the owner's, which the bots can't write.
  const passed = Object.entries(input.env ?? {}).flatMap(([name, value]) =>
    value !== undefined && /^(GIT_\w+|LC_ALL|LANGUAGE)$/.test(name) && !name.startsWith("GIT_TRACE")
      ? [`${name}=${value}`]
      : [],
  );
  return Option.some({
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
  });
});
