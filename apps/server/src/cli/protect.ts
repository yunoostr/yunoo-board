// @effect-diagnostics nodeBuiltinImport:off -- the invoking account comes from the OS.
import * as NodeOS from "node:os";

import { Bot, BotId, type BotsSignIn, ServerSettings } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import { fromLenientJson } from "@yunoo/shared/schemaJson";
import { compareSemverVersions } from "@yunoo/shared/semver";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag, GlobalFlag } from "effect/cli";
import * as CliError from "effect/cli/CliError";
import { FetchHttpClient } from "effect/http";

import * as ProcessRunner from "../processRunner.ts";
import {
  AGENT_DRIVERS,
  BOTS_AGENT_LIST,
  BOTS_AGENT_NAMES,
  lookupRelease,
  stageRelease,
} from "../protect/agentReleases.ts";
import {
  botsAccountExists,
  decodeProtectState,
  PROTECT_FILE,
  PROTECT_OFF_FILE,
  protectStateJson,
} from "../protect/BotAccount.ts";
import { installedVersion } from "../protect/BotAgents.ts";
import {
  GITHUB_KEYS_FILE,
  GITHUB_NOT_ASKED,
  makeGitHubKeys,
  signOutOfGitHub,
} from "../protect/BotGitHub.ts";
import { blockedText, botReadiness, settingText } from "../protect/botReadiness.ts";
import {
  BOT_ASIDES_SCRIPT,
  BOTS_ACCOUNT,
  type BotsAgent,
  BOTS_HOME,
  ROOT_SCRIPT,
} from "../protect/scripts.ts";
import { makeSignIns } from "../protect/signIns.ts";
import { asBots, protects, releaseTargets } from "../protect/system.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { confirm } from "./confirm.ts";
import { loginCommand, logoutCommand } from "./protectLogin.ts";

const userError = (userMessage: string) =>
  new CliError.UserError({ cause: userMessage, userMessage });

const isUserError = Schema.is(CliError.UserError);
const isBotId = Schema.is(BotId);
const decodeSettings = Schema.decodeEffect(
  fromLenientJson(
    Schema.Struct({
      providerInstances: ServerSettings.fields.providerInstances,
      defaultModelSelection: ServerSettings.fields.defaultModelSelection,
    }),
  ),
);
const decodeBotName = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ name: Bot.fields.name })),
);
const decodeBotModel = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ model: Bot.fields.model })),
);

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
    return {
      owner: me.username,
      dirs: Option.some({ state: config.stateDir, bots: config.botsDir }),
      root: false,
    };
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
    if (flags.off) return { owner, dirs: Option.none(), root: true };
    return yield* userError(
      `There is no account named ${owner}. Name the account Yunoo runs under, as \`id -un\` prints it there.`,
    );
  }
  const baseDir = Option.getOrElse(flags.baseDir, () => path.join(fields[5]!, ".yunoo"));
  return {
    owner,
    dirs: Option.some({ state: path.join(baseDir, "userdata"), bots: path.join(baseDir, "bots") }),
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
    /** The names in a folder; none when it isn't there. */
    list: (folder: string) =>
      (target.root
        ? asOwner('ls -1A -- "$1"', [folder]).pipe(Effect.map((names) => names.split("\n")))
        : asSelf(fs.readDirectory(folder))
      ).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])),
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

type OwnerFiles = Effect.Success<ReturnType<typeof ownerFiles>>;

/** A file's text, `null` when there is none, nothing when it is there and can't be read. */
const savedText = Effect.fn("cli.protect.savedText")(function* (files: OwnerFiles, file: string) {
  const path = yield* Path.Path;
  const text = yield* files.read(file);
  if (Option.isSome(text)) return text;
  const there = (yield* files.list(path.dirname(file))).includes(path.basename(file));
  return there ? Option.none() : Option.some(null);
});

/**
 * What to say of the bots before turning protection on: `blocked`, those that won't start under
 * it, and `leftOut`, the settings of their providers they go without. And each bot's name and
 * agent under protection, nothing while one of them isn't known.
 */
const botsReport = Effect.fn("cli.protect.botsReport")(function* (
  files: OwnerFiles,
  dirs: { readonly state: string; readonly bots: string },
) {
  const path = yield* Path.Path;
  const bots = [];
  const unread: Array<string> = [];
  for (const id of (yield* files.list(dirs.bots)).toSorted()) {
    if (!isBotId(id)) continue;
    const profile = yield* files.read(path.join(dirs.bots, id, "bot.json"));
    // A folder without a profile is no bot.
    if (Option.isNone(profile)) continue;
    const { name } = yield* decodeBotName(profile.value).pipe(
      Effect.orElseSucceed(() => ({ name: id })),
    );
    const text = yield* savedText(files, path.join(dirs.state, "bot-settings", `${id}.json`));
    // Without settings a bot runs on the default model, as the server has it.
    const model = yield* Effect.fromOption(text).pipe(
      Effect.flatMap((json) =>
        json === null
          ? Effect.succeed(null)
          : decodeBotModel(json).pipe(Effect.map((settings) => settings.model)),
      ),
      Effect.option,
    );
    if (Option.isSome(model)) bots.push({ id, name, model: model.value });
    else unread.push(name);
  }
  const settings = yield* Effect.fromOption(
    yield* savedText(files, path.join(dirs.state, "settings.json")),
  ).pipe(
    Effect.flatMap((json) => decodeSettings(json ?? "{}")),
    Effect.option,
  );
  if (Option.isNone(settings)) {
    return {
      blocked:
        bots.length === 0
          ? []
          : ["Your settings don't read, so which bots will start under protection isn't known."],
      leftOut: [],
      bots: undefined,
    };
  }
  const readiness = botReadiness(bots, settings.value);
  const blocked = readiness.flatMap((bot) =>
    bot.blocked === undefined ? [] : [`- ${bot.name}: ${blockedText(bot.blocked)}`],
  );
  const leftOut = readiness.flatMap((bot) =>
    bot.leftOut.length === 0 ? [] : [`- ${bot.name}: ${bot.leftOut.map(settingText).join(", ")}`],
  );
  return {
    blocked: [
      ...(blocked.length === 0
        ? []
        : ["These bots won't start while protection is on:", ...blocked]),
      ...unread.map(
        (name) => `${name}'s settings don't read, so whether it will start isn't known.`,
      ),
    ],
    leftOut:
      leftOut.length === 0
        ? []
        : [
            "With protection, bots take only the model and idle compaction from Providers. These settings there don't apply to them:",
            ...leftOut,
          ],
    bots: unread.length > 0 ? undefined : readiness.filter((bot) => bot.blocked === undefined),
  };
});

/**
 * Downloads the agents bots will run into `folder`, where the machine doesn't have them or has
 * older ones. Returns whether there is anything to install. It fails before anything changed.
 */
const downloadAgents = Effect.fn("cli.protect.downloadAgents")(function* (folder: string) {
  const targets = yield* releaseTargets;
  if (targets === undefined) {
    return yield* userError(
      "Claude Code and Codex are not published for this kind of machine, so nothing changed.",
    );
  }
  let staged = false;
  for (const agent of BOTS_AGENT_LIST) {
    const name = BOTS_AGENT_NAMES[agent];
    const installed = yield* installedVersion(agent);
    yield* Effect.gen(function* () {
      const release = yield* lookupRelease(agent, targets[agent]);
      if (
        Option.isSome(installed) &&
        compareSemverVersions(release.version, installed.value) <= 0
      ) {
        return;
      }
      const size = release.bytes === null ? "" : ` (${Math.round(release.bytes / 1024 ** 2)} MB)`;
      yield* Console.log(`Downloading ${name} ${release.version}${size} for the bots…`);
      yield* stageRelease(release, folder);
      staged = true;
    }).pipe(
      Effect.catchTags({
        AgentReleaseError: (error) =>
          Option.isSome(installed)
            ? Effect.gen(function* () {
                const fs = yield* FileSystem.FileSystem;
                const path = yield* Path.Path;
                yield* fs
                  .remove(path.join(folder, agent), { recursive: true, force: true })
                  .pipe(Effect.ignore);
                yield* Console.log(`${error.reason} Bots keep ${name} ${installed.value}.`);
              })
            : userError(`${error.reason} Nothing changed: try again later.`),
      }),
    );
  }
  return staged;
});

/** The bots' chat folders that keep files off doesn't bring back, as the root script prints them. */
const chatsKept = (out: string) =>
  [...out.matchAll(/^stays=(all|\d+)\t([^\n]+)$/gm)].map(([, count, folder]) =>
    count === "all" ? `- ${folder}: all of it` : `- ${folder}: ${count} file(s) or folder(s)`,
  );

/** Runs `command` as root: directly, or through sudo, which asks for the password on the terminal. */
const asRoot = Effect.fn("cli.protect.asRoot")(function* (
  root: boolean,
  owner: string,
  command: string,
  args: ReadonlyArray<string>,
) {
  const runner = yield* ProcessRunner.make();
  const result = yield* runner
    .run({
      ...(root ? { command, args } : { command: "sudo", args: [command, ...args] }),
      // sudo asks for the password on the terminal, and the person may take their time.
      keepTerminal: true,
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

/**
 * Takes the bots' GitHub key back before their account goes, and says at once how it went: what
 * follows may fail. Whether their account has no key any more.
 */
const leaveGitHub = Effect.fn("cli.protect.leaveGitHub")(function* (
  files: OwnerFiles,
  dirs: Target["dirs"],
) {
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  if (!(yield* botsAccountExists(runner))) return false;
  const file = Option.map(dirs, ({ state }) => path.join(state, GITHUB_KEYS_FILE));
  const keys = makeGitHubKeys({
    read: Effect.fromOption(file).pipe(
      Effect.flatMap((name) => savedText(files, name)),
      Effect.flatMap(Effect.fromOption),
      Effect.provideService(Path.Path, path),
    ),
    write: (text) =>
      Effect.fromOption(file).pipe(Effect.flatMap((name) => files.write(name, text))),
  });
  const said = yield* signOutOfGitHub(runner, BOTS_ACCOUNT, keys).pipe(
    Effect.provide(FetchHttpClient.layer),
  );
  yield* Console.log(Option.getOrElse(said, () => GITHUB_NOT_ASKED));
  return Option.isSome(said);
});

/** Runs the root script once. */
const runAsRoot = Effect.fn("cli.protect.runAsRoot")(function* (
  root: boolean,
  action: "on" | "off" | "check" | "count",
  owner: string,
  /** `delete` for off, the folder of agents to install for on. */
  extra = "",
) {
  return yield* asRoot(root, owner, "/bin/sh", [
    "-c",
    ROOT_SCRIPT,
    "yunoo-protect",
    action,
    owner,
    ...(extra === "" ? [] : [extra]),
  ]);
});

const SIGN_IN_TEXT: Readonly<Record<BotsSignIn, string>> = {
  connected: "connected",
  notConnected: "not connected",
  expired: "expired",
  unknown: "did not answer",
};

/** Which bots use an agent, when not all of them do. */
export const usedBy = (
  agent: BotsAgent,
  bots: ReadonlyArray<{ readonly name: string; readonly driver: string }> | undefined,
) => {
  if (bots === undefined || bots.length === 0) return "";
  const names = bots.flatMap((bot) => (bot.driver === AGENT_DRIVERS[agent] ? [bot.name] : []));
  if (names.length === bots.length) return "";
  if (names.length === 0) return "none of your bots uses it";
  if (names.length === 1) return `only ${names[0]} uses it`;
  const more = names.length - 3;
  return more > 0
    ? `only ${names.slice(0, 3).join(", ")} and ${more} more use it`
    : `only ${names.slice(0, -1).join(", ")} and ${names.at(-1)} use it`;
};

/** The installer offers protection only when the help of the yunoo it installed says this. */
export const OFFERED_AT_INSTALL = "Offered at install.";

const LINUX_ONLY = "Protection runs on Linux only for now";

const statusCommand = Command.make("status", projectLocationFlags).pipe(
  Command.withDescription("Show whether bots run under their own account."),
  Command.withHandler(
    Effect.fn("cli.protect.status")(function* (flags) {
      if (!protects(yield* HostProcess.Platform)) {
        return yield* Console.log(`${LINUX_ONLY}: bots run under your account.`);
      }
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
          // As a launch does: a rule from an earlier Yunoo may not let it keep its descriptor.
          ...asBots(state.value.account, "exit 0", [], { input: true }),
          timeout: "10 seconds",
        })
        .pipe(Effect.option);
      const works = Option.isSome(check) && check.value.code === 0;
      // Copies set aside because they couldn't be brought up to date, kept for their work.
      const asides = works
        ? yield* runner
            .run({
              ...asBots(state.value.account, BOT_ASIDES_SCRIPT, []),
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
      const agents: Array<string> = [];
      const signedIn: Array<string> = [];
      const signIns = yield* makeSignIns(config.stateDir, Effect.succeed(state.value.account)).pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, runner),
      );
      for (const agent of BOTS_AGENT_LIST) {
        const version = yield* installedVersion(agent);
        agents.push(`${BOTS_AGENT_NAMES[agent]} ${Option.getOrElse(version, () => "missing")}`);
        if (works && Option.isSome(version)) {
          signedIn.push(`${BOTS_AGENT_NAMES[agent]} ${SIGN_IN_TEXT[yield* signIns.state(agent)]}`);
        }
      }
      if (works) {
        const { signIn, login } = yield* signIns.gitHub;
        signedIn.push(
          signIn === "connected"
            ? `GitHub connected as ${login}`
            : signIn === "unknown"
              ? "GitHub unknown (it did not answer, or GitHub CLI is missing)"
              : `GitHub ${SIGN_IN_TEXT[signIn]}`,
        );
      }
      yield* Console.log(
        [
          `Protection is on since ${state.value.since}: bots' tasks run as ${state.value.account}.`,
          state.value.systemd
            ? "Each task runs in a systemd scope of that account; stopping it stops all its processes."
            : "Without systemd, a stopped task's processes are found by a mark they carry; one that clears its environment survives until protection goes off.",
          works
            ? "This account can start them."
            : `This account can't start them as ${state.value.account}: run yunoo protect again.`,
          `The bots' own agents: ${agents.join(", ")}.`,
          ...(signedIn.length === 0 ? [] : [`The bots' own sign-in: ${signedIn.join(", ")}.`]),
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
    Flag.withDescription(
      "Don't ask: turn on though some bots won't start, or, with --off --delete, erase work the bots haven't pushed.",
    ),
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
    `Run bots under an account of their own, which can't read your files or Yunoo's secrets. ${OFFERED_AT_INSTALL}`,
  ),
  Command.withHandler(
    Effect.fn("cli.protect")(function* (flags) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      if (!protects(yield* HostProcess.Platform)) {
        return yield* userError(`${LINUX_ONLY}.`);
      }
      const target = yield* resolveTarget(flags);
      const files = yield* ownerFiles(target);
      const stateFile = Option.map(target.dirs, ({ state }) => path.join(state, PROTECT_FILE));
      const offFile = Option.map(target.dirs, ({ state }) => path.join(state, PROTECT_OFF_FILE));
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
          const erase = yield* confirm("Erase it anyway?", false);
          if (!erase) return yield* Console.log("Nothing changed.");
        }
      }
      if (flags.off) {
        const before = Option.isSome(stateFile)
          ? yield* files.read(stateFile.value)
          : Option.none<string>();
        const stillOn = (error: CliError.UserError) =>
          Option.isSome(before)
            ? userError(
                `${error.userMessage}\nProtection is still on. Run this again to turn it off.`,
              )
            : error;
        // The password first, with what would refuse to go on: until then nothing changes.
        yield* runAsRoot(target.root, "check", target.owner).pipe(Effect.mapError(stillOn));
        // The server stops sending bots to the account before the account goes.
        if (Option.isSome(stateFile) && Option.isSome(offFile)) {
          // Without it, a chat set aside later still comes back, only apart.
          if (Option.isSome(before)) {
            yield* files.write(offFile.value, before.value).pipe(Effect.ignore);
          }
          yield* files.remove(stateFile.value);
        }
        // An off that stops while the account is still there leaves protection on, as it was.
        let restored = false;
        const restore = Effect.gen(function* () {
          if (Option.isNone(before) || Option.isNone(stateFile) || Option.isNone(offFile)) return;
          if (!(yield* botsAccountExists(yield* ProcessRunner.make()))) return;
          yield* files.write(stateFile.value, before.value);
          restored = true;
          yield* files.remove(offFile.value).pipe(Effect.ignore);
        }).pipe(Effect.ignore);
        let hasLeftGitHub = false;
        const out = yield* Effect.gen(function* () {
          // What GitHub answers never stops it.
          hasLeftGitHub = yield* leaveGitHub(files, target.dirs);
          return yield* runAsRoot(target.root, "off", target.owner, flags.delete ? "delete" : "");
        }).pipe(
          Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : restore)),
          Effect.mapError((error) => {
            const next = restored
              ? stillOn(error)
              : userError(`${error.userMessage}\nRun this again to finish turning protection off.`);
            return hasLeftGitHub
              ? userError(
                  `${next.userMessage}\nThe bots are already signed out of GitHub, as said above.`,
                )
              : next;
          }),
        );
        const kept = [...out.matchAll(/^kept=(.+)$/gm)].map((match) => match[1]!);
        const lost = [...out.matchAll(/^lost=(.+)$/gm)].map((match) => match[1]!);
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
                  lost.length === 0
                    ? "Their sign-ins to Claude Code and Codex, if they had any, wait where only an administrator can read them, and come back when you turn protection on again."
                    : `These could not be kept for the next time, so the bots will sign in again: ${lost.join(", ")}.`,
                  `Until \`yunoo protect --off --delete\`, ${BOTS_HOME} keeps their conversations, their agents' settings and the rest of their files.`,
                ]),
          ].join("\n"),
        );
      }

      // Only --off goes on without the owner's account.
      if (Option.isNone(stateFile) || Option.isNone(offFile) || Option.isNone(target.dirs)) {
        return yield* userError(`There is no account named ${target.owner}.`);
      }
      const report = yield* botsReport(files, target.dirs.value);
      if (report.leftOut.length > 0) yield* Console.log(report.leftOut.join("\n"));
      if (report.blocked.length > 0) {
        yield* Console.log(report.blocked.join("\n"));
        if (!flags.yes && process.stdin.isTTY && process.stdout.isTTY) {
          const goesOn = yield* confirm("Turn protection on anyway?", true);
          if (!goesOn) return yield* Console.log("Nothing changed.");
        }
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
      const out = yield* Effect.scoped(
        Effect.gen(function* () {
          // Everything comes and is checked before the machine changes. Not /tmp, often in memory;
          // open, for the owner to copy from when an administrator downloads.
          const folder = yield* fs
            .makeTempDirectoryScoped({ directory: "/var/tmp", prefix: "yunoo-agents-" })
            .pipe(Effect.mapError((error) => userError(error.message)));
          // An account that can't go on learns it before a long download.
          yield* asRoot(target.root, target.owner, "/bin/true", []);
          const staged = yield* downloadAgents(folder).pipe(
            Effect.provide([FetchHttpClient.layer, ProcessRunner.layer]),
          );
          if (staged && target.root) {
            const opened = yield* (yield* ProcessRunner.make())
              .run({ command: "chmod", args: ["-R", "a+rX", folder], timeout: "1 minute" })
              .pipe(Effect.mapError((error) => userError(error.message)));
            if (opened.code !== 0) return yield* userError(opened.stderr.trim());
          }
          return yield* runAsRoot(target.root, "on", target.owner, staged ? folder : "");
        }),
      );
      const unrestored = [...out.matchAll(/^unrestored=(.+)$/gm)].map((match) => match[1]!);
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
      const runner = yield* ProcessRunner.make();
      const signIns = yield* makeSignIns(
        target.dirs.value.state,
        Effect.succeed(state.account),
      ).pipe(Effect.provideService(ProcessRunner.ProcessRunner, runner));
      const logins: Array<string> = [];
      for (const agent of BOTS_AGENT_LIST) {
        if ((yield* signIns.state(agent)) === "connected") continue;
        const note = usedBy(agent, report.bots);
        logins.push(
          `  ${BOTS_AGENT_NAMES[agent].padEnd(13)}yunoo protect login ${agent}${note === "" ? "" : ` (${note})`}`,
        );
      }
      if ((yield* signIns.gitHub).signIn !== "connected") {
        logins.push(
          `  ${"GitHub".padEnd(13)}yunoo protect login github (to push, fetch and follow pull requests)`,
        );
      }
      yield* Console.log(
        [
          `Protection is on: bots' tasks now run as ${BOTS_ACCOUNT}, which can't read ${target.owner}'s files or Yunoo's secrets.`,
          ...(unrestored.length === 0
            ? []
            : [
                `These sign-ins kept from the last time could not be put back: ${unrestored.join(", ")}. The bots will have to sign in again.`,
              ]),
          `A bot already at work moves to ${BOTS_ACCOUNT} at its next turn, from a summary of its thread. To move it now, stop its thread in Yunoo, with what it started.`,
          ...(logins.length === 0
            ? [
                "The bots are still signed in to Claude Code, Codex and GitHub, with their own sign-in.",
              ]
            : [
                "",
                `Log your bots in${target.root ? `, as ${target.owner}` : ""}, one at a time:`,
                ...logins,
              ]),
        ].join("\n"),
      );
    }),
  ),
  Command.withSubcommands([statusCommand, loginCommand, logoutCommand]),
);
