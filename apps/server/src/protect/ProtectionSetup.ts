// @effect-diagnostics nodeBuiltinImport:off -- the account Yunoo runs under comes from the OS.
/**
 * Turns protection on from the app, once the machine's own window got an administrator's password:
 * polkit asks, Yunoo never sees it. Where no such window can open, says which command does it.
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
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { FetchHttpClient } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { activatedState, makeStagingFolder, stageAgents } from "./activation.ts";
import * as BotAccount from "./BotAccount.ts";
import { ROOT_SCRIPT } from "./scripts.ts";
import { protects, releaseTargets } from "./system.ts";

type Failure = NonNullable<BotProtectionSetup["failure"]>;

class SetupFailure extends Schema.TaggedError<SetupFailure>()("SetupFailure", {
  reason: Schema.Literals(["refused", "notAllowed", "noAnswer", "download", "failed", "noWindow"]),
  detail: Schema.String,
}) {}
const isSetupFailure = Schema.is(SetupFailure);

/** What the root shell says first: the password was given. */
const ALLOWED = "yunoo-allowed";
const PASSWORD_TIME = "10 minutes";
/** Downloaded agents wait this long for another try. */
const STAGED_FOR = "30 minutes";
/** Where systems keep polkit's pkexec, the second on NixOS. */
const PKEXEC = ["/usr/bin/pkexec", "/run/wrappers/bin/pkexec"];
/** pkexec's exit code when the window was closed. */
const DISMISSED = 126;

const excerpt = (text: string) => text.trim().slice(0, 2000);
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export class ProtectionSetup extends Context.Service<
  ProtectionSetup,
  {
    readonly setup: Effect.Effect<BotProtectionSetup>;
    /** Starts it, for whoever asks; one already going on goes on. Does nothing while it is on. */
    readonly turnOn: Effect.Effect<void, BotProtectionError | ServerSettingsError>;
    /** Gives up while nothing changed yet. */
    readonly cancel: Effect.Effect<void>;
    readonly subscribe: Effect.Effect<PubSub.Subscription<void>, never, Scope.Scope>;
  }
>()("yunoo/protect/ProtectionSetup") {}

/** The system's pkexec, when a window of this machine's can ask for the password through it. */
const windowOpener = Effect.gen(function* () {
  const env = yield* HostProcess.Environment;
  const fs = yield* FileSystem.FileSystem;
  // A display forwarded over SSH is another machine's.
  if (!(env.WAYLAND_DISPLAY || env.DISPLAY) || env.SSH_CONNECTION) return undefined;
  const kernel = yield* fs
    .readFileString("/proc/sys/kernel/osrelease")
    .pipe(Effect.orElseSucceed(() => ""));
  // WSL shows windows, but has nothing that asks for a password.
  if (kernel.toLowerCase().includes("microsoft")) return undefined;
  for (const pkexec of PKEXEC) {
    if (yield* fs.exists(pkexec).pipe(Effect.orElseSucceed(() => false))) return pkexec;
  }
  return undefined;
});

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const settings = yield* ServerSettings.ServerSettingsService;
  const account = yield* BotAccount.BotAccount;
  const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
  const scope = yield* Scope.Scope;
  const context = yield* Effect.context<
    Effect.Services<ReturnType<typeof stageAgents>> | FileSystem.FileSystem | Path.Path
  >();
  const changes = yield* PubSub.sliding<void>(1);
  const one = yield* Semaphore.make(1);
  const { homedir, username } = NodeOS.userInfo();
  const supported =
    protects(yield* HostProcess.Platform) &&
    (yield* releaseTargets) !== undefined &&
    // The command wants the account Yunoo runs under, and none was tried as root.
    (yield* HostProcess.UserId) !== 0;

  const pkexec = supported ? yield* windowOpener : undefined;
  let turnOn: BotProtectionSetup["turnOn"] = !supported
    ? "none"
    : pkexec === undefined
      ? "command"
      : "window";
  let step: BotProtectionSetup["step"] = null;
  let failure: Failure | null = null;
  let running: Fiber.Fiber<void> | undefined;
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
   * The root script, started by polkit once its window got the password. The root shell then waits
   * for a word on its input: given up before, by the person or because this server stopped, it ends
   * there, and the machine is as it was.
   */
  const askAdministrator = Effect.fn("ProtectionSetup.askAdministrator")(function* (
    pkexec: string,
    folder: string,
  ) {
    const root = yield* spawner.spawn(
      ChildProcess.make(
        pkexec,
        [
          // Never a question on the terminal the server may have been started from.
          "--disable-internal-agent",
          "/bin/sh",
          "-c",
          `echo ${ALLOWED}\nread -r go || exit 1\n${ROOT_SCRIPT}`,
          "yunoo-protect",
          "on",
          username,
          ...(folder === "" ? [] : [folder]),
        ],
        {
          cwd: "/",
          // pkexec refuses a shell the machine doesn't list; its messages are read in English.
          env: { SHELL: "/bin/sh", LANGUAGE: "C", LC_ALL: "C" },
          extendEnv: true,
          forceKillAfter: "3 seconds",
        },
      ),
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
      goOn: Stream.run(Stream.encodeText(Stream.make("go\n")), root.stdin).pipe(
        Effect.andThen(ended),
      ),
    };
  });

  const noteOn = Effect.fn("ProtectionSetup.noteOn")(function* (out: string) {
    const file = path.join(stateDir, BotAccount.PROTECT_FILE);
    const offFile = path.join(stateDir, BotAccount.PROTECT_OFF_FILE);
    const earlier = yield* fs
      .readFileString(offFile)
      .pipe(Effect.flatMap(BotAccount.decodeProtectState), Effect.option);
    const state = yield* activatedState(username, out, earlier);
    // Whole or not at all: a file that doesn't read counts as protection on.
    yield* fs.writeFileString(`${file}.new`, BotAccount.protectStateJson(state));
    yield* fs.rename(`${file}.new`, file);
    yield* fs.remove(offFile, { force: true }).pipe(Effect.ignore);
  });

  const change = Effect.fn("ProtectionSetup.turnOn")(
    function* (pkexec: string) {
      yield* moveTo("preparing");
      const agents = yield* stage;
      yield* moveTo("password");
      const { goOn } = yield* askAdministrator(pkexec, agents.isNew ? agents.folder : "");
      // Root changes the machine from here: never given up halfway.
      yield* Effect.gen(function* () {
        yield* moveTo("applying");
        const { code, stdout, stderr } = yield* goOn;
        if (code !== 0) {
          return yield* new SetupFailure({
            reason: "failed",
            detail: excerpt(stderr) || `The administrator step ended with code ${code}.`,
          });
        }
        yield* noteOn(stdout);
        yield* unstage;
        const signIns = yield* account.signIns;
        yield* Effect.forEach(["claude", "codex", "gitHub"] as const, signIns.changed, {
          discard: true,
        });
      }).pipe(Effect.uninterruptible);
    },
    Effect.scoped,
    Effect.mapError((error) =>
      isSetupFailure(error)
        ? error
        : new SetupFailure({ reason: "failed", detail: excerpt(error.message) }),
    ),
    Effect.catch(
      Effect.fnUntraced(function* (error) {
        if (error.reason === "noWindow") {
          turnOn = "command";
          return;
        }
        failure = {
          reason: error.reason,
          detail: error.detail,
          at: DateTime.formatIso(yield* DateTime.now),
        };
        yield* Effect.logWarning("Protection did not go on.", { reason: error.reason });
      }),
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

  return ProtectionSetup.of({
    setup: Effect.sync(() => ({ turnOn, command, step, failure })),
    turnOn: one.withPermit(
      Effect.gen(function* () {
        if (!(yield* settings.getSettings).appsEnabled) {
          return yield* new BotProtectionError({ reason: "off" });
        }
        if (running !== undefined || (yield* account.isOn)) return;
        if (turnOn !== "window" || pkexec === undefined) {
          return yield* new BotProtectionError({ reason: "unavailable" });
        }
        failure = null;
        // The server's own: closing the page that asked, or its connection, doesn't end it.
        running = yield* change(pkexec).pipe(Effect.forkIn(scope));
      }),
    ),
    cancel: one.withPermit(
      Effect.suspend(() => {
        const current = running;
        return current === undefined || step === "applying"
          ? Effect.void
          : Fiber.interrupt(current).pipe(Effect.asVoid);
      }),
    ),
    subscribe: PubSub.subscribe(changes),
  });
});

export const layer = Layer.effect(ProtectionSetup, make).pipe(Layer.provide(FetchHttpClient.layer));
