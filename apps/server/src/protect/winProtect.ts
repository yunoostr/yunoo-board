/**
 * What ROOT_SCRIPT does on Linux, for Windows, with the same answers. The administrator step
 * (winSetup.ts) makes and removes the account; it waits twice for what is done here as the owner:
 * the bots' agents going in, and their chats coming back.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import { BOTS_AGENT_LIST, BOTS_AGENT_NAMES } from "./agentReleases.ts";
import { installAgent, STAGING_PREFIX } from "./BotAgents.ts";
import {
  AGENT_PROGRAMS,
  AGENT_TRY_SCRIPT,
  agentProgram,
  BOT_GITCONFIG,
  BOT_STOP_SCRIPT,
  BOTS_ACCOUNT,
  BOTS_AGENTS,
  BOTS_GIVEN,
  BOTS_HOME,
  WIN_CHATS_SCRIPT,
  WIN_COUNT_SCRIPT,
} from "./scripts.ts";
import { asBots } from "./system.ts";
import { WIN_PROGRAM_FILE } from "./winLaunch.ts";
import { askWindows, WIN_SETUP_FILES } from "./winSetup.ts";

export class WinProtectError extends Schema.TaggedError<WinProtectError>()("WinProtectError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}
const failed = (reason: string) => new WinProtectError({ reason });
const failedAs = (error: { readonly message: string }) => failed(error.message);

/** As pkexec says that its window was closed. */
const DISMISSED = 126;
/** Every run Yunoo gives a name starts so. */
const EVERY_RUN = "yunoo-";

/**
 * Runs the administrator step for `action`. Where it waits, `at` says whether it goes on; a
 * failure there gives up, and is the one told. Gives what it printed.
 */
const administer = Effect.fn("protect.administer")(
  function* <R>(
    action: "ready" | "on" | "off",
    isErasing: boolean,
    at: (where: string) => Effect.Effect<boolean, WinProtectError, R>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-protect-" });
    for (const [name, text] of Object.entries(WIN_SETUP_FILES)) {
      yield* fs.writeFileString(path.join(folder, name), text);
    }
    const { command, args } = askWindows(folder, action, isErasing);
    const words = yield* Queue.unbounded<string>();
    const step = yield* spawner.spawn(
      ChildProcess.make(command, args, {
        stdin: Stream.fromQueue(words).pipe(Stream.encodeText),
        forceKillAfter: "3 seconds",
      }),
    );
    let out = "";
    let refusal: WinProtectError | undefined;
    const reading = step.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach(
        Effect.fnUntraced(function* (line) {
          const where = /^yunoo-([a-z]+)$/.exec(line)?.[1];
          if (where === undefined) {
            out += `${line}\n`;
            return;
          }
          const goesOn = yield* at(where).pipe(
            Effect.catch((error) => {
              refusal = error;
              return Effect.succeed(false);
            }),
          );
          yield* Queue.offer(words, goesOn ? "go\n" : "no\n");
        }),
      ),
    );
    const [, why] = yield* Effect.all(
      [reading, step.stderr.pipe(Stream.decodeText(), Stream.mkString)],
      { concurrency: "unbounded" },
    );
    const code = yield* step.exitCode;
    if (refusal !== undefined) return yield* refusal;
    if (code === 0) return out;
    return yield* failed(
      Number(code) === DISMISSED
        ? "Windows' window was closed, or its answer was no. Nothing changed."
        : why.trim() || "The change did not go through.",
    );
  },
  Effect.scoped,
  Effect.catchTags({ PlatformError: (error) => Effect.fail(failedAs(error)) }),
);

/** Runs `script` as the bots. */
const runAsBots = Effect.fn("protect.runAsBots")(function* (
  script: string,
  args: ReadonlyArray<string> = [],
  timeout: "20 seconds" | "2 minutes" | "10 minutes" = "20 seconds",
) {
  const runner = yield* ProcessRunner.make();
  return yield* runner
    .run({ ...asBots(BOTS_ACCOUNT, script, args), timeout })
    .pipe(Effect.mapError(failedAs));
});

/** Whether the bots' service is there and answers. */
const answers = runAsBots("exit 0").pipe(
  Effect.map(({ code }) => code === 0),
  Effect.orElseSucceed(() => false),
);

/** Git's shell, installed for every account, as the service finds it. */
const gitFolder = Effect.gen(function* () {
  const runner = yield* ProcessRunner.make();
  const said = yield* runner
    .run({
      command: "reg.exe",
      args: ["query", "HKLM\\SOFTWARE\\GitForWindows", "/v", "InstallPath", "/reg:64"],
      timeout: "10 seconds",
    })
    .pipe(Effect.mapError(failedAs));
  const at = /InstallPath\s+REG_SZ\s+(.+?)\s*$/m.exec(said.stdout)?.[1];
  return at ?? (yield* failed("Git for Windows, installed for every account, was not found."));
});

/** WIN_CHATS_SCRIPT, as the owner. */
const chats = Effect.fn("protect.chats")(
  function* (way: "count" | "back") {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const runner = yield* ProcessRunner.make();
    const git = yield* gitFolder;
    const file = path.join(
      yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-chats-" }),
      "chats.sh",
    );
    yield* fs.writeFileString(file, WIN_CHATS_SCRIPT);
    return yield* runner.run({
      command: path.join(git, "usr", "bin", "sh.exe"),
      args: [file, way, WIN_PROGRAM_FILE, BOT_GITCONFIG],
      // Paths go to the bots as they are written.
      env: {
        PATH: `${path.join(git, "usr", "bin")};${path.join(git, "mingw64", "bin")}`,
        MSYS_NO_PATHCONV: "1",
        MSYS2_ARG_CONV_EXCL: "*",
      },
      timeout: "10 minutes",
    });
  },
  Effect.scoped,
  Effect.mapError(failedAs),
);

/** Puts the agents of `staged` with the bots' own, once each starts as them; and the ones there. */
const putAgents = Effect.fn("protect.putAgents")(
  function* (staged: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const attempt = Effect.fnUntraced(function* (name: string, program: string) {
      const tried = yield* runAsBots(AGENT_TRY_SCRIPT, [program], "2 minutes");
      if (tried.code === 0) return;
      const said = tried.stderr.trim().split("\n").at(-1)?.slice(0, 300);
      return yield* failed(
        `${name} doesn't start on this computer as ${BOTS_ACCOUNT}, so protection did not change: ${said || "no answer"}`,
      );
    });
    // Copied, not moved: a file takes the rights of the folder it is made in.
    const fresh = yield* fs.makeTempDirectoryScoped({
      directory: BOTS_AGENTS,
      prefix: STAGING_PREFIX,
    });
    if (staged !== "") yield* fs.copy(staged, fresh, { overwrite: true });
    const ready = [];
    for (const agent of BOTS_AGENT_LIST) {
      const versions = yield* fs
        .readDirectory(path.join(fresh, agent))
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const version of versions) {
        yield* attempt(
          BOTS_AGENT_NAMES[agent],
          path.join(fresh, agent, version, AGENT_PROGRAMS[agent]),
        );
        ready.push({ agent, version });
      }
      if (versions.length === 0) yield* attempt(BOTS_AGENT_NAMES[agent], agentProgram(agent));
    }
    for (const { agent, version } of ready) {
      yield* installAgent(BOTS_AGENTS, agent, version, fresh);
    }
  },
  Effect.scoped,
  Effect.catchTags({ PlatformError: (error) => Effect.fail(failedAs(error)) }),
);

const turnOff = Effect.fn("protect.turnOff")(function* (isErasing: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // What can't be read isn't nothing: a chat may wait there.
  const given = fs.readDirectory(BOTS_GIVEN).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed<ReadonlyArray<string>>([]),
    ),
  );
  let back = "";
  const out = yield* administer("off", isErasing, (where) =>
    Effect.gen(function* () {
      if (where !== "allowed") return !/^unreturned=/m.test(back);
      if (yield* answers) {
        yield* runAsBots(BOT_STOP_SCRIPT, [EVERY_RUN, "plain"]);
        // Signed out as on Linux; the agents' own sign-ins stay where administrators alone read.
        yield* runAsBots("rm -f ~/.config/gh/hosts.yml ~/.git-credentials");
        const brought = yield* chats("back");
        back = brought.stdout;
        if (brought.code !== 0) back += `unreturned=${BOTS_HOME}/chats\n`;
        if (/^unreturned=/m.test(back)) {
          yield* Effect.logWarning("A chat of the bots' was not brought back", {
            said: brought.stderr.trim().slice(-2000),
          });
        }
        // What they were given goes now, and stays while a chat waits: it says where it belongs.
        if (!/^unreturned=/m.test(back)) {
          for (const name of yield* given) {
            yield* fs.remove(path.join(BOTS_GIVEN, name), { recursive: true, force: true });
          }
        }
      } else if ((yield* given).length > 0) {
        back = `unreturned=${BOTS_HOME}/chats (turn protection on again, then off, to bring them back)\n`;
      }
      return true;
    }).pipe(Effect.catchTags({ PlatformError: (error) => Effect.fail(failedAs(error)) })),
  );
  return `${back}${out}`;
});

/** What erasing would lose: work in the bots' copies, and what stays of their chats. */
const count = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(BOTS_HOME).pipe(Effect.orElseSucceed(() => true)))) return "";
  // Their files are closed to the owner, and nobody is left to look at them.
  if (!(yield* answers)) return `unreadable=${BOTS_HOME}\n`;
  const copies = yield* runAsBots(WIN_COUNT_SCRIPT, [], "10 minutes");
  const stays = yield* chats("count");
  if (copies.code !== 0 || stays.code !== 0) return `unreadable=${BOTS_HOME}\n`;
  return `${copies.stdout}${stays.stdout}`;
});

/** ROOT_SCRIPT's actions, by the same names; `extra` is what it takes as `$3`. */
export const runOnWindows = Effect.fn("protect.runOnWindows")(function* (
  action: "on" | "ready" | "off" | "check" | "count",
  extra = "",
) {
  switch (action) {
    // The step itself refuses what another account turned on, before anything changes.
    case "check":
      return "";
    case "count":
      return yield* count;
    case "ready":
      return yield* administer("ready", false, () => Effect.succeed(true));
    case "on":
      return yield* administer("on", false, (where) =>
        where === "ready" ? putAgents(extra).pipe(Effect.as(true)) : Effect.succeed(true),
      );
    case "off":
      return yield* turnOff(extra === "delete");
  }
});
