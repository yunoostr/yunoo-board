// @effect-diagnostics nodeBuiltinImport:off -- run names come from a hash and a random id.
import * as NodeCrypto from "node:crypto";

import * as HostProcess from "@yunoo/shared/HostProcess";
import * as KeyedLock from "@yunoo/shared/KeyedLock";
import * as Context from "effect/Context";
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

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  BOT_FILE_ARG,
  BOT_FILE_SLOTS,
  BOT_INPUT_FD,
  BOT_LAUNCH_SCRIPT,
  BOT_RUN_SCRIPT,
  BOT_ASIDE_SCRIPT,
  BOT_COPY_SCRIPT,
  BOT_STOP_SCRIPT,
  BOT_WORKTREE_SCRIPT,
  BOTS_ACCOUNT,
  BOTS_WORK,
  inBotsHome,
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
      readonly providerSessionId: string;
      readonly botThread: boolean;
      readonly driver: string;
    }) => Effect.Effect<void, BotAccountError>;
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
    /** A task's worktree of the bots' copy, on a new branch from the owner's `base`. */
    readonly addWorktree: (input: {
      readonly copy: string;
      readonly path: string;
      readonly branch: string;
      readonly base: string;
    }) => Effect.Effect<void, BotAccountError>;
    /**
     * A command for a folder the bots write in, rewritten to run as their account; none for any
     * other folder or with protection off. Decided on the folder's real path: one the owner can't
     * resolve, being closed to it, counts as theirs.
     */
    readonly asBotsCommand: (input: {
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      readonly cwd: string;
      readonly env?: Readonly<Record<string, string | undefined>>;
    }) => Effect.Effect<
      Option.Option<{
        readonly command: string;
        readonly args: ReadonlyArray<string>;
        readonly cwd: string;
      }>
    >;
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
const isSha = (value: string) => /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(value);
/** A project's copy: keyed by its id, so two projects never share one. */
export interface BotCopy {
  readonly path: string;
  /** A copy that couldn't be brought up to date was made again; this one, set aside, keeps work. */
  readonly keptAside?: string;
}

export const BOTS_PUSH_REFUSED =
  "Yunoo doesn't push from the protected bots' copy. Ask the bot to push from its thread, signed in as itself.";

/** The git command an argument list runs, past git's own options. */
const gitSubcommand = (args: ReadonlyArray<string>) => {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (["-c", "-C", "--git-dir", "--work-tree", "--namespace"].includes(arg)) index++;
    else if (!arg.startsWith("-")) return arg;
  }
  return undefined;
};

export const copyPath = (projectId: string) =>
  `${BOTS_WORK}/${projectId.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 48)}-${NodeCrypto.createHash("sha256").update(projectId).digest("hex").slice(0, 12)}.git`;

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

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // As a launch, keeping the descriptor values come on.
  // `run`: the name its processes carry from the start, for BOT_STOP_SCRIPT once sudo is gone.
  const asAccountArgs = (
    state: ProtectState,
    script: string,
    args: ReadonlyArray<string>,
    run?: string,
  ) => [
    "-n",
    "-H",
    "-C",
    String(BOT_INPUT_FD + 1),
    "-u",
    state.account,
    "--",
    ...(run === undefined ? [] : ["/usr/bin/env", `YUNOO_BOT_RUN=${run}`]),
    "/bin/sh",
    "-c",
    script,
    "yunoo-bot",
    ...args,
  ];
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
    const run = `${prefix}copy-${NodeCrypto.createHash("sha256").update(copy).digest("hex").slice(0, 12)}`;
    const asOwner = (args: ReadonlyArray<string>, stdin?: string) =>
      runner
        .run({
          command: "git",
          args: ["-C", repository, ...args],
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
              repository,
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
          const receive = ChildProcess.make(
            "sudo",
            asAccountArgs(state.value, BOT_COPY_SCRIPT, [copy], run),
            {
              additionalFds: {
                [`fd${BOT_INPUT_FD}` as const]: {
                  type: "input" as const,
                  stream: Stream.make(new TextEncoder().encode(input)),
                },
              },
              detached: false,
              // sudo waits for the bots' side, which may never end: it is stopped by name after.
              forceKillAfter: "2 seconds",
            },
          );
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
    // Still failing: the copy is set aside, kept only with work on no remote, and made again.
    let keptAside: string | undefined;
    if (outcome === "failed") {
      const aside = yield* asAccount(state.value, BOT_ASIDE_SCRIPT, [copy]);
      if (Option.isNone(aside) || aside.value.code !== 0) {
        return yield* failed(
          Option.isSome(aside) && aside.value.code === 3
            ? `can't be brought up to date, and ${copy.replace(/\.git$/, "-aside.git")}, set aside before, still holds work on no remote: push it or remove it`
            : "can't be brought up to date, nor set aside",
        );
      }
      if (aside.value.stdout.includes("unpushed=")) {
        keptAside = copy.replace(/\.git$/, "-aside.git");
        yield* Effect.logWarning(
          "The bots' copy was made again; the old one keeps unpushed work.",
          {
            keptAside,
          },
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
    return keptAside === undefined ? { path: copy } : { path: copy, keptAside };
  });

  return BotAccount.of({
    // The thread keeps its account until the new one is known, never unprotected in between.
    prepare: Effect.fn("BotAccount.prepare")(function* ({
      threadId,
      providerSessionId,
      botThread,
      driver,
    }) {
      const state = !botThread || platform !== "linux" ? Option.none() : yield* readState;
      if (Option.isNone(state)) {
        settle(threadId, providerSessionId, "owner");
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
    launch: ({ threadId, name, command, args, env }) => {
      const state = threadId === undefined ? undefined : botsState(threadId);
      if (state === undefined || threadId === undefined || !BOT_AGENTS.has(name)) return undefined;
      const unit = `${prefix}${name}-${NodeCrypto.randomUUID().slice(0, 8)}.scope`;
      runs.set(unit, state);
      runByThread.set(threadId, unit);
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
    refreshCopy: Effect.fn("BotAccount.refreshCopy")(function* ({
      repository,
      projectId,
      timeout = "15 minutes",
    }) {
      const copy = copyPath(projectId);
      return yield* copyLocks.withLock(copy, bringCopy(repository, copy, timeout));
    }),
    asBotsCommand: Effect.fn("BotAccount.asBotsCommand")(function* ({ command, args, cwd, env }) {
      if (platform !== "linux") return Option.none();
      const state = yield* readState.pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isNone(state)) return Option.none();
      const real = yield* fs.realPath(cwd).pipe(Effect.option);
      // Unresolvable: theirs when it lies in their folder, or the owner can't even reach it.
      const theirs = Option.isSome(real)
        ? inBotsHome(real.value)
        : inBotsHome(path.resolve(cwd)) ||
          (yield* fs.access(path.dirname(path.resolve(cwd))).pipe(
            Effect.as(false),
            Effect.orElseSucceed(() => true),
          ));
      if (!theirs) return Option.none();
      if (command === "git" && gitSubcommand(args) === "push") {
        return Option.some({
          command: "/bin/sh",
          args: ["-c", 'printf "%s\\n" "$1" >&2; exit 1', "yunoo", BOTS_PUSH_REFUSED],
          cwd: "/",
        });
      }
      // Only git's settings and the language pass, as `NAME=value` for env(1): no secret.
      const passed = Object.entries(env ?? {}).flatMap(([name, value]) =>
        value !== undefined && /^(GIT_\w+|LC_ALL|LANGUAGE)$/.test(name) ? [`${name}=${value}`] : [],
      );
      return Option.some({
        command: "sudo",
        args: asAccountArgs(state.value, BOT_RUN_SCRIPT, [cwd, ...passed, command, ...args]),
        cwd: "/",
      });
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
