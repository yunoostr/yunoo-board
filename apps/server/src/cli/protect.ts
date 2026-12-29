// @effect-diagnostics nodeBuiltinImport:off -- the invoking account comes from the OS.
import * as NodeOS from "node:os";

import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import * as CliError from "effect/cli/CliError";

import * as ProcessRunner from "../processRunner.ts";
import { agentsToCheck, blockedFor } from "../protect/agentAccess.ts";
import {
  botsAccountExists,
  decodeProtectState,
  PROTECT_FILE,
  PROTECT_OFF_FILE,
  protectStateJson,
} from "../protect/BotAccount.ts";
import { BOT_ASIDES_SCRIPT, BOTS_ACCOUNT, BOTS_HOME, ROOT_SCRIPT } from "../protect/scripts.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";

const userError = (userMessage: string) =>
  new CliError.UserError({ cause: userMessage, userMessage });

const isUserError = Schema.is(CliError.UserError);
const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Json));
const isList = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value);
/** Every `binaryPath` set in the settings: the agents Providers start. */
const binaryPaths = (value: Schema.Json): ReadonlyArray<string> => {
  if (value === null || typeof value !== "object") return [];
  if (isList(value)) return value.flatMap(binaryPaths);
  return Object.entries(value).flatMap(([key, item]) =>
    key === "binaryPath" && typeof item === "string" && item.trim() !== ""
      ? [item.trim()]
      : binaryPaths(item),
  );
};

/** Who protection is for, and where that account's Yunoo keeps its state. */
const resolveTarget = Effect.fn("cli.protect.resolveTarget")(function* (flags: {
  readonly user: Option.Option<string>;
  readonly baseDir: Option.Option<string>;
  readonly off: boolean;
}) {
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const me = NodeOS.userInfo();
  if (me.uid !== 0) {
    if (Option.isSome(flags.user) && flags.user.value !== me.username) {
      return yield* userError(
        "Only an administrator can turn protection on for another account: run this with sudo.",
      );
    }
    const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel);
    const env = yield* HostProcess.Environment;
    return { owner: me.username, stateDir: Option.some(config.stateDir), env, root: false };
  }
  // An administrator acts for the account Yunoo runs under, such as `yunoo` on a server.
  if (Option.isNone(flags.user)) {
    return yield* userError(
      "As an administrator, name the account Yunoo runs under: yunoo protect --user <account>.",
    );
  }
  const owner = flags.user.value;
  const entry = yield* runner
    .run({ command: "getent", args: ["passwd", owner], timeout: "10 seconds" })
    .pipe(Effect.option);
  const fields = Option.isSome(entry) ? entry.value.stdout.trim().split(":") : [];
  if (fields.length < 6) {
    // An account removed since: turning off still removes what protection made for it.
    if (flags.off) {
      return { owner, stateDir: Option.none<string>(), env: { PATH: "" }, root: true };
    }
    return yield* userError(
      `There is no account named ${owner}. Name the account Yunoo runs under, as \`id -un\` prints it there.`,
    );
  }
  const shellPath = yield* runner
    .run({
      command: "runuser",
      args: ["-l", owner, "-c", 'printf %s "$PATH"'],
      timeout: "20 seconds",
    })
    .pipe(Effect.option);
  const PATH =
    Option.isSome(shellPath) && shellPath.value.code === 0 && shellPath.value.stdout !== ""
      ? shellPath.value.stdout
      : "/usr/local/bin:/usr/bin:/bin";
  const baseDir = Option.getOrElse(flags.baseDir, () => path.join(fields[5]!, ".yunoo"));
  return {
    owner,
    stateDir: Option.some(path.join(baseDir, "userdata")),
    env: { PATH },
    root: true,
  };
});

type Target = Effect.Success<ReturnType<typeof resolveTarget>>;

/**
 * The owner's files, read and written as the owner: as root, through runuser, so a link in the
 * owner's folder can't send root to another file.
 */
const ownerFiles = Effect.fn("cli.protect.ownerFiles")(function* (target: Target) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const asOwner = (script: string, args: ReadonlyArray<string>, stdin?: string) =>
    runner
      .run({
        command: "runuser",
        args: ["-u", target.owner, "--", "/bin/sh", "-c", script, "yunoo-protect", ...args],
        timeout: "20 seconds",
        ...(stdin === undefined ? {} : { stdin }),
      })
      .pipe(
        Effect.flatMap((result) =>
          result.code === 0
            ? Effect.succeed(result.stdout)
            : Effect.fail(userError(result.stderr.trim() || `Could not change ${args[0]}.`)),
        ),
        Effect.mapError((error) => (isUserError(error) ? error : userError(error.message))),
      );
  const asSelf = <A, E extends { readonly message: string }>(effect: Effect.Effect<A, E>) =>
    effect.pipe(Effect.mapError((error) => userError(error.message)));
  return {
    /** The start of a regular file, for its `#!` line; never more. */
    head: (file: string) =>
      target.root
        ? asOwner('head -c 256 -- "$1"', [file]).pipe(Effect.option)
        : Effect.scoped(
            fs.open(file).pipe(
              Effect.flatMap((handle) => handle.readAlloc(256)),
              Effect.map((bytes) =>
                Option.isSome(bytes) ? new TextDecoder().decode(bytes.value) : "",
              ),
            ),
          ).pipe(Effect.option),
    read: (file: string) =>
      target.root
        ? asOwner('cat -- "$1"', [file]).pipe(Effect.option)
        : fs.readFileString(file).pipe(Effect.option),
    write: (file: string, text: string) =>
      target.root
        ? asOwner('mkdir -p -- "$1" && cat >"$2"', [path.dirname(file), file], text).pipe(
            Effect.asVoid,
          )
        : asSelf(
            fs
              .makeDirectory(path.dirname(file), { recursive: true })
              .pipe(Effect.andThen(fs.writeFileString(file, text))),
          ),
    remove: (file: string) =>
      target.root
        ? asOwner('rm -f -- "$1"', [file]).pipe(Effect.asVoid)
        : asSelf(fs.remove(file, { force: true })),
  };
});

/** The bots' chat folders that keep files off doesn't bring back, as the root script prints them. */
const chatsKept = (out: string) =>
  [...out.matchAll(/^stays=(all|\d+)\t([^\n]+)$/gm)].map(([, count, folder]) =>
    count === "all" ? `- ${folder}: all of it` : `- ${folder}: ${count} file(s) or folder(s)`,
  );

/** Runs the root script once: directly as root, else through one sudo password prompt. */
const runAsRoot = Effect.fn("cli.protect.runAsRoot")(function* (
  root: boolean,
  action: "on" | "off" | "count",
  owner: string,
  erase = false,
) {
  const runner = yield* ProcessRunner.make();
  const script = [
    "/bin/sh",
    "-c",
    ROOT_SCRIPT,
    "yunoo-protect",
    action,
    owner,
    ...(erase ? ["delete"] : []),
  ];
  const result = yield* runner
    .run({
      command: root ? script[0]! : "sudo",
      args: root ? script.slice(1) : script,
      // sudo asks for the password on the terminal; the person may take their time.
      timeout: "10 minutes",
    })
    .pipe(Effect.mapError((error) => userError(`Could not run sudo: ${error.message}`)));
  if (result.code === 0) return result.stdout;
  const stderr = result.stderr.trim();
  if (!root && /not in the sudoers|not allowed to run|may not run sudo/i.test(stderr)) {
    return yield* userError(
      `This account can't use sudo, so nothing changed. Ask an administrator to run: sudo ${process.argv[1] ?? "yunoo"} protect --user ${owner}`,
    );
  }
  if (!root && /terminal is required|password is required/i.test(stderr)) {
    return yield* userError(
      "sudo needs your password, so nothing changed. Run this from a terminal.",
    );
  }
  return yield* userError(stderr === "" ? "The change did not go through." : stderr);
});

const statusCommand = Command.make("status", projectLocationFlags).pipe(
  Command.withDescription("Show whether bots run under their own account."),
  Command.withHandler(
    Effect.fn("cli.protect.status")(function* (flags) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel);
      const state = yield* fs
        .readFileString(path.join(config.stateDir, PROTECT_FILE))
        .pipe(Effect.flatMap(decodeProtectState), Effect.option);
      const runner = yield* ProcessRunner.make();
      if (Option.isNone(state)) {
        return yield* Console.log(
          (yield* botsAccountExists(runner))
            ? `Protection is off for this Yunoo: bots run under your account. The account ${BOTS_ACCOUNT} exists on this machine, for another account or an earlier activation.`
            : "Protection is off: bots run under your account.",
        );
      }
      const check = yield* runner
        .run({
          command: "sudo",
          // As a launch does: a rule from an earlier Yunoo may not let it keep its descriptor.
          args: ["-n", "-C", "6", "-u", state.value.account, "--", "/bin/true"],
          timeout: "10 seconds",
        })
        .pipe(Effect.option);
      const works = Option.isSome(check) && check.value.code === 0;
      // Copies set aside because they couldn't be brought up to date, kept for their work.
      const asides = works
        ? yield* runner
            .run({
              command: "sudo",
              args: ["-n", "-u", state.value.account, "--", "/bin/sh", "-c", BOT_ASIDES_SCRIPT],
              timeout: "1 minute",
            })
            .pipe(
              Effect.map((result) =>
                [...result.stdout.matchAll(/^(\d+)\t(.+)$/gm)].map(
                  ([, kib, aside]) => `- ${aside} (${Math.ceil(Number(kib) / 1024)} MB)`,
                ),
              ),
              Effect.orElseSucceed((): ReadonlyArray<string> => []),
            )
        : [];
      yield* Console.log(
        [
          `Protection is on since ${state.value.since}: bots' tasks run as ${state.value.account}.`,
          state.value.systemd
            ? "Each task runs in a systemd scope of that account; stopping it stops all its processes."
            : "Without systemd, a stopped task's processes are found by a mark they carry; one that clears its environment survives until protection goes off.",
          works
            ? "This account can start them."
            : `This account can't start them as ${state.value.account}: run yunoo protect again.`,
          ...(asides.length === 0
            ? []
            : [
                `Copies set aside, kept as they may hold work. Look at them or erase them as ${state.value.account}, with sudo -u ${state.value.account}:`,
                ...asides,
              ]),
        ].join("\n"),
      );
    }),
  ),
);

export const protectCommand = Command.make("protect", {
  ...projectLocationFlags,
  off: Flag.Boolean("off").pipe(
    Flag.withDescription("Run bots under your account again, and remove theirs."),
    Flag.withDefault(false),
  ),
  yes: Flag.Boolean("yes").pipe(
    Flag.withDescription("With --off --delete, erase work the bots haven't pushed without asking."),
    Flag.withDefault(false),
  ),
  delete: Flag.Boolean("delete").pipe(
    Flag.withDescription(`With --off, also erase the bots' files in ${BOTS_HOME}.`),
    Flag.withDefault(false),
  ),
  user: Flag.String("user").pipe(
    Flag.withDescription("As an administrator, the account Yunoo runs under."),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription(
    "Run bots under an account of their own, which can't read your files or Yunoo's secrets.",
  ),
  Command.unlisted,
  Command.withHandler(
    Effect.fn("cli.protect")(function* (flags) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      if ((yield* HostProcess.Platform) !== "linux") {
        return yield* userError("Protection runs on Linux only for now.");
      }
      const target = yield* resolveTarget(flags);
      const files = yield* ownerFiles(target);
      const stateFile = Option.map(target.stateDir, (dir) => path.join(dir, PROTECT_FILE));
      const offFile = Option.map(target.stateDir, (dir) => path.join(dir, PROTECT_OFF_FILE));
      if (flags.delete && !flags.off) {
        return yield* userError("--delete goes with --off: yunoo protect --off --delete.");
      }
      if (flags.off && flags.delete) {
        // Nothing is erased while work there isn't pushed, unless the person says so.
        const counted = yield* runAsRoot(target.root, "count", target.owner);
        const unpushed = [
          ...counted.matchAll(/^unpushed=([^\t\n]*)\t(\d+)\t(\d+)\t(\d+)\t(\d+)$/gm),
        ].map(
          ([, name, commits, loose, changed, stashes]) =>
            `- ${name}: ${[
              commits !== "0" ? `${commits} commit(s) on no remote` : "",
              loose !== "0" ? `${loose} commit(s) off any branch` : "",
              changed !== "0" ? `${changed} changed file(s)` : "",
              stashes !== "0" ? `${stashes} stash(es)` : "",
            ]
              .filter(Boolean)
              .join(", ")}`,
        );
        // A copy git couldn't count all through may hold work: it is never taken for empty.
        unpushed.push(
          ...[...counted.matchAll(/^unreadable=([^\n]*)$/gm)].map(
            ([, name]) => `- ${name}: git couldn't read all of it, so it may hold work`,
          ),
        );
        const chats = chatsKept(counted);
        if (unpushed.length + chats.length > 0 && !flags.yes) {
          const report = [
            ...(unpushed.length === 0
              ? []
              : [`The bots' copies hold work not pushed anywhere:`, ...unpushed]),
            ...(chats.length === 0
              ? []
              : [
                  "In the bots' chat folders, links, hidden files, git repositories and agents' instructions don't come back to yours:",
                  ...chats,
                ]),
          ];
          if (!(process.stdin.isTTY && process.stdout.isTTY)) {
            return yield* userError(
              [
                ...report,
                "Nothing changed. Run this in a terminal to confirm, or add --yes to erase it anyway.",
              ].join("\n"),
            );
          }
          yield* Console.log(report.join("\n"));
          const erase = yield* Prompt.run(
            Prompt.Confirm({ message: "Erase it anyway?", initial: false }),
          ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed(false) }));
          if (!erase) return yield* Console.log("Nothing changed.");
        }
      }
      if (flags.off) {
        // The server stops sending bots to the account before the account goes.
        if (Option.isSome(stateFile) && Option.isSome(offFile)) {
          const text = yield* files.read(stateFile.value);
          // Without it, a chat set aside later still comes back, only apart.
          if (Option.isSome(text)) {
            yield* files.write(offFile.value, text.value).pipe(Effect.ignore);
          }
          yield* files.remove(stateFile.value);
        }
        const out = yield* runAsRoot(target.root, "off", target.owner, flags.delete);
        const kept = [...out.matchAll(/^kept=(.+)$/gm)].map((match) => match[1]!);
        const unreturned = [...out.matchAll(/^unreturned=(.+)$/gm)].map(
          (match) => `- ${match[1]!}`,
        );
        if (unreturned.length === 0 && Option.isSome(offFile)) {
          yield* files.remove(offFile.value).pipe(Effect.ignore);
        }
        const chats = chatsKept(out);
        const apart = [...new Set([...out.matchAll(/^apart=(.+)$/gm)].map((match) => match[1]!))];
        const isErased =
          flags.delete && !(yield* fs.exists(BOTS_HOME).pipe(Effect.orElseSucceed(() => true)));
        return yield* Console.log(
          [
            `Protection is off: bots run under ${target.owner} again.`,
            ...(isErased || unreturned.length === 0
              ? []
              : [
                  `These chat folders could not be brought back to ${target.owner}'s, so nothing in ${BOTS_HOME} was erased. Run this again, or look at them as an administrator:`,
                  ...unreturned,
                ]),
            ...(isErased || chats.length === 0
              ? []
              : [
                  "What the bots wrote in their chats is back in your bots' folders, but links, hidden files, git repositories and agents' instructions, which stay here:",
                  ...chats,
                ]),
            ...(apart.length === 0
              ? []
              : [
                  "Some of their files are in a folder of their own, to look at before you use them:",
                  ...apart.map((folder) => `- ${folder}`),
                ]),
            ...(isErased
              ? [`Their account and its files in ${BOTS_HOME} are gone.`]
              : [
                  kept.length === 0
                    ? "Their account is signed out of Claude Code, Codex and GitHub."
                    : `These sign-ins of their account could not be removed: ${kept.join(", ")}.`,
                  `Until \`yunoo protect --off --delete\`, ${BOTS_HOME} keeps their conversations, their agents' settings and the rest of their files.`,
                ]),
          ].join("\n"),
        );
      }

      // Only --off goes on without the owner's account.
      if (Option.isNone(stateFile) || Option.isNone(offFile) || Option.isNone(target.stateDir)) {
        return yield* userError(`There is no account named ${target.owner}.`);
      }
      // Nothing changes unless the bots' account can start the agents.
      const settings = yield* files
        .read(path.join(target.stateDir.value, "settings.json"))
        .pipe(
          Effect.flatMap((text) =>
            Option.isSome(text) ? decodeJson(text.value).pipe(Effect.option) : Effect.succeedNone,
          ),
        );
      const agents = yield* agentsToCheck(
        target.env,
        Option.isSome(settings) ? binaryPaths(settings.value) : [],
      );
      if (agents.length === 0) {
        return yield* userError(
          "Neither Claude Code nor Codex was found, so nothing changed. Install one where every account can run it, such as /usr/local/bin.",
        );
      }
      const blocked: Array<string> = [];
      for (const agent of agents) {
        const at = yield* blockedFor(agent.path, target.env, files.head).pipe(
          Effect.orElseSucceed(() => Option.some(agent.path)),
        );
        if (Option.isSome(at)) {
          blocked.push(
            `${agent.agent} (${agent.path}): the bots' account can't reach ${at.value}.`,
          );
        }
      }
      if (blocked.length > 0) {
        return yield* userError(
          [
            ...blocked,
            "Protection is not on, and nothing changed. Install the agents where every account can run them, such as /usr/local/bin.",
          ].join("\n"),
        );
      }

      // Run again while on, or after an off that didn't bring every chat back, it is the same
      // activation: the bots' chats already have their files.
      const earlier = yield* files.read(stateFile.value).pipe(
        Effect.filterOrElse(Option.isSome, () => files.read(offFile.value)),
        Effect.flatMap((text) =>
          Option.isSome(text)
            ? decodeProtectState(text.value).pipe(Effect.option)
            : Effect.succeedNone,
        ),
        Effect.map(Option.filter((state) => state.owner === target.owner)),
      );
      const out = yield* runAsRoot(target.root, "on", target.owner);
      const state = {
        account: BOTS_ACCOUNT,
        owner: target.owner,
        systemd: /systemd=yes/.test(out),
        since: Option.isSome(earlier)
          ? earlier.value.since
          : DateTime.formatIso(yield* DateTime.now),
      };
      yield* files.write(stateFile.value, protectStateJson(state));
      yield* files.remove(offFile.value).pipe(Effect.ignore);
      yield* Console.log(
        [
          `Protection is on: bots' tasks now run as ${BOTS_ACCOUNT}, which can't read ${target.owner}'s files or Yunoo's secrets.`,
          `A bot already at work moves to ${BOTS_ACCOUNT} at its next turn, from a summary of its thread. To move it now, stop its thread in Yunoo, with what it started.`,
        ].join("\n"),
      );
    }),
  ),
  Command.withSubcommands([statusCommand]),
);
