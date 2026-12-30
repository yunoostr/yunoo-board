// @effect-diagnostics nodeBuiltinImport:off -- a link's own owner, which FileSystem doesn't tell.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import { VcsGitRefusedError } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { BOT_RUN_SCRIPT, BOTS_ACCOUNT, BOTS_HOME, inBotsHome } from "./scripts.ts";
import { MAC_JOB_FILE } from "./macLaunch.ts";
import { asBots } from "./system.ts";
import { WIN_ALL, WIN_SCRIPTS } from "./winLaunch.ts";

export const BOTS_PUSH_REFUSED =
  "Yunoo doesn't push from the protected bots' copy. Ask the bot to push from its thread, signed in as itself.";

const settingsRefused = (file: string) =>
  `Yunoo doesn't run git in this repository: the protected bots' account can write ${file}, which git obeys, and git would run under your account. Check what it holds, then make it yours alone with chown and chmod go-w.`;

/** The same on Windows, where a folder outside the person's own is often open to every account. */
const openRefused = (file: string, folder: string) => {
  const close = `icacls "${folder}" /inheritance:d /grant "${NodeOS.userInfo().username}:(OI)(CI)F" /T /Q`;
  const others = `icacls "${folder}" /remove:g ${WIN_ALL.map((sid) => `*${sid}`).join(" ")} /T /Q`;
  return `Yunoo doesn't run git in this repository: the protected bots' account can write ${file}, which git obeys, and git would run under your account. Check what it holds, then move the project to a folder of yours, or close it to other accounts with ${close}\nand then ${others}`;
};
const UNKNOWN_REFUSED =
  "Yunoo doesn't run git in this repository: it couldn't check whether the protected bots' account can write its settings, which git obeys. Run yunoo protect again.";

interface CommandInput {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

interface Entry {
  readonly uid: number;
  readonly gid: number;
  readonly mode: number;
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
          gid: info.gid,
          mode: info.mode,
          kind: info.isSymbolicLink() ? "link" : info.isDirectory() ? "folder" : "other",
        }),
        () => undefined,
      ),
  },
);

/**
 * On Windows, the first of git's settings in these folders that the bots can write, asked of their
 * own service; undefined when there is none, null when it didn't answer.
 */
export const BotsWrite = Context.Reference<
  (gitDirs: ReadonlyArray<string>) => Promise<string | undefined | null>
>("yunoo/protect/BotsWrite", {
  defaultValue: () => {
    // Yunoo runs git often, and these rights seldom change.
    const closed = new Map<string, number>();
    return (gitDirs) => {
      const key = gitDirs.join("\n");
      if (performance.now() - (closed.get(key) ?? -Infinity) < 60_000) {
        return Promise.resolve(undefined);
      }
      return new Promise((resolve) => {
        const { command, args } = asBots(BOTS_ACCOUNT, WIN_SCRIPTS.writes, gitDirs);
        NodeChildProcess.execFile(
          command,
          args,
          { timeout: 20_000, windowsHide: true },
          (error, stdout) => {
            // Protection is off: the program went with the account.
            const isNone = error === null || error.code === "ENOENT";
            if (isNone) closed.set(key, performance.now());
            resolve(isNone ? undefined : Number(error.code) === 3 ? stdout.trim() : null);
          },
        ).stdin?.end();
      });
    };
  },
});

/** Git's options that take the next argument as their value. */
const VALUED = new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
/** On macOS, groups every account is in: everyone, and the accounts of this Mac. */
const MAC_ALL_GROUPS: ReadonlyArray<number> = [12, 61];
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

/**
 * What makeFollow gives, on Windows: the bots' home is closed to the owner there, so what can't be
 * looked into is known by its name, once every link before it is followed.
 */
const makeFollowOnWindows = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const lookAt = yield* LookAt;
  const botsWrite = yield* BotsWrite;
  const look = (file: string) => Effect.promise(() => lookAt(file));
  const resolve = Effect.fnUntraced(function* (
    file: string,
    links: number,
  ): Effect.fn.Return<string> {
    const real = yield* fs.realPath(file).pipe(Effect.option);
    if (Option.isSome(real)) return real.value;
    const target =
      links < MAX_LINKS ? yield* fs.readLink(file).pipe(Effect.option) : Option.none<string>();
    if (Option.isSome(target)) {
      return yield* resolve(path.resolve(path.dirname(file), target.value), links + 1);
    }
    const parent = path.dirname(file);
    return parent === file ? file : path.join(yield* resolve(parent, links), path.basename(file));
  });
  const follow = Effect.fn("protect.follow")(function* (from: string, to: string) {
    const at = path.resolve(from, to);
    const real = yield* resolve(at, 0);
    const theirs = inBotsHome(real);
    return { real, theirs, reached: theirs || inBotsHome(at) };
  });
  const settingsOfBots = Effect.fnUntraced(function* (gitDirs: ReadonlyArray<string>) {
    // Closed to the bots, the owner's home closes all it holds.
    const home = `${yield* resolve(NodeOS.homedir(), 0)}${path.sep}`.toLowerCase();
    const open = [...new Set(gitDirs)].filter((dir) => !dir.toLowerCase().startsWith(home));
    if (open.length === 0) return undefined;
    const written = yield* Effect.promise(() => botsWrite(open));
    if (written === undefined) return undefined;
    return written === null ? UNKNOWN_REFUSED : openRefused(written, path.dirname(open[0]!));
  });
  return { follow, look, path, fs, settingsOfBots };
});

/** Follows paths as the system does, telling what is the bots' on the way. */
const makeFollow = Effect.gen(function* () {
  if ((yield* HostProcess.Platform) === "win32") return yield* makeFollowOnWindows;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const ownerId = yield* HostProcess.UserId;
  const lookAt = yield* LookAt;
  const isMac = (yield* HostProcess.Platform) === "darwin";
  // One command names the same folders several times.
  const seen = new Map<string, Entry | undefined>();
  const look = Effect.fnUntraced(function* (file: string) {
    if (!seen.has(file)) seen.set(file, yield* Effect.promise(() => lookAt(file)));
    return seen.get(file);
  });
  // The owner of their home is their account: root makes it, and it stays with its files once
  // protection is off, when no account has that id any more. Never root's nor the owner's own.
  const homesOwner = look(BOTS_HOME).pipe(
    Effect.map((home) =>
      home?.kind === "folder" && home.uid !== 0 && home.uid !== ownerId
        ? Option.some(home)
        : Option.none(),
    ),
  );
  const accountsId = yield* Effect.cached(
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
    const home = yield* homesOwner;
    if (isMac && Option.isNone(home)) {
      // No file names a Mac's accounts: their home gone, any hidden one may be theirs.
      return entry.uid >= 400 && entry.uid < 500 && (yield* look(MAC_JOB_FILE)) !== undefined;
    }
    const bots = Option.isSome(home) ? Option.some(home.value.uid) : yield* accountsId;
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
  /** Whether `bots`, their home, has the right `bit` (1 to enter, 2 to write) on an entry. */
  const allows = (bots: Entry, entry: Entry, bit: 1 | 2) =>
    entry.uid === bots.uid ||
    (entry.mode & bit) !== 0 ||
    ((entry.gid === bots.gid || (isMac && MAC_ALL_GROUPS.includes(entry.gid))) &&
      (entry.mode & (bit << 3)) !== 0);
  /**
   * Why git doesn't run where the bots' account may have written what it obeys in `gitDirs`, folders
   * of the owner's: its settings and hooks, theirs or open to them. Git runs the programs these name.
   */
  const settingsOfBots = Effect.fnUntraced(function* (gitDirs: ReadonlyArray<string>) {
    const home = yield* homesOwner;
    if (Option.isNone(home)) return undefined;
    const written = Effect.fnUntraced(function* (folder: string, name: string) {
      const { real, reached } = yield* follow(folder, name);
      if (reached) return true;
      const entry = yield* look(real);
      if (entry === undefined || !allows(home.value, entry, 2)) return false;
      // Open to all, but out of their reach under a folder they can't enter.
      for (let above = path.dirname(real); ; above = path.dirname(above)) {
        const over = yield* look(above);
        if (over !== undefined && !allows(home.value, over, 1)) return false;
        if (above === path.dirname(above)) return true;
      }
    });
    for (const gitDir of new Set(gitDirs)) {
      const hooks = yield* fs
        .readDirectory(path.join(gitDir, "hooks"))
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of [
        ".",
        "config",
        "config.worktree",
        "commondir",
        "hooks",
        ...hooks.map((hook) => path.join("hooks", hook)),
      ]) {
        if (yield* written(gitDir, name)) return settingsRefused(path.join(gitDir, name));
      }
    }
    return undefined;
  });
  return { follow, look, path, fs, settingsOfBots };
});

/**
 * Where a command works, decided once: `theirs` when a folder it opens is the bots' or is reached
 * through one. For git, that includes every folder it is given and the repository it finds.
 * `cwd`, `args` and `env` then name those places without a link. `settings`: why git doesn't run
 * in a repository of the owner's whose settings the bots may have written.
 */
const place = Effect.fn("protect.place")(function* (input: CommandInput) {
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const git = isGit(input.command, path.basename);
  const { folders, subcommand } = git
    ? gitFolders(input.args)
    : { folders: [], subcommand: undefined };
  const args = [...input.args];
  const env: Record<string, string> = {};
  const placed = (theirs: boolean, cwd = input.cwd, settings?: string) => ({
    theirs,
    cwd,
    args,
    env,
    subcommand,
    settings,
  });
  const { follow, look, fs, settingsOfBots } = yield* makeFollow;
  // A Mac or Windows without bots of their own runs its commands as they are written.
  const pins = platform === "linux" || (yield* look(BOTS_HOME)) !== undefined;
  if (platform === "win32" && !pins) return placed(false);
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
  let settings: string | undefined;
  if (git && !theirs) {
    // The repository git finds from there: the first `.git` up the way, or what it names.
    for (let folder = dir; gitDir === undefined; folder = path.dirname(folder)) {
      if ((yield* look(path.join(folder, ".git"))) !== undefined) {
        const dotGit = yield* follow(folder, ".git");
        theirs ||= dotGit.reached;
        gitDir = dotGit.real;
      }
      if (folder === path.dirname(folder)) break;
    }
    // A file in its place names it.
    if (gitDir !== undefined && !theirs && (yield* look(gitDir))?.kind === "other") {
      const text = yield* fs.readFileString(gitDir).pipe(Effect.orElseSucceed(() => ""));
      const named = /^gitdir: (.+)$/m.exec(text)?.[1]?.trim();
      if (named !== undefined) {
        const found = yield* follow(path.dirname(gitDir), named);
        theirs ||= found.reached;
        gitDir = found.real;
      }
    }
    // A worktree's own folder names the repository whose settings git reads.
    if (gitDir !== undefined && !theirs) {
      const common = yield* fs
        .readFileString(path.join(gitDir, "commondir"))
        .pipe(Effect.orElseSucceed(() => ""));
      const shared = common.trim() === "" ? undefined : yield* follow(gitDir, common.trim());
      theirs ||= shared?.reached ?? false;
      if (!theirs) settings = yield* settingsOfBots([gitDir, ...(shared ? [shared.real] : [])]);
    }
  }
  return placed(theirs, pins ? start.real : input.cwd, settings);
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
  const { follow } = yield* makeFollow;
  return (yield* follow("/", path.resolve(folder))).theirs;
});

/**
 * Whether a program of the owner's may start in `folder`: its path without a link, for git alone,
 * or nothing when it is the bots', whose files such a program would obey. Same rule as git's.
 */
export const ownersFolder = Effect.fn("protect.ownersFolder")(function* (folder: string) {
  const { theirs, cwd } = yield* place({ command: "git", args: [], cwd: folder });
  return theirs ? Option.none() : Option.some(cwd);
});

/** Why git doesn't run as the owner in their repository `folder`, or nothing when it does. */
export const refusesGit = Effect.fn("protect.refusesGit")(function* (folder: string) {
  return (yield* place({ command: "git", args: [], cwd: folder })).settings;
});

/** Git by its file's name, wherever it is installed: `git`, `/usr/bin/git`, `git.exe`. */
const isGit = (command: string, basename: (file: string) => string) =>
  /^git(\.exe|\.cmd)?$/i.test(basename(command.replaceAll("\\", "/")));

/**
 * A command as it must start: as the bots (`asBots`), without the owner's environment, in a folder
 * of theirs; the owner's elsewhere, in the very folders looked at. Fails before anything starts
 * where git would obey what the bots may have written, and for a push from their folders.
 */
export const placeCommand = Effect.fn("protect.placeCommand")(function* (input: CommandInput) {
  const placed = yield* place(input);
  const refused = (detail: string) => new VcsGitRefusedError({ cwd: input.cwd, detail });
  if (placed.settings !== undefined) return yield* refused(placed.settings);
  if (!placed.theirs) {
    return {
      asBots: false,
      command: input.command,
      args: placed.args,
      cwd: placed.cwd,
      env: { ...input.env, ...placed.env },
    };
  }
  if (placed.subcommand === "push") return yield* refused(BOTS_PUSH_REFUSED);
  const env = input.env ?? {};
  // Only git's settings and the language pass, as `NAME=value` for env(1): no secret. Git's trace
  // goes to a file of the owner's, which the bots can't write.
  const passed = Object.entries(env).flatMap(([name, value]) =>
    value !== undefined && /^(GIT_\w+|LC_ALL|LANGUAGE)$/.test(name) && !name.startsWith("GIT_TRACE")
      ? [`${name}=${value}`]
      : [],
  );
  return {
    asBots: true,
    ...asBots(BOTS_ACCOUNT, BOT_RUN_SCRIPT, [input.cwd, ...passed, input.command, ...input.args]),
    cwd: "/",
    env,
  };
});
