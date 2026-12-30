// @effect-diagnostics nodeBuiltinImport:off -- the account Yunoo runs under comes from the OS.
/**
 * Turns protection on and off from the app, once the machine's own window got an administrator's
 * password: polkit or macOS asks, Yunoo never sees it. Where no such window can open, says which
 * command does it.
 */
import * as NodeOS from "node:os";

import {
  BotProtectionError,
  type BotProtectionSetup,
  type ServerSettingsError,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { FetchHttpClient, type HttpClient } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import { activatedState, makeStagingFolder, stageAgents } from "./activation.ts";
import * as BotAccount from "./BotAccount.ts";
import { GITHUB_KEYS_FILE, kindsOf, makeGitHubKeys } from "./BotGitHub.ts";
import { deactivate, leaveGitHub, leavesSomething, offReport } from "./deactivation.ts";
import { MAC_WINDOW } from "./macCommands.ts";
import { ROOT_SCRIPT } from "./scripts.ts";
import { offersProtection, releaseTargets } from "./system.ts";

type Failure = NonNullable<BotProtectionSetup["failure"]>;

class SetupFailure extends Schema.TaggedError<SetupFailure>()("SetupFailure", {
  reason: Schema.Literals(["refused", "notAllowed", "noAnswer", "download", "failed", "noWindow"]),
  detail: Schema.String,
  closeHome: Schema.optionalKey(Schema.String),
}) {}
const isSetupFailure = Schema.is(SetupFailure);

/** What the root shell says first: the password was given. */
const ALLOWED = "yunoo-allowed";
/** Then it waits for a word on its input. */
const ONCE_TOLD = `echo ${ALLOWED}\nread -r go || exit 1\n`;
const TURN_ON = `${ONCE_TOLD}${ROOT_SCRIPT}`;
/** Off that would be refused is, before anything changes: `$1` is the root script, `$2` the owner. */
const TURN_OFF = `/bin/sh -c "$1" yunoo-protect check "$2" >/dev/null || exit 1
${ONCE_TOLD}exec /bin/sh -c "$1" yunoo-protect off "$2"
`;
const PASSWORD_TIME = "10 minutes";
/** Downloaded agents wait this long for another try. */
const STAGED_FOR = "30 minutes";
/** Where systems keep polkit's pkexec, the second on NixOS. */
const PKEXEC = ["/usr/bin/pkexec", "/run/wrappers/bin/pkexec"];
/** The program and first arguments that run what follows as root, once a window was answered. */
type AskInWindow = readonly [command: string, ...args: ReadonlyArray<string>];
/** Its exit code when the window was closed. */
const DISMISSED = 126;

const failed = (detail: string) => new SetupFailure({ reason: "failed", detail });
const excerpt = (text: string) => text.trim().slice(0, 2000);
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export class ProtectionSetup extends Context.Service<
  ProtectionSetup,
  {
    readonly setup: Effect.Effect<BotProtectionSetup>;
    /** Starts it, for whoever asks; one already going on goes on. Does nothing while it is on. */
    readonly turnOn: Effect.Effect<void, BotProtectionError | ServerSettingsError>;
    /** The same, for turning it off. */
    readonly turnOff: Effect.Effect<void, BotProtectionError | ServerSettingsError>;
    /** Gives up while nothing changed yet. */
    readonly cancel: Effect.Effect<void>;
    readonly subscribe: Effect.Effect<PubSub.Subscription<void>, never, Scope.Scope>;
  }
>()("yunoo/protect/ProtectionSetup") {}

/** What opens a window of this machine's that asks for the password, when one can. */
const windowOpener = Effect.gen(function* () {
  const env = yield* HostProcess.Environment;
  const fs = yield* FileSystem.FileSystem;
  if ((yield* HostProcess.Platform) === "darwin") {
    if (env.SSH_CONNECTION) return undefined;
    // Only what the person's open session started can show a window there.
    const session = yield* (yield* ProcessRunner.ProcessRunner)
      .run({ command: "/bin/launchctl", args: ["managername"], timeout: "10 seconds" })
      .pipe(Effect.option);
    const hasWindows = Option.isSome(session) && session.value.stdout.trim() === "Aqua";
    return hasWindows
      ? (["/bin/sh", "-c", MAC_WINDOW, "yunoo-window"] satisfies AskInWindow)
      : undefined;
  }
  // A display forwarded over SSH is another machine's.
  if (!(env.WAYLAND_DISPLAY || env.DISPLAY) || env.SSH_CONNECTION) return undefined;
  const kernel = yield* fs
    .readFileString("/proc/sys/kernel/osrelease")
    .pipe(Effect.orElseSucceed(() => ""));
  // WSL shows windows, but has nothing that asks for a password.
  if (kernel.toLowerCase().includes("microsoft")) return undefined;
  for (const pkexec of PKEXEC) {
    // Never a question on the terminal the server may have been started from.
    const ask: AskInWindow = [pkexec, "--disable-internal-agent"];
    if (yield* fs.exists(pkexec).pipe(Effect.orElseSucceed(() => false))) return ask;
  }
  return undefined;
});

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const settings = yield* ServerSettings.ServerSettingsService;
  const account = yield* BotAccount.BotAccount;
  const runner = yield* ProcessRunner.ProcessRunner;
  const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
  const scope = yield* Scope.Scope;
  const context = yield* Effect.context<
    | Effect.Services<ReturnType<typeof stageAgents>>
    | FileSystem.FileSystem
    | HttpClient.HttpClient
    | Path.Path
  >();
  const changes = yield* PubSub.sliding<void>(1);
  const one = yield* Semaphore.make(1);
  const { homedir, username } = NodeOS.userInfo();
  const supported =
    (yield* offersProtection) &&
    (yield* releaseTargets) !== undefined &&
    // The command wants the account Yunoo runs under, and none was tried as root.
    (yield* HostProcess.UserId) !== 0;

  const ask = supported ? yield* windowOpener : undefined;
  let turnOn: BotProtectionSetup["turnOn"] = !supported
    ? "none"
    : ask === undefined
      ? "command"
      : "window";
  let step: BotProtectionSetup["step"] = null;
  let failure: Failure | null = null;
  let off: NonNullable<BotProtectionSetup["turnOff"]> = {
    step: null,
    failure: null,
    left: null,
    gitHubKeysLeft: [],
  };
  let running: { readonly way: "on" | "off"; readonly fiber: Fiber.Fiber<void> } | undefined;
  /** What an earlier try downloaded, and how to delete it. */
  let staged:
    | { readonly folder: string; readonly isNew: boolean; readonly scope: Scope.Closeable }
    | undefined;
  const command =
    path.resolve(baseDir) === path.join(homedir, ".yunoo")
      ? "yunoo protect"
      : `yunoo protect --base-dir ${quote(path.resolve(baseDir))}`;

  const moveTo = (next: BotProtectionSetup["step"]) =>
    Effect.suspend(() => {
      step = next;
      return PubSub.publish(changes, undefined);
    });
  const moveOff = (next: Partial<typeof off>) =>
    Effect.suspend(() => {
      off = { ...off, ...next };
      return PubSub.publish(changes, undefined);
    });
  const unstage = Effect.suspend(() => {
    const old = staged;
    staged = undefined;
    return old === undefined ? Effect.void : Scope.close(old.scope, Exit.void);
  });
  yield* Effect.addFinalizer(() => unstage);

  const stage = Effect.gen(function* () {
    if (staged !== undefined) return staged;
    const own = yield* Scope.make();
    const made = yield* Effect.gen(function* () {
      const folder = yield* makeStagingFolder();
      return { folder, isNew: yield* stageAgents(folder, Effect.logInfo), scope: own };
    }).pipe(
      Effect.provideService(Scope.Scope, own),
      Effect.provideContext(context),
      Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(own, exit))),
      Effect.mapError((error) => new SetupFailure({ reason: "download", detail: error.message })),
    );
    staged = made;
    return made;
  });

  /**
   * A root shell, started by the system once its window got the password. It then waits for a word on
   * its input: given up before, by the person or because this server stopped, it ends
   * there, and the machine is as it was.
   */
  const askAdministrator = Effect.fn("ProtectionSetup.askAdministrator")(function* (
    [command, ...first]: AskInWindow,
    script: string,
    args: ReadonlyArray<string>,
  ) {
    const root = yield* spawner.spawn(
      ChildProcess.make(command, [...first, "/bin/sh", "-c", script, "yunoo-protect", ...args], {
        cwd: "/",
        // pkexec refuses a shell the machine doesn't list; its messages are read in English.
        env: { SHELL: "/bin/sh", LANGUAGE: "C", LC_ALL: "C" },
        extendEnv: true,
        forceKillAfter: "3 seconds",
      }),
    );
    // Once root's, it can't be killed from here: the end of its input stops it.
    yield* Effect.addFinalizer(() => Stream.run(Stream.empty, root.stdin).pipe(Effect.ignore));
    const allowed = yield* Deferred.make<void>();
    const text = (stream: typeof root.stdout) =>
      stream.pipe(
        Stream.decodeText(),
        Stream.mkString,
        Effect.orElseSucceed(() => ""),
      );
    const stdout = yield* text(
      root.stdout.pipe(Stream.tap(() => Deferred.succeed(allowed, undefined))),
    ).pipe(Effect.forkScoped);
    const stderr = yield* text(root.stderr).pipe(Effect.forkScoped);
    const ended = Effect.gen(function* () {
      const code = yield* root.exitCode;
      return { code, stdout: yield* Fiber.join(stdout), stderr: yield* Fiber.join(stderr) };
    });
    const isAllowed = yield* Effect.raceFirst(
      Deferred.await(allowed).pipe(Effect.as(true)),
      root.exitCode.pipe(Effect.as(false)),
    ).pipe(
      Effect.timeoutOrElse({
        duration: PASSWORD_TIME,
        orElse: () =>
          new SetupFailure({
            reason: "noAnswer",
            detail: `Nobody gave the password within ${PASSWORD_TIME}.`,
          }),
      }),
    );
    if (!isAllowed) {
      const { code, stderr: why } = yield* ended;
      return yield* new SetupFailure({
        reason: /no authentication agent/i.test(why)
          ? "noWindow"
          : code === DISMISSED
            ? "refused"
            : /not authorized/i.test(why)
              ? "notAllowed"
              : "failed",
        detail: excerpt(why),
      });
    }
    return {
      /** What it said once done. */
      goOn: Stream.run(Stream.encodeText(Stream.make("go\n")), root.stdin).pipe(
        Effect.andThen(ended),
        Effect.mapError((error) => failed(error.message)),
        Effect.flatMap(({ code, stdout, stderr }) => {
          if (code === 0) return Effect.succeed(stdout);
          const closeHome = /^close=(.+)$/m.exec(stdout)?.[1];
          return new SetupFailure({
            reason: "failed",
            detail: excerpt(stderr) || `The administrator step ended with code ${code}.`,
            ...(closeHome === undefined ? {} : { closeHome }),
          });
        }),
      ),
    };
  });

  /** Whole or not at all: a note that doesn't read counts as protection on. */
  const writeWhole = (file: string, text: string, mode?: number) =>
    fs
      .writeFileString(`${file}.new`, text, mode === undefined ? {} : { mode })
      .pipe(Effect.andThen(fs.rename(`${file}.new`, file)));
  const remove = (file: string) => fs.remove(file, { force: true });
  const notes = {
    on: path.join(stateDir, BotAccount.PROTECT_FILE),
    off: path.join(stateDir, BotAccount.PROTECT_OFF_FILE),
  };
  /** Where the bots' GitHub keys are noted. */
  const keyFiles = {
    read: (file: string) =>
      fs.readFileString(file).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed(null),
        ),
      ),
    write: (file: string, text: string) => writeWhole(file, text, 0o600),
  };
  const gitHubKeys = makeGitHubKeys({
    read: keyFiles.read(path.join(stateDir, GITHUB_KEYS_FILE)),
    write: () => Effect.void,
  });
  const signInsChanged = Effect.gen(function* () {
    const signIns = yield* account.signIns;
    yield* Effect.forEach(["claude", "codex", "gitHub"] as const, signIns.changed, {
      discard: true,
    });
  });

  const noteOn = Effect.fn("ProtectionSetup.noteOn")(function* (out: string) {
    const earlier = yield* fs
      .readFileString(notes.off)
      .pipe(Effect.flatMap(BotAccount.decodeProtectState), Effect.option);
    const state = yield* activatedState(username, out, earlier);
    yield* writeWhole(notes.on, BotAccount.protectStateJson(state));
    yield* remove(notes.off).pipe(Effect.ignore);
  });

  /** `note` gets why it did not go through, unless only the command can. */
  const noteFailure = Effect.fnUntraced(function* (
    error: { readonly message: string },
    note: (failure: Failure) => Effect.Effect<void>,
  ) {
    const { reason, detail, closeHome } = isSetupFailure(error)
      ? error
      : failed(excerpt(error.message));
    if (reason === "noWindow") {
      turnOn = "command";
      return;
    }
    yield* note({
      reason,
      detail,
      ...(closeHome === undefined ? {} : { closeHome }),
      at: DateTime.formatIso(yield* DateTime.now),
    });
    yield* Effect.logWarning("Protection did not change.", { reason });
  });

  const change = Effect.fn("ProtectionSetup.turnOn")(
    function* (ask: AskInWindow) {
      yield* moveTo("preparing");
      const agents = yield* stage;
      yield* moveTo("password");
      const { goOn } = yield* askAdministrator(ask, TURN_ON, [
        "on",
        username,
        ...(agents.isNew ? [agents.folder] : []),
      ]);
      // Root changes the machine from here: never given up halfway.
      yield* Effect.gen(function* () {
        yield* moveTo("applying");
        yield* noteOn(yield* goOn);
        yield* unstage;
        yield* signInsChanged;
      }).pipe(Effect.uninterruptible);
    },
    Effect.scoped,
    Effect.catch((error) =>
      noteFailure(error, (noted) => Effect.sync(() => void (failure = noted))),
    ),
    Effect.ensuring(
      Effect.suspend(() => {
        running = undefined;
        return moveTo(null);
      }),
    ),
    Effect.ensuring(
      Effect.sleep(STAGED_FOR).pipe(
        Effect.andThen(Effect.suspend(() => (running === undefined ? unstage : Effect.void))),
        Effect.forkIn(scope),
      ),
    ),
  );

  /** What `yunoo protect --off` does, asking in the machine's own window. */
  const changeOff = Effect.fn("ProtectionSetup.turnOff")(
    function* (ask: AskInWindow) {
      yield* moveOff({ step: "password" });
      const { goOn } = yield* askAdministrator(ask, TURN_OFF, [ROOT_SCRIPT, username]);
      yield* Effect.gen(function* () {
        yield* moveOff({ step: "applying" });
        let gitHub: ReadonlyArray<string> = [];
        const out = yield* deactivate({
          runner,
          notes: Option.some(notes),
          before: yield* fs.readFileString(notes.on).pipe(Effect.option),
          write: writeWhole,
          remove,
          leaveGitHub: leaveGitHub(runner, Option.some(stateDir), keyFiles).pipe(
            Effect.tap(({ said }) => {
              if (Option.isNone(said)) return Effect.void;
              gitHub = [said.value.message];
              return moveOff({ gitHubKeysLeft: said.value.gitHubKeysLeft });
            }),
            Effect.map(({ hasLeft }) => hasLeft),
            Effect.provideContext(context),
          ),
          off: goOn.pipe(Effect.mapError(({ detail }) => ({ message: detail }))),
        }).pipe(
          Effect.mapError(({ reason }) => failed([reason, ...gitHub].filter(Boolean).join("\n"))),
          Effect.ensuring(signInsChanged),
        );
        if (leavesSomething(out)) {
          yield* moveOff({ left: [offReport(username, out, false), ...gitHub].join("\n") });
        }
      }).pipe(Effect.uninterruptible);
    },
    Effect.scoped,
    Effect.catch((error) =>
      noteFailure(error, (failure) => moveOff({ failure }).pipe(Effect.asVoid)),
    ),
    Effect.ensuring(
      Effect.suspend(() => {
        running = undefined;
        return moveOff({ step: null });
      }),
    ),
  );

  /** Starts it, once at a time. It is the server's own: closing the page that asked, or its
   * connection, doesn't end it. */
  const start = (way: "on" | "off", change: (ask: AskInWindow) => Effect.Effect<void>) =>
    one.withPermit(
      Effect.gen(function* () {
        if (!(yield* settings.getSettings).appsEnabled) {
          return yield* new BotProtectionError({ reason: "off" });
        }
        if (running !== undefined) {
          if (running.way === way) return;
          return yield* new BotProtectionError({ reason: "busy" });
        }
        if ((yield* account.isOn) === (way === "on")) return;
        if (turnOn !== "window" || ask === undefined) {
          return yield* new BotProtectionError({ reason: "unavailable" });
        }
        if (way === "on") failure = null;
        // A key that may still work does until another try says better.
        off = {
          step: null,
          failure: null,
          left: null,
          gitHubKeysLeft: way === "off" ? off.gitHubKeysLeft : [],
        };
        running = { way, fiber: yield* change(ask).pipe(Effect.forkIn(scope)) };
      }),
    );

  return ProtectionSetup.of({
    setup: Effect.gen(function* () {
      const isOn = yield* account.isOn;
      // An off that stopped halfway keeps that note; the command that finished it since took it away.
      if (off.failure?.reason === "failed" && !isOn) {
        const isUnfinished = yield* fs.exists(notes.off).pipe(Effect.orElseSucceed(() => true));
        if (!isUnfinished) off = { ...off, failure: null, gitHubKeysLeft: [] };
      }
      const gitHubKeysLeft =
        off.step !== null || (isOn && off.failure === null)
          ? []
          : isOn
            ? off.gitHubKeysLeft
            : // Off, the bots have no key: any still noted was not seen to end, whoever turned it off.
              [...new Set([...off.gitHubKeysLeft, ...kindsOf(yield* gitHubKeys.read)])];
      return { turnOn, command, step, failure, turnOff: { ...off, gitHubKeysLeft } };
    }),
    turnOn: start("on", change),
    turnOff: start("off", changeOff),
    cancel: one.withPermit(
      Effect.suspend(() => {
        const current = running;
        return current === undefined || step === "applying" || off.step === "applying"
          ? Effect.void
          : Fiber.interrupt(current.fiber).pipe(Effect.asVoid);
      }),
    ),
    subscribe: PubSub.subscribe(changes),
  });
});

export const layer = Layer.effect(ProtectionSetup, make).pipe(Layer.provide(FetchHttpClient.layer));
