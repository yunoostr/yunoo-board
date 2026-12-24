// @effect-diagnostics nodeBuiltinImport:off -- run names come from a hash and a random id.
import * as NodeCrypto from "node:crypto";

import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  BOT_FILE_ARG,
  BOT_FILE_SLOTS,
  BOT_INPUT_FD,
  BOT_LAUNCH_SCRIPT,
  BOT_COPY_SCRIPT,
  BOT_STOP_SCRIPT,
  BOT_WORKTREE_SCRIPT,
  BOTS_ACCOUNT,
  BOTS_INBOX,
  BOTS_WORK,
} from "./scripts.ts";

/** In the server's state folder: present while protection is on. */
export const PROTECT_FILE = "protect.json";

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

/** Agents that switch account; anything else (terminals, the browser) stays the owner's. */
const BOT_AGENTS = new Set(["claude", "codex"]);
const BOT_DRIVERS = new Set(["claudeAgent", "codex"]);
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
]);

export class BotAccountError extends Schema.TaggedError<BotAccountError>()("BotAccountError", {
  reason: Schema.String,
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
      readonly botThread: boolean;
      readonly driver: string;
    }) => Effect.Effect<void, BotAccountError>;
    /** Whether the thread's agent must start under the bots' account. */
    readonly bound: (threadId: string) => boolean;
    /** Whether the thread's live session runs under the owner's account. */
    readonly runsAsOwner: (threadId: string) => boolean;
    /** After the thread's session has closed: it has no account until its next session. */
    readonly release: (threadId: string) => void;
    /** Whether protection is on for this server now. */
    readonly isOn: Effect.Effect<boolean>;
    /** The agent's launch under the bots' account, or undefined when it runs as the owner. */
    readonly launch: (input: {
      readonly threadId: string | undefined;
      readonly name: string;
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      readonly env: NodeJS.ProcessEnv | undefined;
    }) => BotLaunch | undefined;
    /** Kills what is left of a run under the bots' account. False for a run that is not one. */
    readonly stop: (unit: string) => Effect.Effect<boolean>;
    /** Kills the thread's run under the bots' account. False when it has none. */
    readonly kill: (threadId: string) => Effect.Effect<boolean>;
    /**
     * The bots' copy of a repository of the owner's, made the first time and brought up to date
     * after: its branches and tags only, handed over as a bundle. Returns the copy's path.
     */
    readonly refreshCopy: (input: {
      readonly repository: string;
      readonly name: string;
    }) => Effect.Effect<string, BotAccountError>;
    /** A task's worktree of the bots' copy, on a new branch from the owner's `base`. */
    readonly addWorktree: (input: {
      readonly copy: string;
      readonly path: string;
      readonly branch: string;
      readonly base: string;
    }) => Effect.Effect<void, BotAccountError>;
    /** A file a bot's thread names, read as the bots' account, at most `maxBytes`. */
    readonly read: (
      threadId: string,
      path: string,
      maxBytes: number,
    ) => Effect.Effect<string, BotAccountError>;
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

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
/** What the spawn writes on BOT_INPUT_FD for the launch script: the variables, then the files. */
export const botInput = (
  env: Readonly<Record<string, string>>,
  files: ReadonlyArray<string> = [],
) =>
  [
    ...Object.entries(env).map(([name, value]) => `yunoo_env_${name}=${shellQuote(value)}`),
    ...files.map((value, index) => `yunoo_file_${index + 1}=${shellQuote(value)}`),
    "",
  ].join("\n");
const PASSED_AS_IS = new Set(["LANG", "LANGUAGE", "TERM", "COLORTERM", "TZ", "NO_COLOR"]);

/** Whether the machine has the bots' account, whichever server it was made for. */
export const botsAccountExists = (runner: ProcessRunner.ProcessRunner["Service"]) =>
  runner.run({ command: "id", args: ["-u", BOTS_ACCOUNT], timeout: "10 seconds" }).pipe(
    Effect.map((result) => result.code === 0),
    Effect.orElseSucceed(() => false),
  );

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const hostEnvironment = yield* HostProcess.Environment;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  // Runs of this server only: another server on the machine may use the same account.
  const prefix = `yunoo-bot-${NodeCrypto.createHash("sha256").update(stateDir).digest("hex").slice(0, 12)}-`;

  const readState = fs.readFileString(path.join(stateDir, PROTECT_FILE)).pipe(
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

  const asAccount = (state: ProtectState, script: string, args: ReadonlyArray<string>) =>
    runner
      .run({
        command: "sudo",
        args: [
          "-n",
          "-H",
          "-u",
          state.account,
          "--",
          "/bin/sh",
          "-c",
          script,
          "yunoo-bot",
          ...args,
        ],
        timeout: "30 seconds",
      })
      .pipe(Effect.option);

  // A server that stopped without its runs leaves them to the next one, which kills them first.
  // Only this server holds its state folder (ServerOwnership), so the runs it names are its own.
  if (platform === "linux") {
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
    }
  }

  // Each thread with a live session: the bots' account it runs under, or the owner's.
  const accountByThread = new Map<string, ProtectState | "owner">();
  const botsState = (threadId: string) => {
    const account = accountByThread.get(threadId);
    return account === undefined || account === "owner" ? undefined : account;
  };
  const runs = new Map<string, ProtectState>();
  const runByThread = new Map<string, string>();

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

  return BotAccount.of({
    // The thread keeps its account until the new one is known, never unprotected in between.
    prepare: Effect.fn("BotAccount.prepare")(function* ({ threadId, botThread, driver }) {
      const state = !botThread || platform !== "linux" ? Option.none() : yield* readState;
      if (Option.isNone(state)) {
        accountByThread.set(threadId, "owner");
        return;
      }
      if (!BOT_DRIVERS.has(driver)) {
        return yield* new BotAccountError({
          reason:
            "Protection is on: bots run under their own account on Claude Code and Codex only, for now.",
        });
      }
      const check = yield* runner
        .run({
          command: "sudo",
          // As a launch does: a rule from an earlier Yunoo may not let it keep its descriptor.
          args: [
            "-n",
            "-C",
            String(BOT_INPUT_FD + 1),
            "-u",
            state.value.account,
            "--",
            "/bin/true",
          ],
          timeout: "10 seconds",
        })
        .pipe(Effect.option);
      if (Option.isNone(check) || check.value.code !== 0) {
        return yield* new BotAccountError({
          reason: `Protection is on, but this bot's task can't start as ${state.value.account}. Run \`yunoo protect status\`.`,
        });
      }
      accountByThread.set(threadId, state.value);
      // Files a run left without a process (a crash, a killed agent) go now, not at the restart.
      yield* asAccount(state.value, BOT_STOP_SCRIPT, [
        `${prefix}none-`,
        state.value.systemd ? "systemd" : "plain",
      ]).pipe(Effect.forkDetach);
    }),
    bound: (threadId) => botsState(threadId) !== undefined,
    runsAsOwner: (threadId) => accountByThread.get(threadId) === "owner",
    release: (threadId) => void accountByThread.delete(threadId),
    isOn: readState.pipe(
      Effect.map(Option.isSome),
      Effect.orElseSucceed(() => true),
    ),
    launch: ({ threadId, name, command, args, env }) => {
      const state = threadId === undefined ? undefined : botsState(threadId);
      if (state === undefined || threadId === undefined || !BOT_AGENTS.has(name)) return undefined;
      const unit = `${prefix}${name}-${NodeCrypto.randomUUID().slice(0, 8)}.scope`;
      runs.set(unit, state);
      runByThread.set(threadId, unit);
      const source = env ?? hostEnvironment;
      // The variables Yunoo set or changed for the agent, and locale and terminal ones; their
      // values go on a descriptor, never in arguments. The agent gets nothing else.
      const chosen = Object.fromEntries(
        Object.entries(env ?? {}).flatMap(([name, value]) =>
          value !== undefined &&
          ENV_NAME.test(name) &&
          !KEPT_FROM_BOTS_ACCOUNT.has(name) &&
          (PASSED_AS_IS.has(name) || name.startsWith("LC_") || value !== hostEnvironment[name])
            ? [[name, value]]
            : [],
        ),
      );
      const names = Object.keys(chosen);
      return {
        command: "sudo",
        args: [
          "-n",
          "-H",
          "-C",
          String(BOT_INPUT_FD + 1),
          "-u",
          state.account,
          "--",
          "/bin/sh",
          "-c",
          BOT_LAUNCH_SCRIPT,
          "yunoo-bot",
          unit,
          state.systemd ? "systemd" : "plain",
          source.PATH ?? "/usr/local/bin:/usr/bin:/bin",
          names.join(" "),
          command,
          ...args,
        ],
        unit,
        env: chosen,
      };
    },
    stop,
    refreshCopy: Effect.fn("BotAccount.refreshCopy")(function* ({ repository, name }) {
      const state = yield* readState;
      if (Option.isNone(state)) {
        return yield* new BotAccountError({ reason: "Protection is off." });
      }
      const copy = path.join(BOTS_WORK, `${name.replace(/[^A-Za-z0-9_-]/g, "-")}.git`);
      const asOwner = (args: ReadonlyArray<string>) =>
        runner
          .run({ command: "git", args: ["-C", repository, ...args], timeout: "5 minutes" })
          .pipe(Effect.option);
      const origin = yield* asOwner(["remote", "get-url", "origin"]);
      // Branches and tags only: untracked files and the stash stay in the owner's folder.
      const bundle = path.join(BOTS_INBOX, `${NodeCrypto.randomUUID()}.bundle`);
      const made = yield* asOwner(["bundle", "create", "-q", bundle, "--branches", "--tags"]);
      if (Option.isNone(made) || made.value.code !== 0) {
        return yield* new BotAccountError({
          reason: `The branches of ${repository} could not be handed to the bots.`,
        });
      }
      const copied = yield* asAccount(state.value, BOT_COPY_SCRIPT, [
        bundle,
        copy,
        Option.isSome(origin) && origin.value.code === 0 ? origin.value.stdout.trim() : "",
      ]);
      // The script removes the bundle; one it never got to goes here.
      yield* fs.remove(bundle, { force: true }).pipe(Effect.ignore);
      if (Option.isNone(copied) || copied.value.code !== 0) {
        return yield* new BotAccountError({
          reason: `The bots' copy of ${repository} could not be brought up to date.`,
        });
      }
      return copy;
    }),
    addWorktree: Effect.fn("BotAccount.addWorktree")(function* ({ copy, path: at, branch, base }) {
      const state = yield* readState;
      if (Option.isNone(state)) {
        return yield* new BotAccountError({ reason: "Protection is off." });
      }
      const added = yield* asAccount(state.value, BOT_WORKTREE_SCRIPT, [copy, at, branch, base]);
      if (Option.isNone(added) || added.value.code !== 0) {
        return yield* new BotAccountError({
          reason: `The bots' worktree at ${at} could not be made.`,
        });
      }
    }),
    read: Effect.fn("BotAccount.read")(function* (threadId, file, maxBytes) {
      const state = botsState(threadId);
      if (state === undefined) {
        return yield* new BotAccountError({
          reason: "This thread doesn't run as the bots' account.",
        });
      }
      // A regular file only, read no further than one byte past the limit.
      const result = yield* runner
        .run({
          command: "sudo",
          args: [
            "-n",
            "-u",
            state.account,
            "--",
            "/bin/sh",
            "-c",
            'test -f "$1" && exec head -c "$2" -- "$1"',
            "yunoo-read",
            file,
            String(maxBytes + 1),
          ],
          timeout: "30 seconds",
          maxOutputBytes: maxBytes + 1,
          outputMode: "truncate",
        })
        .pipe(Effect.option);
      if (Option.isNone(result) || result.value.code !== 0) {
        return yield* new BotAccountError({
          reason: `${file} isn't a file ${state.account} can read.`,
        });
      }
      if (result.value.stdoutTruncated || Buffer.byteLength(result.value.stdout) > maxBytes) {
        return yield* new BotAccountError({ reason: `${file} is larger than ${maxBytes} bytes.` });
      }
      if (result.value.stdoutInvalidUtf8) {
        return yield* new BotAccountError({ reason: `${file} isn't UTF-8 text.` });
      }
      return result.value.stdout;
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
