// @effect-diagnostics nodeBuiltinImport:off globalFetchInEffect:off - The stand-in agents are real programs.
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BOTS_SIGN_IN_ERROR_CODES,
  BOTS_SIGN_IN_INSTANCE_IDS,
  type ProviderAuthState,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { PROTECT_FILE, protectStateJson } from "./BotAccount.ts";
import * as BotSignIn from "./BotSignIn.ts";
import { AGENT_PROGRAMS, BOTS_AGENTS } from "./scripts.ts";
import { makeSignIns } from "./signIns.ts";

const STAND_INS = NodeURL.fileURLToPath(
  new URL("../../../../scripts/protect-trial/sign-in.cjs", import.meta.url),
);
const TOKEN = `sk-ant-oat01-${"fake".repeat(10)}`;

/**
 * A machine under protection whose `sudo` runs what it is given in the bots' home of the test, with
 * stand-ins for both agents. `commands` holds every argument seen, as the machine's process list.
 */
const machine = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bot-sign-in-" });
  const home = path.join(root, "home");
  const agents = path.join(root, "agents");
  const config = ServerConfig.layerTest(root, root);
  const { stateDir } = yield* ServerConfig.ServerConfig.pipe(Effect.provide(config));
  yield* fs.makeDirectory(home);
  yield* fs.makeDirectory(stateDir, { recursive: true });
  const code = NodeFS.readFileSync(STAND_INS, "utf8");
  for (const agent of ["claude", "codex"] as const) {
    const program = path.join(agents, agent, "1.0.0", AGENT_PROGRAMS[agent]);
    yield* fs.makeDirectory(path.dirname(program), { recursive: true });
    yield* fs.writeFileString(program, `#!${process.execPath}\n${code}`, { mode: 0o755 });
    yield* fs.symlink("1.0.0", path.join(agents, agent, "current"));
  }
  const protect = (isOn: boolean) =>
    isOn
      ? fs.writeFileString(
          path.join(stateDir, PROTECT_FILE),
          protectStateJson({
            account: "yunoo-bots",
            owner: "owner",
            systemd: false,
            since: "2026-12-29T00:00:00.000Z",
          }),
        )
      : fs.remove(path.join(stateDir, PROTECT_FILE));
  yield* protect(true);

  const real = yield* ChildProcessSpawner.ChildProcessSpawner;
  const commands: Array<string> = [];
  const spawner = ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command) || command.command !== "sudo") {
      return real.spawn(command);
    }
    const args = command.args.map((arg) => (Redacted.isRedacted(arg) ? Redacted.value(arg) : arg));
    commands.push(args.join(" "));
    const [program = "", ...rest] = args
      .slice(args.indexOf("--") + 1)
      .map((arg) => arg.replaceAll(BOTS_AGENTS, agents));
    return real.spawn(
      ChildProcess.make(program, rest, {
        ...command.options,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
        extendEnv: false,
      }),
    );
  });
  const layer = ProcessRunner.layer.pipe(
    Layer.provideMerge(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner)),
  );
  const signIns = yield* makeSignIns(stateDir, Effect.succeed("yunoo-bots")).pipe(
    Effect.provide(layer),
  );
  const { controller } = yield* BotSignIn.make(signIns, "yunoo-bot-test-").pipe(
    Effect.provide([layer, config]),
  );
  /** The stand-in service, once it listens. */
  const service = Effect.gen(function* () {
    const program = path.join(root, "service.cjs");
    yield* fs.writeFileString(program, code);
    const handle = yield* real.spawn(ChildProcess.make(process.execPath, [program]));
    const port = yield* handle.stdout.pipe(Stream.decodeText(), Stream.runHead);
    yield* fs.writeFileString(path.join(home, "sign-in-port"), Option.getOrThrow(port));
    return `http://127.0.0.1:${Option.getOrThrow(port).trim()}`;
  });
  return { fs, path, home, commands, protect, signIns, controller, service };
});

const until = (
  states: Stream.Stream<ProviderAuthState>,
  isWanted: (state: ProviderAuthState) => boolean,
) => states.pipe(Stream.filter(isWanted), Stream.runHead, Effect.map(Option.getOrThrow));

const provided = Effect.provide([NodeServices.layer, NodeCrypto.layer]);
const claudeId = BOTS_SIGN_IN_INSTANCE_IDS.claude;
const isWaiting = (state: ProviderAuthState) => state.interaction != null;
const isOver = ({ phase }: ProviderAuthState) => phase === "succeeded" || phase === "failed";

it.live("signs the bots in to Claude Code with the page's code, in their home alone", () =>
  Effect.gen(function* () {
    const { fs, path, home, commands, signIns, controller, service } = yield* machine;
    yield* service;
    const auth = controller(claudeId)!;
    assert.equal(yield* signIns.state("claude"), "notConnected");
    assert.deepInclude(yield* signIns.refusal("claude"), { code: BOTS_SIGN_IN_ERROR_CODES.claude });

    // A code the service refuses, then a good one. "server" would wait for a browser here.
    for (const [code, phase] of [
      ["BAD-CODE", "failed"],
      ["GOOD-CODE", "succeeded"],
    ] as const) {
      yield* auth.start("owner", undefined, undefined, undefined, "server");
      const { flowId, interaction } = yield* until(auth.subscribe("owner"), isWaiting);
      assert.deepInclude(interaction, { type: "browser", acceptsCallback: true });
      // Another device sees that a sign-in goes on, and nothing to finish it with.
      const seen = yield* until(auth.subscribe("another"), () => true);
      assert.deepInclude(seen, { interaction: null, authorizationUrl: null, flowId: null });
      yield* auth.complete("owner", { flowId: flowId!, callbackUrl: code });
      const end = yield* until(auth.subscribe("owner"), isOver);
      assert.equal(end.phase, phase);
      assert.notInclude(JSON.stringify(end), code);
    }
    assert.isTrue(yield* fs.exists(path.join(home, ".claude/.credentials.json")));
    assert.equal(yield* signIns.state("claude"), "connected");
    assert.isUndefined(yield* signIns.refusal("claude"));
    assert.notMatch(commands.join("\n"), /GOOD-CODE|FAKE-SECRET|owner/);

    // A turn found it refused: it no longer lets turns start, a restart included, until the bots
    // sign in again.
    const files = signIns.files("claude");
    yield* signIns.failed("claude", files);
    assert.equal(yield* signIns.state("claude"), "expired");
    assert.match((yield* signIns.refusal("claude"))!.message, /has expired/);
    // Signed in again from a terminal, which tells the server nothing: the next turn finds out.
    yield* fs.writeFileString(path.join(home, ".claude/.credentials.json"), "another sign-in");
    assert.isUndefined(yield* signIns.refusal("claude"));
    assert.equal(yield* signIns.state("claude"), "connected");
    // An agent still on the earlier sign-in says nothing of this one.
    yield* signIns.failed("claude", files);
    assert.equal(yield* signIns.state("claude"), "connected");

    yield* auth.logout(Effect.void);
    assert.equal(yield* signIns.state("claude"), "notConnected");
  }).pipe(Effect.scoped, provided),
);

it.live("signs the bots in to Claude Code with a token, which shows nowhere", () =>
  Effect.gen(function* () {
    const { fs, path, home, commands, signIns, controller, service } = yield* machine;
    yield* service;
    const auth = controller(claudeId)!;
    const file = path.join(home, ".claude/yunoo-oauth-token");
    const answer = Effect.fnUntraced(function* (token: string) {
      const { flowId, interaction } = yield* until(auth.subscribe("owner"), isWaiting);
      return yield* auth.respond!("owner", {
        instanceId: claudeId,
        flowId: flowId!,
        interactionId: interaction!.id,
        response: { type: "credentials", values: { token } },
      });
    });
    yield* auth.start("owner", undefined, "token");
    const refused = yield* Effect.flip(answer("not-a-token"));
    assert.match(refused.message, /starts with sk-ant-oat/);
    assert.notInclude(JSON.stringify(refused), "not-a-token");
    // As a terminal wraps it.
    yield* answer(`${TOKEN.slice(0, 30)}\n${TOKEN.slice(30)}`);
    const end = yield* until(auth.subscribe("owner"), isOver);
    assert.equal(end.phase, "succeeded");
    assert.equal(yield* fs.readFileString(file), TOKEN);
    assert.equal((yield* fs.stat(file)).mode & 0o777, 0o600);
    assert.equal(yield* signIns.state("claude"), "connected");
    assert.notInclude(commands.join("\n") + JSON.stringify(end), "sk-ant");

    // Signing in with an account replaces it: the agent would go on using the token.
    yield* auth.start("owner");
    const { flowId } = yield* until(auth.subscribe("owner"), isWaiting);
    yield* auth.complete("owner", { flowId: flowId!, callbackUrl: "GOOD-CODE" });
    yield* until(auth.subscribe("owner"), (state) => state.phase === "succeeded");
    assert.isFalse(yield* fs.exists(file));
    assert.equal(yield* signIns.state("claude"), "connected");
  }).pipe(Effect.scoped, provided),
);

it.live("signs the bots in to Codex with a device code, and out", () =>
  Effect.gen(function* () {
    const { fs, path, home, signIns, controller, service } = yield* machine;
    const address = yield* service;
    const auth = controller(BOTS_SIGN_IN_INSTANCE_IDS.codex)!;
    assert.equal(yield* signIns.state("codex"), "notConnected");
    yield* auth.start("owner");
    const { interaction } = yield* until(auth.subscribe("owner"), isWaiting);
    assert.deepInclude(interaction, { type: "deviceCode", userCode: "TRIAL-CODE" });
    yield* Effect.promise(() => fetch(`${address}/approve`));
    const end = yield* until(auth.subscribe("owner"), isOver);
    assert.equal(end.phase, "succeeded");
    assert.equal(yield* signIns.state("codex"), "connected");
    yield* auth.logout(Effect.void);
    assert.isFalse(yield* fs.exists(path.join(home, ".codex/auth.json")));
    assert.equal(yield* signIns.state("codex"), "notConnected");
  }).pipe(Effect.scoped, provided),
);

it.live("starts nothing while protection is off, and leaves no program behind a cancel", () =>
  Effect.gen(function* () {
    const { commands, protect, controller } = yield* machine;
    const auth = controller(claudeId)!;
    yield* auth.start("owner");
    const { flowId } = yield* until(auth.subscribe("owner"), isWaiting);
    const run = /YUNOO_BOT_RUN=(\S+)/.exec(commands.join("\n"))![1]!;
    yield* auth.cancel("owner", flowId!);
    yield* until(auth.subscribe("owner"), ({ phase }) => phase === "cancelled");
    assert.isTrue(commands.some((command) => command.endsWith(`${run} plain`)));

    yield* protect(false);
    commands.length = 0;
    const refused = yield* Effect.flip(auth.start("owner"));
    assert.match(refused.message, /Protection is off/);
    yield* Effect.flip(auth.logout(Effect.void));
    assert.deepStrictEqual(commands, []);
  }).pipe(Effect.scoped, provided),
);
