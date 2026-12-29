// @effect-diagnostics nodeBuiltinImport:off - the account Yunoo runs under comes from the OS.
import * as NodeOS from "node:os";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BotProtectionSetup } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientError } from "effect/http";
import { ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotAccountTestkit from "./BotAccount.testkit.ts";
import * as ProtectionSetup from "./ProtectionSetup.ts";
import { BOTS_AGENTS } from "./scripts.ts";

/** Nothing newer than the agents already there is found. */
const offline = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request, description: "offline" }),
      }),
    ),
  ),
);

/** polkit's window: the test plays the person, then the root script. */
const makeWindow = Effect.gen(function* () {
  const opened = yield* Deferred.make<ReadonlyArray<string>>();
  const allowed = yield* Deferred.make<void>();
  const ended = yield* Deferred.make<{ code: number; stdout?: string; stderr?: string }>();
  const heard: Array<string> = [];
  let isClosed = false;
  const spawner = ChildProcessSpawner.make((given) =>
    Effect.gen(function* () {
      const { command, args } = given as unknown as { command: string; args: Array<string> };
      if (command !== "/usr/bin/pkexec") return yield* Effect.die(`${command} was started.`);
      yield* Effect.addFinalizer(() => Effect.sync(() => (isClosed = true)));
      yield* Deferred.succeed(opened, args);
      const end = Deferred.await(ended);
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: end.pipe(Effect.map(({ code }) => ChildProcessSpawner.ExitCode(code))),
        exitStatus: end.pipe(
          Effect.map(({ code }) => ({
            _tag: "Exited" as const,
            code: ChildProcessSpawner.ExitCode(code),
          })),
        ),
        isRunning: Effect.succeed(!isClosed),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.forEach((chunk: Uint8Array) =>
          Effect.sync(() => heard.push(new TextDecoder().decode(chunk))),
        ),
        stdout: Stream.concat(
          Stream.fromEffect(
            Effect.raceFirst(
              Deferred.await(allowed).pipe(Effect.as("yunoo-allowed\n")),
              end.pipe(Effect.as("")),
            ),
          ).pipe(Stream.filter((text) => text !== "")),
          Stream.fromEffect(end.pipe(Effect.map(({ stdout }) => stdout ?? ""))),
        ).pipe(Stream.encodeText),
        stderr: Stream.fromEffect(end.pipe(Effect.map(({ stderr }) => stderr ?? ""))).pipe(
          Stream.encodeText,
        ),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );
  return { spawner, opened, allowed, ended, heard, isClosed: () => isClosed };
});
type Window = Effect.Success<typeof makeWindow>;

const DESKTOP = { PATH: "/usr/bin:/bin", WAYLAND_DISPLAY: "wayland-0" };

interface Machine {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly uid?: number;
  readonly appsEnabled?: boolean;
  readonly isOn?: boolean;
  /** Where its pkexec is. */
  readonly pkexec?: string;
  /** Whether the bots' agents are there already. */
  readonly hasAgents?: boolean;
}

/** Protection's setup on a machine with that window, and what it left in Yunoo's state folder. */
const onMachine = <A, E>(
  machine: Machine,
  use: (given: {
    readonly service: ProtectionSetup.ProtectionSetup["Service"];
    readonly window: Window;
    readonly read: (name: string) => Effect.Effect<string | null>;
    readonly write: (name: string, text: string) => Effect.Effect<void>;
    readonly until: (
      wanted: (setup: BotProtectionSetup) => boolean,
    ) => Effect.Effect<BotProtectionSetup>;
    /** The server stops. */
    readonly stop: Effect.Effect<void>;
  }) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const window = yield* makeWindow;
    const baseDir = yield* fs.makeTempDirectoryScoped();
    // Another one, on the PATH.
    const bin = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(path.join(bin, "pkexec"), "", { mode: 0o755 });
    const stateDir = path.join(baseDir, "userdata");
    yield* fs.makeDirectory(stateDir);
    const env = machine.env ?? DESKTOP;
    const spawner = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, window.spawner);
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    const service = yield* ProtectionSetup.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          BotAccountTestkit.layerTest({
            bound: () => false,
            runsAsOwner: () => true,
            release: () => {},
            launch: () => undefined,
            isOn: Effect.succeed(machine.isOn ?? false),
          }),
          ServerSettings.layerTest({ appsEnabled: machine.appsEnabled ?? true }),
          Layer.succeed(ServerConfig.ServerConfig, { baseDir, stateDir } as never),
          offline,
          ProcessRunner.layer.pipe(Layer.provide(spawner)),
          spawner,
        ),
      ),
      Effect.provideService(FileSystem.FileSystem, {
        ...fs,
        readLink: (link) =>
          link.startsWith(BOTS_AGENTS) && machine.hasAgents !== false
            ? Effect.succeed("1.0.0")
            : fs.readLink(link),
        exists: (at) =>
          at.startsWith(BOTS_AGENTS)
            ? Effect.succeed(machine.hasAgents !== false)
            : at.endsWith("/pkexec")
              ? Effect.succeed(at === (machine.pkexec ?? "/usr/bin/pkexec"))
              : fs.exists(at),
      }),
      Effect.provideService(Scope.Scope, scope),
      Effect.provideService(HostProcess.Platform, machine.platform ?? "linux"),
      Effect.provideService(HostProcess.Architecture, "x64"),
      Effect.provideService(HostProcess.UserId, machine.uid ?? 1000),
      Effect.provideService(HostProcess.Environment, { ...env, PATH: `${bin}:${env.PATH}` }),
    );
    const file = (name: string) => path.join(stateDir, name);
    return yield* use({
      service,
      window,
      read: (name) => fs.readFileString(file(name)).pipe(Effect.orElseSucceed(() => null)),
      write: (name, text) => fs.writeFileString(file(name), text).pipe(Effect.orDie),
      until: (wanted) =>
        Effect.gen(function* () {
          const changes = yield* service.subscribe;
          let now = yield* service.setup;
          while (!wanted(now)) {
            yield* PubSub.take(changes);
            now = yield* service.setup;
          }
          return now;
        }).pipe(Effect.scoped),
      stop: Scope.close(scope, Exit.void),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect.each([
  ["a desktop session", {}, "window"],
  ["NixOS", { pkexec: "/run/wrappers/bin/pkexec" }, "window"],
  ["a desktop whose system has no pkexec", { pkexec: "/home/me/bin/pkexec" }, "command"],
  ["a server without a screen", { env: { PATH: "/usr/bin" } }, "command"],
  ["a screen forwarded over SSH", { env: { ...DESKTOP, SSH_CONNECTION: "a b" } }, "command"],
  ["macOS", { platform: "darwin" }, "none"],
  ["Windows", { platform: "win32" }, "none"],
  ["Yunoo running as root", { uid: 0 }, "none"],
] as const satisfies ReadonlyArray<readonly [string, Machine, BotProtectionSetup["turnOn"]]>)(
  "says what %s can do",
  ([, machine, turnOn]) =>
    onMachine(machine, ({ service }) =>
      Effect.gen(function* () {
        assert.equal((yield* service.setup).turnOn, turnOn);
        if (turnOn !== "window") {
          assert.include((yield* Effect.flip(service.turnOn)).message, "by itself");
        }
      }),
    ),
);

const isAsking = ({ step }: BotProtectionSetup) => step === "password";
const isOver = ({ step }: BotProtectionSetup) => step === null;

it.effect("goes on once the window got the password, which Yunoo never sees", () =>
  onMachine({}, ({ service, window, read, until }) =>
    Effect.gen(function* () {
      yield* service.turnOn;
      yield* until(isAsking);
      const args = yield* Deferred.await(window.opened);
      assert.deepEqual(args.slice(0, 3), ["--disable-internal-agent", "/bin/sh", "-c"]);
      assert.deepEqual(args.slice(4, 6), ["yunoo-protect", "on"]);
      // Asked again from another page: still one window.
      yield* service.turnOn;
      assert.deepEqual(window.heard, []);
      yield* Deferred.succeed(window.allowed, undefined);
      yield* until(({ step }) => step === "applying");
      // Too late to give up: root is changing the machine.
      yield* service.cancel;
      assert.equal((yield* service.setup).step, "applying");
      yield* Deferred.succeed(window.ended, { code: 0, stdout: "systemd=yes\n" });
      const { failure } = yield* until(isOver);
      assert.isNull(failure);
      assert.deepEqual(window.heard, ["go\n"]);
      assert.include((yield* read("protect.json")) ?? "", '"systemd": true');
      assert.isNull(yield* read("protect.json.new"));
    }),
  ),
);

it.effect("is the same activation after an off that left chats behind", () =>
  onMachine({}, ({ service, window, read, write, until }) =>
    Effect.gen(function* () {
      const owner = NodeOS.userInfo().username;
      yield* write(
        "protect.off.json",
        JSON.stringify({ account: "yunoo-bots", owner, systemd: true, since: "2026-12-01" }),
      );
      yield* service.turnOn;
      yield* until(isAsking);
      yield* Deferred.succeed(window.allowed, undefined);
      yield* until(({ step }) => step === "applying");
      yield* Deferred.succeed(window.ended, { code: 0, stdout: "systemd=no\n" });
      yield* until(isOver);
      assert.include((yield* read("protect.json")) ?? "", '"since": "2026-12-01"');
      assert.isNull(yield* read("protect.off.json"));
    }),
  ),
);

it.effect.each([
  [
    "the window closed",
    { code: 126, stderr: "Error executing command as another user: Request dismissed" },
    "refused",
  ],
  [
    "a person who isn't an administrator",
    { code: 127, stderr: "Error executing command as another user: Not authorized" },
    "notAllowed",
  ],
  ["pkexec that breaks", { code: 127, stderr: "Cannot run program" }, "failed"],
] as const)("changes nothing for %s", ([, end, reason]) =>
  onMachine({}, ({ service, window, read, until }) =>
    Effect.gen(function* () {
      yield* service.turnOn;
      yield* until(isAsking);
      yield* Deferred.succeed(window.ended, end);
      const { failure, turnOn } = yield* until(isOver);
      assert.equal(failure?.reason, reason);
      assert.equal(failure?.detail, end.stderr);
      // It can be tried again.
      assert.equal(turnOn, "window");
      assert.deepEqual(window.heard, []);
      assert.isNull(yield* read("protect.json"));
    }),
  ),
);

it.effect("gives the command where the session has no window for the password after all", () =>
  onMachine({}, ({ service, window, until }) =>
    Effect.gen(function* () {
      yield* service.turnOn;
      yield* until(isAsking);
      yield* Deferred.succeed(window.ended, {
        code: 127,
        stderr: "Error executing command as another user: No authentication agent found.",
      });
      const { failure, turnOn, command } = yield* until(isOver);
      assert.isNull(failure);
      assert.equal(turnOn, "command");
      assert.match(command, /^yunoo protect --base-dir '/);
    }),
  ),
);

it.effect("stays off, with why, when the root script fails", () =>
  onMachine({}, ({ service, window, read, until }) =>
    Effect.gen(function* () {
      yield* service.turnOn;
      yield* until(isAsking);
      yield* Deferred.succeed(window.allowed, undefined);
      yield* Deferred.succeed(window.ended, { code: 1, stderr: "Could not create the account.\n" });
      const { failure } = yield* until(isOver);
      assert.deepInclude(failure, { reason: "failed", detail: "Could not create the account." });
      assert.isNull(yield* read("protect.json"));
    }),
  ),
);

it.effect("gives up when asked, without a word to root", () =>
  onMachine({}, ({ service, window, read, until }) =>
    Effect.gen(function* () {
      yield* service.turnOn;
      yield* until(isAsking);
      yield* Deferred.await(window.opened);
      yield* service.cancel;
      const { failure, step } = yield* service.setup;
      assert.isNull(step);
      assert.isNull(failure);
      assert.isTrue(window.isClosed());
      assert.deepEqual(window.heard, []);
      assert.isNull(yield* read("protect.json"));
    }),
  ),
);

it.effect("gives up after ten minutes without a password", () =>
  onMachine({}, ({ service, window, read, until }) =>
    Effect.gen(function* () {
      yield* service.turnOn;
      yield* Deferred.await(window.opened);
      yield* TestClock.adjust("10 minutes");
      assert.equal((yield* until(isOver)).failure?.reason, "noAnswer");
      assert.deepEqual(window.heard, []);
      assert.isNull(yield* read("protect.json"));
    }),
  ),
);

it.effect("gives up when the server stops before the password", () =>
  onMachine({}, ({ service, window, read, until, stop }) =>
    Effect.gen(function* () {
      yield* service.turnOn;
      yield* until(isAsking);
      yield* Deferred.await(window.opened);
      yield* stop;
      assert.isTrue(window.isClosed());
      assert.deepEqual(window.heard, []);
      assert.isNull(yield* read("protect.json"));
    }),
  ),
);

it.effect("says when the bots' agents can't be downloaded, before any window", () =>
  onMachine({ hasAgents: false }, ({ service, window, until }) =>
    Effect.gen(function* () {
      yield* service.turnOn;
      const { failure } = yield* until(({ step, failure }) => step === null && failure !== null);
      assert.equal(failure?.reason, "download");
      assert.isFalse(yield* Deferred.isDone(window.opened));
    }),
  ),
);

it.effect("does nothing while apps are off, or protection is on", () =>
  Effect.gen(function* () {
    yield* onMachine({ appsEnabled: false }, ({ service }) =>
      Effect.flip(service.turnOn).pipe(
        Effect.map((error) => assert.include(error.message, "turned off")),
      ),
    );
    yield* onMachine({ isOn: true }, ({ service }) =>
      Effect.gen(function* () {
        yield* service.turnOn;
        assert.isNull((yield* service.setup).step);
      }),
    );
  }),
);
