// @effect-diagnostics nodeBuiltinImport:off -- run names come from a hash and a random id.
import * as NodeCrypto from "node:crypto";

import * as HostProcess from "@yunoo/shared/HostProcess";
import * as KeyedLock from "@yunoo/shared/KeyedLock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { BOT_CANNOT_START_ERROR_CODE, type ProviderInstanceConfig } from "@yunoo/contracts";
import type { ProviderAdapterV2BotFolders } from "@yunoo/provider-core/server/ProviderAdapter";
import * as ServerConfig from "../config.ts";
import { give, givenRoot, givenServerRoot } from "./botFolders.ts";
import { opensBotsFolder, ownersFolder, refusesGit } from "./botsCommand.ts";
import { blockedInstance, blockedText, isSignInVariable, runsProtected } from "./botReadiness.ts";
import * as ProcessRunner from "../processRunner.ts";
import { makeSignIns, type SignIns } from "./signIns.ts";
import {
  agentProgram,
  BOT_FILE_ARG,
  BOT_FILE_SLOTS,
  BOT_INPUT_FD,
  BOT_LAUNCH_SCRIPT,
  BOT_ASIDE_SCRIPT,
  BOT_COMMIT_SCRIPT,
  BOT_ASIDES_MAX,
  BOT_CHAT_SCRIPT,
  BOT_COPY_SCRIPT,
  BOT_READ_NAMED_SCRIPT,
  BOT_STOP_SCRIPT,
  BOT_WORKTREE_REMOVE_SCRIPT,
  BOT_WORKTREE_SCRIPT,
  BOTS_ACCOUNT,
  BOTS_GIVEN,
  BOTS_PATH,
  BOTS_WORK,
  type BotsAgent,
  inBotsHome,
  TAR_FILES_ALONE,
  onMac,
  onWindows,
} from "./scripts.ts";
import { asBots, holdsProtection } from "./system.ts";

/** In the server's state folder: present while protection is on. */
export const PROTECT_FILE = "protect.json";
/** What it said, kept while an off hasn't brought every chat back: on again is that activation. */
export const PROTECT_OFF_FILE = "protect.off.json";

export const ProtectState = Schema.Struct({
  account: Schema.String,
  owner: Schema.String,
  /** Whether the bots' account has its own systemd manager, which holds each run in a scope. */
  systemd: Schema.Boolean,
  since: Schema.String,
});
export type ProtectState = typeof ProtectState.Type;
export const decodeProtectState = Schema.decodeEffect(Schema.fromJsonString(ProtectState));
export const protectStateJson = (state: ProtectState) => `${JSON.stringify(state, null, 2)}\n`;

/** In a server's given folder: the owner's bots folder, for turning protection off. */
const BOTS_DIR_NOTE = "bots-dir";

/** Agents that switch account; anything else (terminals, the browser) stays the owner's. */
const isBotsAgent = (name: string): name is BotsAgent => name === "claude" || name === "codex";
/** The agent of a driver protection runs. */
export const agentOf = (driver: string): BotsAgent => (driver === "codex" ? "codex" : "claude");
/** The program a protected bot on `driver` runs: the bots' own copy, never the owner's. */
export const botsProgram = (driver: string) => agentProgram(agentOf(driver));
// Set by the server for the bots' account, never passed from the owner's environment.
const KEPT_FROM_BOTS_ACCOUNT = new Set([
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "MAIL",
  "PATH",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "SSH_AUTH_SOCK",
  // Folders of the owner's: the bots' agents keep theirs, with their sign-in, in their home.
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  // Where Windows has them, and whose session it is.
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "USERNAME",
  "USERDOMAIN",
]);

export class BotAccountError extends Schema.TaggedError<BotAccountError>()("BotAccountError", {
  reason: Schema.String,
  /** The bot was asked to work in this folder of the owner's, or in none. */
  ownersFolder: Schema.optional(Schema.NullOr(Schema.String)),
  /** Set when trying again changes nothing until the owner does something: the turn fails with it. */
  code: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return this.reason;
  }
}

export interface BotLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly unit: string;
  /** The variables the agent gets, whose values go on BOT_INPUT_FD (see botInput). */
  readonly env: Readonly<Record<string, string>>;
}

export class BotAccount extends Context.Service<
  BotAccount,
  {
    /**
     * Before a provider session opens: a bot's thread runs under the bots' account while
     * protection is on, once sudo is shown to let the server do so. It fails rather than let the
     * thread run as the owner.
     */
    readonly prepare: (input: {
      readonly threadId: string;
      readonly providerSessionId: string;
      readonly botThread: boolean;
      readonly driver: string;
      /** The provider instance's settings: one with a key or an address of the owner's is refused. */
      readonly instance?: Pick<ProviderInstanceConfig, "driver" | "environment"> | undefined;
      /** The thread's folder: under protection, a bot's must be one of the bots'. */
      readonly cwd?: string | null;
    }) => Effect.Effect<void, BotAccountError>;
    /**
     * Before each turn of a protected bot: the copies it reads are brought up to date, those its
     * live threads no longer use go, and its main chat's folder is there, filled once from the
     * owner's.
     */
    readonly ready: (
      threadId: string,
      folders: ProviderAdapterV2BotFolders,
    ) => Effect.Effect<void, BotAccountError>;
    /** Starts the name of every run of this server's under the bots' account. */
    readonly runPrefix: Effect.Effect<string>;
    /** Whether the bots are signed in to each agent. */
    readonly signIns: Effect.Effect<SignIns>;
    /** Fails, saying why, when the bots have no sign-in that works for `driver`'s agent. */
    readonly checkSignIn: (driver: string) => Effect.Effect<void, BotAccountError>;
    /** Whether the thread's agent must start under the bots' account. */
    readonly bound: (threadId: string) => boolean;
    /** Whether the thread's live session runs under the owner's account. */
    readonly runsAsOwner: (threadId: string) => boolean;
    /**
     * After a session closed, or with `threadId`, after that thread left it: what ran there has
     * no account any more. A thread already on another session keeps that one's.
     */
    readonly release: (providerSessionId: string, threadId?: string) => void;
    /** Whether protection is on for this server now. */
    readonly isOn: Effect.Effect<boolean>;
    /**
     * The launch of the bots' own copy of an agent under their account, or undefined when the
     * agent runs as the owner.
     */
    readonly launch: (input: {
      readonly threadId: string | undefined;
      readonly name: string;
      readonly args: ReadonlyArray<string>;
      readonly env: NodeJS.ProcessEnv | undefined;
      /** Names in `env` the agent gets whatever this process has under them: a bot's keys. */
      readonly given?: ReadonlyArray<string> | undefined;
      /** Other threads work in it too: it ends with its session, never with this thread. */
      readonly shared?: boolean | undefined;
    }) => BotLaunch | undefined;
    /** Kills what is left of a run under the bots' account. False for a run that is not one. */
    readonly stop: (unit: string) => Effect.Effect<boolean>;
    /** Kills the thread's own run under the bots' account. False when it has none. */
    readonly kill: (threadId: string) => Effect.Effect<boolean>;
    /** Kills what a session started under the bots' account, and nothing another session runs. */
    readonly killSession: (providerSessionId: string) => Effect.Effect<void>;
    /**
     * The bots' copy of a repository of the owner's, made the first time and brought up to date
     * after: its branches and tags only. One at a time per copy; a second waits for the first.
     */
    readonly refreshCopy: (input: {
      readonly repository: string;
      /** The project's id: two projects never share a copy, whatever their folders' names. */
      readonly projectId: string;
      /** How long one send may take; 15 minutes unless a trial says otherwise. */
      readonly timeout?: Duration.Input;
    }) => Effect.Effect<BotCopy, BotAccountError>;
    /** A task's worktree of the bots' copy, on a new branch from `base`: the owner's branch, or a commit's hash. */
    readonly addWorktree: (input: {
      readonly copy: string;
      readonly path: string;
      readonly branch: string;
      readonly base: string;
    }) => Effect.Effect<void, BotAccountError>;
    /** Takes away a task's worktree that no agent worked in, and the branch it is on. */
    readonly removeWorktree: (input: {
      readonly copy: string;
      readonly path: string;
    }) => Effect.Effect<void, BotAccountError>;
    /** The commit `ref` names in a bots' copy or one of its worktrees, asked as the bots. */
    readonly commitOf: (input: {
      readonly folder: string;
      readonly ref: string;
    }) => Effect.Effect<Option.Option<string>, BotAccountError>;
    /** A file a bot's thread names, read as the bots' account, at most `maxBytes`. */
    readonly read: (
      threadId: string,
      path: string,
      maxBytes: number,
    ) => Effect.Effect<string, BotAccountError>;
    /** Fails unless the bots' account can read this file, whatever its size and what it holds. */
    readonly assertReadable: (
      threadId: string,
      path: string,
    ) => Effect.Effect<void, BotAccountError>;
  }
>()("yunoo/protect/BotAccount") {}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// Flags whose values Claude Code also reads from files, and how many each takes: they can hold
// the user's secrets.
const FILE_FLAGS = new Map([
  ["--settings", "one"],
  ["--mcp-config", "many"],
]);

/**
 * A bot's agent arguments with the inline values of FILE_FLAGS (`--flag {…}`, `--flag={…}`, or
 * each of `--mcp-config`'s values) taken out, for files only the bots' account reads: a command
 * line shows to every account and goes to sudo's log. Undefined when they outnumber the slots.
 */
export const valuesAsFiles = (args: ReadonlyArray<string>, unit: string) => {
  const files: Array<string> = [];
  const asFile = (value: string) => {
    files.push(value);
    return `${BOT_FILE_ARG}${unit}:${files.length}`;
  };
  const inline = (value: string) => value.trimStart().startsWith("{");
  let taking: string | undefined;
  const out = args.map((arg) => {
    const joined = /^(--[a-z-]+)=(.*)$/s.exec(arg);
    if (joined !== null) {
      taking = undefined;
      return FILE_FLAGS.has(joined[1]!) && inline(joined[2]!)
        ? `${joined[1]}=${asFile(joined[2]!)}`
        : arg;
    }
    if (arg.startsWith("-")) {
      taking = FILE_FLAGS.has(arg) ? arg : undefined;
      return arg;
    }
    const flag = taking;
    if (FILE_FLAGS.get(flag ?? "") !== "many") taking = undefined;
    return flag !== undefined && inline(arg) ? asFile(arg) : arg;
  });
  return files.length > BOT_FILE_SLOTS ? undefined : { args: out, files };
};

/**
 * Where a repository pushes, without any user name or token: it goes to the bots' copy, which
 * every bot reads. An address in scp form (`git@host:path`) names no secret and stays.
 */
export const withoutCredentials = (url: string) => {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return url;
  try {
    const parsed = new URL(url);
    // An ssh user (git@) is who to connect as, not a secret.
    if (!parsed.protocol.includes("ssh")) parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "";
  }
};
export const isSha = (value: string) => /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(value);
/** A project's copy: keyed by its id, so two projects never share one. */
export interface BotCopy {
  readonly path: string;
  /** A copy that couldn't be brought up to date was made again; this one, set aside, keeps work. */
  readonly keptAside?: string;
  /** Made by this send: Yunoo had sent it nothing before. */
  readonly made: boolean;
  /** The push address lost a user name, password or parameters on its way to the copy. */
  readonly addressCleaned: boolean;
}

/** Why a protected bot's thread opened in a folder of the owner's doesn't start. */
export const ownersFolderRefusal = (folder?: string) =>
  folder === undefined
    ? "With protection, a bot works only in its own copy of the project. This thread has no folder of the bots': the bot didn't start."
    : `With protection, a bot works only in its own copy of the project. This thread is open in your folder ${folder}: the bot didn't start.`;

export const copyPath = (projectId: string) =>
  `${BOTS_WORK}/${projectId.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 48)}-${NodeCrypto.createHash("sha256").update(projectId).digest("hex").slice(0, 12)}.git`;

/** Where the copy's tasks have their worktrees, one folder per thread. */
export const tasksFolder = (copy: string) => `${copy.replace(/\.git$/, "")}-tasks`;

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
/** What the spawn writes on BOT_INPUT_FD for the launch script: the variables, then the files. */
export const botInput = (
  env: Readonly<Record<string, string>>,
  files: ReadonlyArray<string> = [],
  cwd?: string,
) =>
  [
    ...Object.entries(env).map(([name, value]) => `yunoo_env_${name}=${shellQuote(value)}`),
    ...files.map((value, index) => `yunoo_file_${index + 1}=${shellQuote(value)}`),
    ...(cwd === undefined ? [] : [`yunoo_cwd=${shellQuote(cwd)}`]),
    "",
  ].join("\n");
/**
 * Where a bot's agent starts from: the owner can't enter a folder of the bots', so the spawn
 * starts at `/` and the launch goes there as them (`cwd` for botInput).
 */
export const botSpawnCwd = (cwd: string | undefined) =>
  cwd !== undefined && inBotsHome(cwd) ? { spawn: "/", cwd } : { spawn: cwd, cwd: undefined };
const PASSED_AS_IS = new Set(["LANG", "LANGUAGE", "TERM", "COLORTERM", "TZ", "NO_COLOR"]);

/** Whether the machine has the bots' account, whichever server it was made for. */
export const botsAccountExists = (runner: ProcessRunner.ProcessRunner["Service"]) =>
  runner
    .run({
      ...(onWindows
        ? { command: "net.exe", args: ["user", BOTS_ACCOUNT] }
        : { command: "id", args: ["-u", BOTS_ACCOUNT] }),
      timeout: "10 seconds",
    })
    .pipe(
      Effect.map((result) => result.code === 0),
      Effect.orElseSucceed(() => false),
    );

/** What `yunoo protect` noted for the server whose state is in `stateDir`; none while it is off. */
export const readProtectState = Effect.fn("BotAccount.readProtectState")(function* (
  stateDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.readFileString(path.join(stateDir, PROTECT_FILE)).pipe(
    Effect.flatMap(decodeProtectState),
    Effect.asSome,
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound"
          ? Effect.succeedNone
          : Effect.fail(
              new BotAccountError({
                reason: `The protection state can't be read: ${error.message}`,
              }),
            ),
      SchemaError: () =>
        Effect.fail(new BotAccountError({ reason: "The protection state does not read." })),
    }),
  );
});

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const hostEnvironment = yield* HostProcess.Environment;
  const { stateDir, botsDir } = yield* ServerConfig.ServerConfig;
  // Runs of this server only: another server on the machine may use the same account.
  const prefix = `yunoo-bot-${NodeCrypto.createHash("sha256").update(stateDir).digest("hex").slice(0, 12)}-`;

  const readState = readProtectState(stateDir).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const asAccount = (state: ProtectState, script: string, args: ReadonlyArray<string>) =>
    runner
      .run({ ...asBots(state.account, script, args), timeout: "30 seconds" })
      .pipe(Effect.option);

  // A server that stopped without its runs leaves them to the next one, which kills them first.
  // Only this server holds its state folder (ServerOwnership), so the runs it names are its own.
  if (holdsProtection(platform)) {
    const state = yield* readState.pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isNone(state) && (yield* botsAccountExists(runner))) {
      yield* Effect.logWarning(
        `The account ${BOTS_ACCOUNT} exists, but protection is off for this server: its bots run as you. Run \`yunoo protect status\`.`,
        { stateDir },
      );
    }
    if (Option.isSome(state)) {
      yield* asAccount(state.value, BOT_STOP_SCRIPT, [
        prefix,
        state.value.systemd ? "systemd" : "plain",
      ]);
      // No turn runs yet: what earlier ones were given goes, and comes back as bots work.
      yield* Effect.gen(function* () {
        const root = givenServerRoot(stateDir);
        for (const name of yield* fs.readDirectory(root)) {
          if (name !== BOTS_DIR_NOTE) yield* fs.remove(path.join(root, name), { recursive: true });
        }
      }).pipe(
        Effect.catch((cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.void
            : Effect.logWarning("Could not clear what protected bots were given.", { cause }),
        ),
      );
    }
  }

  // Each live session's account, the bots' or the owner's, and each thread's current session.
  const accountBySession = new Map<string, ProtectState | "owner">();
  const sessionByThread = new Map<string, string>();
  const accountOf = (threadId: string) => {
    const session = sessionByThread.get(threadId);
    return session === undefined ? undefined : accountBySession.get(session);
  };
  const botsState = (threadId: string) => {
    const account = accountOf(threadId);
    return account === undefined || account === "owner" ? undefined : account;
  };
  const settle = (threadId: string, session: string, account: ProtectState | "owner") => {
    accountBySession.set(session, account);
    sessionByThread.set(threadId, session);
  };
  const runs = new Map<string, ProtectState>();
  const runByThread = new Map<string, string>();
  // The runs each session started, so a session's end never reaches another session's runs.
  const runsBySession = new Map<string, Set<string>>();

  const stop = Effect.fn("BotAccount.stop")(function* (unit: string) {
    const state = runs.get(unit);
    if (state === undefined) return false;
    runs.delete(unit);
    const stopped = yield* asAccount(state, BOT_STOP_SCRIPT, [
      unit,
      state.systemd ? "systemd" : "plain",
    ]);
    if (Option.isNone(stopped) || stopped.value.code !== 0) {
      yield* Effect.logWarning("Could not stop a bot's run under the bots' account", { unit });
    }
    return true;
  });

  const copyLocks = yield* KeyedLock.make<string>();
  const bringCopy = Effect.fn("BotAccount.bringCopy")(function* (
    repository: string,
    copy: string,
    timeout: Duration.Input,
  ): Effect.fn.Return<BotCopy, BotAccountError> {
    const state = yield* readState;
    if (Option.isNone(state)) {
      return yield* new BotAccountError({ reason: "Protection is off." });
    }
    const failed = (why: string) =>
      new BotAccountError({ reason: `The bots' copy of ${repository} ${why}.` });
    // Read as the owner, so from a folder of the owner's, and the same one all along.
    const from = yield* ownersFolder(repository).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    if (Option.isNone(from)) {
      return yield* failed("can't be made: that folder is already the bots'");
    }
    const refusal = yield* refusesGit(from.value).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    if (refusal !== undefined) return yield* new BotAccountError({ reason: refusal });
    const run = `${prefix}copy-${NodeCrypto.createHash("sha256").update(copy).digest("hex").slice(0, 12)}`;
    const asOwner = (args: ReadonlyArray<string>, stdin?: string) =>
      runner
        .run({
          command: "git",
          args: ["-C", from.value, ...args],
          timeout: "1 minute",
          ...(stdin === undefined ? {} : { stdin }),
        })
        .pipe(Effect.option);
    // The owner's branches and tags, and where the copy pushes, without any credential in it.
    const refs = yield* asOwner([
      "for-each-ref",
      "--format=%(objectname) %(refname)",
      "refs/heads/",
      "refs/tags/",
    ]);
    if (Option.isNone(refs) || refs.value.code !== 0) {
      return yield* failed("could not read the owner's branches");
    }
    // A partial clone lacks objects the copy needs; it would fail halfway.
    const partial = yield* asOwner(["config", "--get", "extensions.partialClone"]);
    if (Option.isSome(partial) && partial.value.code === 0) {
      return yield* failed(
        "can't be made from a partial clone: fetch its missing objects first (git fetch --refetch)",
      );
    }
    const origin = yield* asOwner(["remote", "get-url", "origin"]);
    const pushTo =
      Option.isSome(origin) && origin.value.code === 0 ? origin.value.stdout.trim() : "";
    const pushToSafe = withoutCredentials(pushTo);
    if (pushToSafe !== pushTo && pushTo !== "") {
      yield* Effect.logWarning(
        "A push address held a credential or parameters; the bots' copy gets it without them.",
        { repository },
      );
    }
    const tips = refs.value.stdout
      .split("\n")
      .map((line) => line.split(" ")[0] ?? "")
      .filter(isSha);
    // What Yunoo sent last, never what the copy says: only objects the owner still has count.
    const sentFile = path.join(stateDir, "bot-copies", `${path.basename(copy)}.sent`);
    const sent = yield* fs.readFileString(sentFile).pipe(
      Effect.map((text) => text.split("\n").filter(isSha)),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
    const present =
      sent.length === 0
        ? []
        : yield* asOwner(["cat-file", "--batch-check=%(objectname)"], sent.join("\n") + "\n").pipe(
            Effect.map((result) =>
              Option.isSome(result)
                ? result.value.stdout.split("\n").filter((line) => isSha(line.trim()))
                : [],
            ),
          );
    const input = `yunoo_refs=${shellQuote(refs.value.stdout.trim())}\nyunoo_origin=${shellQuote(pushToSafe)}\n`;
    const send = (known: ReadonlyArray<string>) =>
      Effect.scoped(
        Effect.gen(function* () {
          const revisions = [...tips, ...known.map((sha) => `^${sha}`)].join("\n") + "\n";
          const pack = ChildProcess.make(
            "git",
            [
              "-C",
              from.value,
              "pack-objects",
              "--stdout",
              "--revs",
              "--thin",
              "--delta-base-offset",
              "-q",
            ],
            {
              stdin: Stream.make(new TextEncoder().encode(revisions)),
              detached: false,
              forceKillAfter: "2 seconds",
            },
          );
          const receiver = asBots(state.value.account, BOT_COPY_SCRIPT, [copy], {
            input: true,
            run,
          });
          const receive = ChildProcess.make(receiver.command, receiver.args, {
            additionalFds: {
              [`fd${BOT_INPUT_FD}` as const]: {
                type: "input" as const,
                stream: Stream.make(new TextEncoder().encode(input)),
              },
            },
            detached: false,
            // sudo waits for the bots' side, which may never end: it is stopped by name after.
            forceKillAfter: "2 seconds",
          });
          const handle = yield* spawner.spawn(pack.pipe(ChildProcess.pipeTo(receive)));
          return yield* handle.exitCode;
        }),
      ).pipe(
        Effect.map((code) => (code === 0 ? "done" : "failed")),
        Effect.orElseSucceed(() => "failed" as const),
        // A send past its time ends with its processes, the bots' ones by name, and isn't retried.
        Effect.timeoutOption(timeout),
        Effect.map(Option.getOrElse(() => "timed out" as const)),
      );
    const tooLong = Effect.fnUntraced(function* () {
      const stopped = yield* asAccount(state.value, BOT_STOP_SCRIPT, [
        run,
        state.value.systemd ? "systemd" : "plain",
      ]);
      if (Option.isNone(stopped) || stopped.value.code !== 0) {
        yield* Effect.logWarning("Could not stop a send to the bots' copy.", { copy });
      }
      return yield* failed("took too long to bring up to date");
    });
    let outcome = yield* send(present);
    if (outcome === "timed out") return yield* tooLong();
    // A copy that lost what Yunoo sent before (damaged, refs removed) gets everything once.
    if (outcome === "failed" && present.length > 0) outcome = yield* send([]);
    if (outcome === "timed out") return yield* tooLong();
    // Still failing: the copy is set aside, erased only when proven empty, and made again.
    let keptAside: string | undefined;
    if (outcome === "failed") {
      const stamp = DateTime.formatIso(yield* DateTime.now).replace(/[:.]/g, "-");
      const aside = yield* asAccount(state.value, BOT_ASIDE_SCRIPT, [copy, stamp]);
      if (Option.isNone(aside) || aside.value.code !== 0) {
        const pattern = `${copy.replace(/\.git$/, "")}-aside-*.git`;
        return yield* failed(
          Option.isSome(aside) && aside.value.code === 3
            ? `can't be brought up to date, and ${BOT_ASIDES_MAX} earlier copies set aside still wait. See them with: sudo -u ${state.value.account} sh -c 'du -sh ${pattern}'. Erase them with: sudo -u ${state.value.account} sh -c 'rm -rf ${pattern}'`
            : "can't be brought up to date, nor set aside",
        );
      }
      keptAside = /^kept=(.+)$/m.exec(aside.value.stdout)?.[1];
      if (keptAside !== undefined) {
        yield* Effect.logWarning(
          "The bots' copy was made again; the old one is kept, as it may hold unpushed work.",
          { keptAside },
        );
      }
      outcome = yield* send([]);
      if (outcome === "timed out") return yield* tooLong();
      if (outcome === "failed") return yield* failed("could not be made again");
    }
    yield* fs.makeDirectory(path.dirname(sentFile), { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(sentFile, `${tips.join("\n")}\n`)),
      // The next update then sends everything once: slower, never wrong.
      Effect.catch((cause) =>
        Effect.logWarning("Could not note what was sent to the bots' copy.", { sentFile, cause }),
      ),
    );
    const made = sent.length === 0 || keptAside !== undefined;
    const addressCleaned = pushToSafe !== pushTo && pushTo !== "";
    return keptAside === undefined
      ? { path: copy, made, addressCleaned }
      : { path: copy, keptAside, made, addressCleaned };
  });

  const failedFiles = (what: string) => (error: { readonly message: string }) =>
    new BotAccountError({ reason: `${what}: ${error.message}` });
  const givenByThread = new Map<string, ReadonlySet<string>>();
  const giveLocks = yield* KeyedLock.make<string>();
  const giveAll = Effect.fn("BotAccount.giveAll")(
    function* (threadId: string, { botId, given }: ProviderAdapterV2BotFolders) {
      // Turned off since the turn was planned.
      if (Option.isNone(yield* readState)) {
        return yield* new BotAccountError({
          reason: "Protection was just turned off. Send the message again.",
        });
      }
      if (!(yield* fs.exists(BOTS_GIVEN))) {
        return yield* new BotAccountError({
          reason: `Protection was turned on by an earlier Yunoo, and ${BOTS_GIVEN} is missing. Run \`yunoo protect\` again.`,
        });
      }
      const root = givenServerRoot(stateDir);
      yield* fs.makeDirectory(root, { recursive: true });
      yield* fs.chmod(root, 0o755);
      // Where turning protection off brings the bots' chats back to.
      yield* fs.writeFileString(path.join(root, BOTS_DIR_NOTE), `${botsDir}\n`);
      yield* give(given).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
      givenByThread.set(threadId, new Set(given.map(({ to }) => to)));
      // A skill taken from the bot goes once no live thread of its was told about it.
      const used = new Set<string>();
      for (const [thread, paths] of givenByThread) {
        if (thread !== threadId && !sessionByThread.has(thread)) givenByThread.delete(thread);
        else for (const to of paths) used.add(to);
      }
      for (const kind of ["skills", "shared"]) {
        const dir = path.join(givenRoot(stateDir, botId), kind);
        for (const name of yield* fs
          .readDirectory(dir)
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))) {
          const at = path.join(dir, name);
          if (!used.has(at)) yield* fs.remove(at, { recursive: true, force: true });
        }
      }
    },
    Effect.catchTags({
      PlatformError: (error) =>
        Effect.fail(failedFiles("What this bot reads could not be made ready")(error)),
    }),
  );
  /** The bots' folder of a main chat, filled from the owner's the first time of an activation. */
  const bringChat = Effect.fn("BotAccount.bringChat")(function* ({
    from,
    to,
  }: NonNullable<ProviderAdapterV2BotFolders["chat"]>) {
    const state = yield* readState;
    if (Option.isNone(state)) return;
    const { since, account, systemd } = state.value;
    const looked = yield* asAccount(state.value, BOT_CHAT_SCRIPT, [to, since, ""]);
    if (Option.isSome(looked) && looked.value.code === 0) return;
    const failed = (why: string) =>
      new BotAccountError({ reason: `This bot's chat folder ${from} ${why}.` });
    if (Option.isNone(looked) || looked.value.code !== 3) {
      return yield* failed(`could not be looked for as ${account}`);
    }
    // The bot's own folder and nothing a link leads to.
    const real = yield* Effect.all([fs.realPath(from), fs.realPath(path.dirname(from))]).pipe(
      Effect.mapError(failedFiles(`This bot's chat folder ${from} can't be read`)),
    );
    if (real[0] !== path.join(real[1], path.basename(from))) {
      return yield* failed("is a link to another folder: under protection it must be a folder");
    }
    const run = `${prefix}chat-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const stamp = DateTime.formatIso(yield* DateTime.now).replace(/[-:]|\.\d+/g, "");
    const sent = yield* Effect.scoped(
      Effect.gen(function* () {
        const archive = yield* fs.makeTempFileScoped({ directory: stateDir, prefix: "bot-chat-" });
        const packed = yield* runner.run({
          command: "tar",
          args: [...TAR_FILES_ALONE, "-cf", archive, "-C", real[0], "."],
          timeout: "10 minutes",
        });
        // 1: a file changed as it was read, and the archive holds it as it was then.
        if (packed.code !== 0 && packed.code !== 1) return false;
        const receiver = asBots(account, BOT_CHAT_SCRIPT, [to, since, stamp], { run });
        const handle = yield* spawner.spawn(
          ChildProcess.make(receiver.command, receiver.args, {
            stdin: fs.stream(archive),
            detached: false,
            forceKillAfter: "2 seconds",
          }),
        );
        return (yield* handle.exitCode) === 0;
      }),
    ).pipe(
      Effect.orElseSucceed(() => false),
      Effect.timeoutOption("15 minutes"),
    );
    if (Option.isNone(sent)) {
      yield* asAccount(state.value, BOT_STOP_SCRIPT, [run, systemd ? "systemd" : "plain"]);
    }
    if (!Option.getOrElse(sent, () => false)) {
      return yield* failed("could not be brought to the bots' account");
    }
  });

  const signIns = yield* makeSignIns(
    stateDir,
    readState.pipe(
      Effect.map((state) => (Option.isSome(state) ? state.value.account : undefined)),
      Effect.orElseSucceed(() => undefined),
    ),
  );
  const checkSignIn = Effect.fn("BotAccount.checkSignIn")(function* (driver: string) {
    const refusal = yield* signIns.refusal(agentOf(driver));
    if (refusal === undefined) return;
    return yield* new BotAccountError({ reason: refusal.message, code: refusal.code });
  });

  /** The first bytes of a regular file, read as the bots' account. */
  const readNamed = Effect.fn("BotAccount.readNamed")(function* (
    threadId: string,
    file: string,
    bytes: number,
  ) {
    const state = botsState(threadId);
    if (state === undefined) {
      return yield* new BotAccountError({
        reason: "This thread doesn't run as the bots' account.",
      });
    }
    const result = yield* runner
      .run({
        ...asBots(state.account, BOT_READ_NAMED_SCRIPT, [file, String(bytes)]),
        timeout: "30 seconds",
        maxOutputBytes: bytes,
        outputMode: "truncate",
      })
      .pipe(Effect.option);
    if (Option.isSome(result) && Number(result.value.code) === 4) {
      return yield* new BotAccountError({
        reason: `${file} is among the hidden files ${state.account} keeps to itself in its home. Write the file in the thread's folder.`,
      });
    }
    if (Option.isNone(result) || result.value.code !== 0) {
      return yield* new BotAccountError({
        reason: `${file} isn't a file ${state.account} can read.`,
      });
    }
    return result.value;
  });

  return BotAccount.of({
    runPrefix: Effect.succeed(prefix),
    signIns: Effect.succeed(signIns),
    checkSignIn,
    ready: Effect.fn("BotAccount.ready")(function* (threadId, folders) {
      yield* giveLocks.withLock(folders.botId, giveAll(threadId, folders));
      const { chat } = folders;
      if (chat !== undefined) yield* copyLocks.withLock(chat.to, bringChat(chat));
    }),
    // The thread keeps its account until the new one is known, never unprotected in between.
    prepare: Effect.fn("BotAccount.prepare")(function* ({
      threadId,
      providerSessionId,
      botThread,
      driver,
      instance,
      cwd,
    }) {
      const state = !botThread || !holdsProtection(platform) ? Option.none() : yield* readState;
      if (Option.isNone(state)) {
        // An agent of the owner's obeys the instructions and settings of the folder it starts in.
        const owners =
          cwd == null || !holdsProtection(platform)
            ? Option.some(cwd)
            : yield* ownersFolder(cwd).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
                Effect.provideService(Path.Path, path),
              );
        if (Option.isNone(owners)) {
          return yield* new BotAccountError({
            reason: `This thread is open in ${cwd}, a folder of the protected bots, and would run under your account: its agent didn't start. Start a new thread in the project.`,
          });
        }
        settle(threadId, providerSessionId, "owner");
        return;
      }
      if (!runsProtected(driver)) {
        return yield* new BotAccountError({
          reason:
            "Protection is on: bots run under their own account on Claude Code and Codex only, for now.",
          code: BOT_CANNOT_START_ERROR_CODE,
        });
      }
      const blocked = instance === undefined ? undefined : blockedInstance(instance);
      if (blocked !== undefined) {
        return yield* new BotAccountError({
          reason: `Protection is on and this bot can't start: ${blockedText(blocked)}. Choose another provider for it, or take that setting out of Providers.`,
          code: BOT_CANNOT_START_ERROR_CODE,
        });
      }
      // The owner's folders are closed to the bots: a bot's thread opened in one, or in none (its
      // agent would start where the server did), can't work there.
      if (
        cwd == null ||
        !(yield* opensBotsFolder({ command: "git", args: [], cwd }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        ))
      ) {
        return yield* new BotAccountError({
          reason: ownersFolderRefusal(cwd ?? undefined),
          ownersFolder: cwd ?? null,
        });
      }
      const check = yield* runner
        .run({
          // As a launch does: a rule from an earlier Yunoo may not let it keep its descriptor.
          ...asBots(state.value.account, '[ -x "$1" ] || exit 3', [botsProgram(driver)], {
            input: true,
          }),
          timeout: "10 seconds",
        })
        .pipe(Effect.option);
      if (Option.isSome(check) && check.value.code === 3) {
        return yield* new BotAccountError({
          reason:
            "Protection is on, but the bots' own Claude Code or Codex is missing, as when an earlier Yunoo turned it on. Run `yunoo protect` again.",
          code: BOT_CANNOT_START_ERROR_CODE,
        });
      }
      if (Option.isNone(check) || check.value.code !== 0) {
        return yield* new BotAccountError({
          reason: `Protection is on, but this bot's task can't start as ${state.value.account}. Run \`yunoo protect status\`.`,
        });
      }
      yield* checkSignIn(driver);
      settle(threadId, providerSessionId, state.value);
      // Files a run left without a process (a crash, a killed agent) go now, not at the restart.
      yield* asAccount(state.value, BOT_STOP_SCRIPT, [
        `${prefix}none-`,
        state.value.systemd ? "systemd" : "plain",
      ]).pipe(Effect.forkDetach);
    }),
    bound: (threadId) => botsState(threadId) !== undefined,
    runsAsOwner: (threadId) => accountOf(threadId) === "owner",
    release: (session, threadId) => {
      for (const [thread, current] of sessionByThread) {
        if (current === session && (threadId === undefined || thread === threadId)) {
          sessionByThread.delete(thread);
        }
      }
      if (threadId === undefined) {
        accountBySession.delete(session);
        runsBySession.delete(session);
      }
    },
    isOn: readState.pipe(
      Effect.map(Option.isSome),
      Effect.orElseSucceed(() => true),
    ),
    launch: ({ threadId, name, args, env, given, shared }) => {
      const state = threadId === undefined ? undefined : botsState(threadId);
      if (state === undefined || threadId === undefined || !isBotsAgent(name)) return undefined;
      const unit = `${prefix}${name}-${NodeCrypto.randomUUID().slice(0, 8)}.scope`;
      runs.set(unit, state);
      if (shared === true) runByThread.delete(threadId);
      else runByThread.set(threadId, unit);
      const session = sessionByThread.get(threadId);
      if (session !== undefined) {
        runsBySession.set(session, new Set([...(runsBySession.get(session) ?? []), unit]));
      }
      const source = env ?? hostEnvironment;
      // The variables Yunoo set or changed for the agent, and locale and terminal ones; their
      // values go on a descriptor, never in arguments. The agent gets nothing else.
      const chosen = Object.fromEntries(
        Object.entries(env ?? {}).flatMap(([name, value]) =>
          value !== undefined &&
          ENV_NAME.test(name) &&
          !KEPT_FROM_BOTS_ACCOUNT.has(onWindows ? name.toUpperCase() : name) &&
          !isSignInVariable(name) &&
          (PASSED_AS_IS.has(name) ||
            name.startsWith("LC_") ||
            value !== hostEnvironment[name] ||
            given?.includes(name) === true)
            ? [[name, value]]
            : [],
        ),
      );
      // Yunoo updates the bots' agents: they can't write where theirs are.
      if (name === "claude") chosen.DISABLE_AUTOUPDATER = "1";
      return {
        ...asBots(
          state.account,
          BOT_LAUNCH_SCRIPT,
          [
            unit,
            state.systemd ? "systemd" : "plain",
            source.PATH ?? BOTS_PATH,
            Object.keys(chosen).join(" "),
            agentProgram(name),
            ...args,
          ],
          // Known by its starter too on macOS, which may hide what the launch marks it with, and on
          // Windows, whose service holds each run by its name.
          { input: true, ...(onMac || onWindows ? { run: unit } : {}) },
        ),
        unit,
        env: chosen,
      };
    },
    stop,
    refreshCopy: Effect.fn("BotAccount.refreshCopy")(function* ({
      repository,
      projectId,
      timeout = "15 minutes",
    }) {
      const copy = copyPath(projectId);
      return yield* copyLocks.withLock(copy, bringCopy(repository, copy, timeout));
    }),
    addWorktree: Effect.fn("BotAccount.addWorktree")(function* ({ copy, path: at, branch, base }) {
      const state = yield* readState;
      if (Option.isNone(state)) {
        return yield* new BotAccountError({ reason: "Protection is off." });
      }
      const added = yield* asAccount(state.value, BOT_WORKTREE_SCRIPT, [copy, at, branch, base]);
      if (Option.isNone(added) || added.value.code !== 0) {
        return yield* new BotAccountError({
          reason:
            Option.isSome(added) && Number(added.value.code) === 3
              ? `The bots already have a branch "${branch}" in their copy.`
              : `The bots' worktree at ${at} could not be made.`,
        });
      }
    }),
    removeWorktree: Effect.fn("BotAccount.removeWorktree")(function* ({ copy, path: at }) {
      const state = yield* readState;
      if (Option.isNone(state)) {
        return yield* new BotAccountError({ reason: "Protection is off." });
      }
      const removed = yield* asAccount(state.value, BOT_WORKTREE_REMOVE_SCRIPT, [copy, at]);
      if (Option.isNone(removed) || removed.value.code !== 0) {
        return yield* new BotAccountError({
          reason: `The bots' worktree at ${at} could not be removed.`,
        });
      }
    }),
    commitOf: Effect.fn("BotAccount.commitOf")(function* ({ folder, ref }) {
      const state = yield* readState;
      if (Option.isNone(state)) {
        return yield* new BotAccountError({ reason: "Protection is off." });
      }
      const found = yield* asAccount(state.value, BOT_COMMIT_SCRIPT, [folder, ref]);
      if (Option.isNone(found) || found.value.code !== 0) {
        return yield* new BotAccountError({ reason: `${folder} could not be read.` });
      }
      return Option.liftPredicate(isSha)(found.value.stdout.trim());
    }),
    read: Effect.fn("BotAccount.read")(function* (threadId, file, maxBytes) {
      // Read no further than one byte past the limit.
      const { stdout, stdoutTruncated, stdoutInvalidUtf8 } = yield* readNamed(
        threadId,
        file,
        maxBytes + 1,
      );
      if (stdoutTruncated || Buffer.byteLength(stdout) > maxBytes) {
        return yield* new BotAccountError({ reason: `${file} is larger than ${maxBytes} bytes.` });
      }
      if (stdoutInvalidUtf8) {
        return yield* new BotAccountError({ reason: `${file} isn't UTF-8 text.` });
      }
      return stdout;
    }),
    assertReadable: Effect.fn("BotAccount.assertReadable")(function* (threadId, file) {
      yield* readNamed(threadId, file, 1);
    }),
    killSession: Effect.fn("BotAccount.killSession")(function* (session) {
      const units = runsBySession.get(session) ?? new Set<string>();
      runsBySession.delete(session);
      for (const unit of units) yield* stop(unit);
    }),
    kill: Effect.fn("BotAccount.kill")(function* (threadId) {
      const unit = runByThread.get(threadId);
      if (unit === undefined) return false;
      runByThread.delete(threadId);
      return yield* stop(unit);
    }),
  });
});

export const layer = Layer.effect(BotAccount, make);
