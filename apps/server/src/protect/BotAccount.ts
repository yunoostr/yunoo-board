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
import { BOT_LAUNCH_SCRIPT, BOT_STOP_SCRIPT } from "./scripts.ts";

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
  }
>()("yunoo/protect/BotAccount") {}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PASSED_AS_IS = new Set(["LANG", "LANGUAGE", "TERM", "COLORTERM", "TZ", "NO_COLOR"]);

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
  if (platform === "linux") {
    const state = yield* readState.pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isSome(state)) {
      yield* asAccount(state.value, BOT_STOP_SCRIPT, [
        prefix,
        state.value.systemd ? "systemd" : "plain",
      ]);
    }
  }

  const accountByThread = new Map<string, ProtectState>();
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
    prepare: Effect.fn("BotAccount.prepare")(function* ({ threadId, botThread, driver }) {
      accountByThread.delete(threadId);
      if (!botThread || platform !== "linux") return;
      const state = yield* readState;
      if (Option.isNone(state)) return;
      if (!BOT_DRIVERS.has(driver)) {
        return yield* new BotAccountError({
          reason:
            "Protection is on: bots run under their own account on Claude Code and Codex only, for now.",
        });
      }
      const check = yield* runner
        .run({
          command: "sudo",
          args: ["-n", "-u", state.value.account, "--", "/bin/true"],
          timeout: "10 seconds",
        })
        .pipe(Effect.option);
      if (Option.isNone(check) || check.value.code !== 0) {
        const reason = Option.isSome(check) ? check.value.stderr.trim() : "";
        return yield* new BotAccountError({
          reason: `Protection is on, but this bot's task can't start as ${state.value.account}${reason === "" ? "" : `: ${reason}`}. Run \`yunoo protect status\`.`,
        });
      }
      accountByThread.set(threadId, state.value);
    }),
    bound: (threadId) => accountByThread.has(threadId),
    launch: ({ threadId, name, command, args, env }) => {
      const state = threadId === undefined ? undefined : accountByThread.get(threadId);
      if (state === undefined || threadId === undefined || !BOT_AGENTS.has(name)) return undefined;
      const unit = `${prefix}${name}-${NodeCrypto.randomUUID().slice(0, 8)}.scope`;
      runs.set(unit, state);
      runByThread.set(threadId, unit);
      const source = env ?? hostEnvironment;
      // By name, so values never show in arguments: the variables Yunoo set or changed for the
      // agent, and locale and terminal ones. The rest of the environment stays the owner's.
      const names = Object.keys(env ?? {}).filter(
        (name) =>
          ENV_NAME.test(name) &&
          !KEPT_FROM_BOTS_ACCOUNT.has(name) &&
          (PASSED_AS_IS.has(name) ||
            name.startsWith("LC_") ||
            env?.[name] !== hostEnvironment[name]),
      );
      return {
        command: "sudo",
        args: [
          "-n",
          "-H",
          "-u",
          state.account,
          ...(names.length === 0 ? [] : [`--preserve-env=${names.join(",")}`]),
          "--",
          "/bin/sh",
          "-c",
          BOT_LAUNCH_SCRIPT,
          "yunoo-bot",
          unit,
          state.systemd ? "systemd" : "plain",
          source.PATH ?? "/usr/local/bin:/usr/bin:/bin",
          command,
          ...args,
        ],
        unit,
      };
    },
    stop,
    kill: Effect.fn("BotAccount.kill")(function* (threadId) {
      const unit = runByThread.get(threadId);
      if (unit === undefined) return false;
      runByThread.delete(threadId);
      return yield* stop(unit);
    }),
  });
});

export const layer = Layer.effect(BotAccount, make);
