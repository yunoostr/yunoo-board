// @effect-diagnostics nodeBuiltinImport:off - CLI integration exercises the filesystem boundary.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NetService from "@yunoo/shared/Net";
import * as Effect from "effect/Effect";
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

/** Nothing runs on this machine: `answer` gives each command's exit code and what it says. */
const spawner = (
  spawned: Array<Spawned>,
  answer: (command: Spawned) => readonly [code: number, stderr: string],
) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((given) => {
      const command = given as Spawned;
      spawned.push(command);
      const [code, stderr] = answer(command);
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
          exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code) }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.empty,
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
  answer: (command: Spawned) => readonly [code: number, stderr: string],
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
    const error = yield* Command.runWith(cli, { version: "0.0.0" })([
      "protect",
      ...args,
      "--base-dir",
      baseDir,
    ]).pipe(
      Effect.flip,
      Effect.provide(spawner(spawned, answer)),
      Effect.provideService(HostProcess.Platform, "linux"),
    );
    const read = (name: string) =>
      NodeFS.existsSync(file(name)) ? NodeFS.readFileSync(file(name), "utf8") : undefined;
    return {
      said: isUserError(error) ? error.userMessage : String(error),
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
        result.sudo.map(({ args, options }) => [args[0], options.detached]),
        [["/bin/true", false]],
      );
    }),
  );

  it.effect("stays on when --off is refused the password, and says so", () =>
    Effect.gen(function* () {
      const result = yield* protect(["--off"], true, () => REFUSED);
      assert.include(result.said, "3 incorrect password attempts");
      assert.include(result.said, "Protection is still on.");
      assert.equal(result.state, STATE);
      assert.isUndefined(result.offState);
      assert.equal(result.sudo.length, 1);
    }),
  );

  it.effect("stays on when --off fails while the bots' account is still there", () =>
    Effect.gen(function* () {
      const result = yield* protect(["--off"], true, ({ args }) =>
        args[0] === "/bin/sh" ? [1, "Could not remove the account yunoo-bots."] : [0, ""],
      );
      assert.include(result.said, "Could not remove the account yunoo-bots.");
      assert.include(result.said, "Protection is still on.");
      assert.equal(result.state, STATE);
      assert.isUndefined(result.offState);
    }),
  );

  it.effect("says to finish it when --off fails once that account is gone", () =>
    Effect.gen(function* () {
      const result = yield* protect(["--off"], true, ({ command, args }) =>
        command === "id" || args[0] === "/bin/sh" ? [1, "stopped"] : [0, ""],
      );
      assert.include(result.said, "Run this again to finish turning protection off.");
      assert.isUndefined(result.state);
      assert.equal(result.offState, STATE);
    }),
  );
});
