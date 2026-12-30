// @effect-diagnostics nodeBuiltinImport:off - CLI integration exercises the filesystem boundary.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NetService from "@yunoo/shared/Net";
import * as Deferred from "effect/Deferred";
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
import { OFFERED_AT_INSTALL, usedBy } from "./protect.ts";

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

const layer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  TestConsole.layer,
);

/** A Yunoo folder of the test's own: without one, a command opens the folder of whoever runs it. */
const makeBaseDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-protect-cli-"))),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

/** Runs `yunoo protect` over a Yunoo whose protection is on or off, and says what it left. */
const protect = (args: ReadonlyArray<string>, isOn: boolean, answer: Answer) =>
  Effect.gen(function* () {
    const baseDir = yield* makeBaseDir;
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
      Effect.match({ onFailure: (error) => error, onSuccess: () => undefined }),
      // As Ctrl-C does: the command is stopped, and what it does then waited for.
      Effect.raceFirst(Deferred.await(interrupted).pipe(Effect.as("interrupted"))),
      Effect.provide(spawner(spawned, answer, interrupted)),
      Effect.provideService(HostProcess.Platform, "linux"),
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
  }).pipe(Effect.scoped, Effect.provide(layer));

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

  it.effect.each([
    { said: "in trial-bots", shown: "GitHub connected as trial-bots." },
    { said: "out", shown: "GitHub not connected." },
    { said: "refused", shown: "GitHub expired." },
    { said: "missing", shown: "GitHub unknown (it did not answer, or GitHub CLI is missing)." },
  ])("shows the bots' sign-in to GitHub in its status: $said", ({ said, shown }) =>
    Effect.gen(function* () {
      const { logged } = yield* protect(["status"], true, ({ args }) => [
        0,
        "",
        args.includes("yunoo-bot") && args.includes("state") ? `${said}\n` : "",
      ]);
      assert.include(logged, "This account can start them.");
      assert.include(logged, shown);
    }),
  );
});

const said = (args: ReadonlyArray<string>) =>
  Command.runWith(cli, { version: "0.0.0" })(args).pipe(
    Effect.andThen(TestConsole.logLines),
    Effect.map((lines) => lines.join("\n")),
  );

describe("yunoo protect, to the installer and on other systems", () => {
  it.effect("tells the installer it can be offered, on one line of its help", () =>
    said(["protect", "--help"]).pipe(
      Effect.map((help) => assert.include(help, OFFERED_AT_INSTALL)),
      Effect.provide(layer),
    ),
  );

  it.effect("says in its status that it runs on Linux only", () =>
    makeBaseDir.pipe(
      Effect.flatMap((baseDir) => said(["protect", "status", "--base-dir", baseDir])),
      Effect.map((out) => assert.include(out, "Protection runs on Linux only for now")),
      Effect.scoped,
      Effect.provideService(HostProcess.Platform, "darwin"),
      Effect.provide(layer),
    ),
  );

  it("names the bots an agent is for only when it isn't for all of them", () => {
    const claude = (name: string) => ({ name, driver: ProviderDriverKind.make("claudeAgent") });
    const codex = (name: string) => ({ name, driver: ProviderDriverKind.make("codex") });
    assert.equal(usedBy("codex", undefined), "");
    assert.equal(usedBy("codex", []), "");
    assert.equal(usedBy("claude", [claude("A")]), "");
    assert.equal(usedBy("codex", [claude("A")]), "none of your bots uses it");
    assert.equal(usedBy("codex", [claude("A"), codex("B")]), "only B uses it");
    assert.equal(
      usedBy("codex", [claude("A"), codex("Milo"), codex("Kiki")]),
      "only Milo and Kiki use it",
    );
    assert.equal(
      usedBy("codex", [claude("A"), ...["B", "C", "D", "E", "F"].map(codex)]),
      "only B, C, D and 2 more use it",
    );
  });
});
