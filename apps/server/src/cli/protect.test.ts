// @effect-diagnostics nodeBuiltinImport:off - CLI integration exercises the filesystem boundary.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NetService from "@yunoo/shared/Net";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import * as CliError from "effect/cli/CliError";
import { ChildProcessSpawner } from "effect/process";

import { cli } from "../binCli.ts";

interface Spawned {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly options: { readonly detached?: boolean };
}

type Answer = (
  command: Spawned,
) => readonly [code: number, stderr: string, stdout?: string] | "interrupted";
/** What the root script was asked to do, if this command runs it. */
const asked = ({ args }: Spawned) => (args[3] === "yunoo-protect" ? args[4] : undefined);
/** Whether this command asks the bots' account for its GitHub key. */
const asksForKey = ({ args }: Spawned) => args.includes("yunoo-bot") && args.includes("key");

/** Nothing runs on this machine: `answer` gives each command's exit code and what it says. */
const spawner = (spawned: Array<Spawned>, answer: Answer, interrupted: Deferred.Deferred<void>) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((given) => {
      const command = given as Spawned;
      spawned.push(command);
      const answered = answer(command);
      const [code, stderr, stdout = ""] = answered === "interrupted" ? [0, ""] : answered;
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode:
            answered === "interrupted"
              ? Deferred.succeed(interrupted, undefined).pipe(Effect.andThen(Effect.never))
              : Effect.succeed(ChildProcessSpawner.ExitCode(code)),
          exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code) }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.encodeText(Stream.make(stdout)),
          stderr: Stream.encodeText(Stream.make(stderr)),
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        }),
      );
    }),
  );

const STATE = `{"account":"yunoo-bots","owner":"me","systemd":true,"since":"2026-12-29T00:00:00.000Z"}\n`;
const isUserError = Schema.is(CliError.UserError);
const REFUSED = [1, "sudo: 3 incorrect password attempts"] as const;

/** Runs `yunoo protect` over a Yunoo whose protection is on or off, and says what it left. */
const protect = (
  args: ReadonlyArray<string>,
  isOn: boolean,
  answer: Answer,
  kernel = "6.8.0-generic",
) =>
  Effect.gen(function* () {
    const baseDir = yield* Effect.acquireRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-protect-cli-"))),
      (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
    );
    const file = (name: string) => NodePath.join(baseDir, "userdata", name);
    NodeFS.mkdirSync(NodePath.join(baseDir, "userdata"));
    if (isOn) NodeFS.writeFileSync(file("protect.json"), STATE);
    const spawned: Array<Spawned> = [];
    const interrupted = yield* Deferred.make<void>();
    const error = yield* Command.runWith(cli, { version: "0.0.0" })([
      "protect",
      ...args,
      "--base-dir",
      baseDir,
    ]).pipe(
      Effect.flip,
      // As Ctrl-C does: the command is stopped, and what it does then waited for.
      Effect.raceFirst(Deferred.await(interrupted).pipe(Effect.as("interrupted"))),
      Effect.provide(spawner(spawned, answer, interrupted)),
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.updateService(FileSystem.FileSystem, (fs) => ({
        ...fs,
        readFileString: (at, encoding) =>
          at === "/proc/sys/kernel/osrelease"
            ? Effect.succeed(kernel)
            : fs.readFileString(at, encoding),
      })),
    );
    const read = (name: string) =>
      NodeFS.existsSync(file(name)) ? NodeFS.readFileSync(file(name), "utf8") : undefined;
    return {
      said: isUserError(error) ? error.userMessage : String(error),
      logged: (yield* TestConsole.logLines).join("\n"),
      asked: spawned.flatMap((command) => asked(command) ?? []),
      hasAskedForKey: spawned.some(asksForKey),
      sudo: spawned.filter(({ command }) => command === "sudo"),
      state: read("protect.json"),
      offState: read("protect.off.json"),
    };
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer, TestConsole.layer),
    ),
  );

// An administrator names an account instead, which other checks cover.
const isRoot = HostProcess.UserId.defaultValue() === 0;

describe.skipIf(HostProcess.Platform.defaultValue() === "win32" || isRoot)("yunoo protect", () => {
  it.effect("asks for the password on the terminal, and a refused one changes nothing", () =>
    Effect.gen(function* () {
      const result = yield* protect([], false, () => REFUSED);
      assert.include(result.said, "3 incorrect password attempts");
      assert.isUndefined(result.state);
      assert.deepEqual(
        result.sudo.map((command) => [asked(command), command.options.detached]),
        [["ready", false]],
      );
    }),
  );

  it.effect("refuses in WSL before asking for anything, but still turns off there", () =>
    Effect.gen(function* () {
      const kernel = "5.15.0-microsoft-standard-WSL2";
      const on = yield* protect([], false, () => [0, ""], kernel);
      assert.include(on.said, "isn't available in WSL");
      assert.include(on.said, "yunoo protect --off");
      assert.deepEqual(on.sudo, []);
      const off = yield* protect(["--off"], true, () => REFUSED, kernel);
      assert.deepEqual(off.asked, ["check"]);
      assert.include(off.said, "Protection is still on.");
    }),
  );

  it.effect("downloads nothing when the machine can't hold it, and says why", () =>
    Effect.gen(function* () {
      const why = "Every account on this computer can open /home/me. Close it, then try again.";
      const result = yield* protect([], false, () => [1, why]);
      assert.equal(result.said, why);
      assert.equal(result.sudo.length, 1);
      assert.isUndefined(result.state);
    }),
  );

  it.effect("stays on when --off is refused the password, and says so", () =>
    Effect.gen(function* () {
      const result = yield* protect(["--off"], true, () => REFUSED);
      assert.include(result.said, "3 incorrect password attempts");
      assert.include(result.said, "Protection is still on.");
      assert.equal(result.state, STATE);
      assert.isUndefined(result.offState);
      assert.deepEqual(result.asked, ["check"]);
      assert.equal(result.sudo.length, 1);
    }),
  );

  it.effect("stays on, the bots' GitHub key untouched, when --off would be refused", () =>
    Effect.gen(function* () {
      const result = yield* protect(["--off"], true, (command) =>
        asked(command) === "check" ? [1, "Protection is changing from another command"] : [0, ""],
      );
      assert.include(result.said, "Protection is changing from another command");
      assert.include(result.said, "Protection is still on.");
      assert.equal(result.state, STATE);
      assert.isUndefined(result.offState);
      assert.isFalse(result.hasAskedForKey);
    }),
  );

  it.effect("stays on when --off fails while the bots' account is still there", () =>
    Effect.gen(function* () {
      const result = yield* protect(["--off"], true, (command) =>
        asked(command) === "off"
          ? [1, "Could not remove the account yunoo-bots."]
          : [0, "", asksForKey(command) ? "out\n" : ""],
      );
      assert.include(result.said, "Could not remove the account yunoo-bots.");
      assert.include(result.said, "Protection is still on.");
      assert.include(result.said, "already signed out of GitHub, as said above");
      assert.include(result.logged, "The bots have no sign-in to GitHub");
      assert.deepEqual(result.asked, ["check", "off"]);
      assert.equal(result.state, STATE);
      assert.isUndefined(result.offState);
    }),
  );

  it.effect("stays on when stopped while it takes the GitHub key back", () =>
    Effect.gen(function* () {
      const result = yield* protect(["--off"], true, (command) =>
        asksForKey(command) ? "interrupted" : [0, ""],
      );
      assert.equal(result.said, "interrupted");
      assert.deepEqual(result.asked, ["check"]);
      assert.equal(result.state, STATE);
      assert.isUndefined(result.offState);
    }),
  );

  it.effect("says to finish it when --off fails once that account is gone", () =>
    Effect.gen(function* () {
      let isGone = false;
      const result = yield* protect(["--off"], true, (command) => {
        if (asked(command) === "off") isGone = true;
        if (isGone) return [1, "stopped"];
        return [0, "", asksForKey(command) ? "out\n" : ""];
      });
      assert.include(result.said, "Run this again to finish turning protection off.");
      assert.include(result.said, "already signed out of GitHub, as said above");
      assert.isUndefined(result.state);
      assert.equal(result.offState, STATE);
    }),
  );
});
