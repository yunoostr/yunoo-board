/**
 * The server's side of scripts/protect-trial/cli.sh, for the Yunoo based in `$2`: does what `$1`
 * names as the server does it, and prints `ok`, `exit` or `failed` first, then what it found.
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { FetchHttpClient } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../src/config.ts";
import { spawnPiped } from "../src/process/SpawnWorker.ts";
import * as ProcessRunner from "../src/processRunner.ts";
import * as BotAccount from "../src/protect/BotAccount.ts";
import * as BotAgents from "../src/protect/BotAgents.ts";
import { chatFolder, type Given, givenBase, givenSkillFile } from "../src/protect/botFolders.ts";
import * as ProtectionSetup from "../src/protect/ProtectionSetup.ts";
import * as ModelManifest from "../src/provider/ModelManifest.ts";
import * as ServerSettings from "../src/serverSettings.ts";
import * as GitVcsDriver from "../src/vcs/GitVcsDriver.ts";
import * as VcsProcess from "../src/vcs/VcsProcess.ts";

const [mode, baseDir = "", target = "", ...rest] = process.argv.slice(2);

const timed = Effect.fn("trial.timed")(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const start = yield* Clock.currentTimeMillis;
  const result = yield* Effect.result(effect);
  return { result, ms: (yield* Clock.currentTimeMillis) - start };
});

/** The agent as the server launches it for a bot's turn in `cwd`, given `reads` as arguments. */
const turn = Effect.fn("trial.turn")(function* (
  threadId: string,
  cwd: string,
  reads: ReadonlyArray<string>,
) {
  const account = yield* BotAccount.BotAccount;
  yield* account.prepare({
    threadId,
    providerSessionId: "trial-session",
    botThread: true,
    driver: "claudeAgent",
    cwd,
  });
  const launch = account.launch({
    threadId,
    name: "claude",
    args: reads,
    env: { ...process.env, TRIAL_SET_BY_YUNOO: "yes" },
  });
  if (launch === undefined) return "failed: no launch as the bots";
  const where = BotAccount.botSpawnCwd(cwd);
  const input = BotAccount.botInput(launch.env, [], where.cwd);
  if (mode === "task" && (yield* HostProcess.Platform) === "win32") {
    // As Claude Code starts there; the rest goes the way Codex does.
    const piped = yield* Effect.promise(
      () =>
        new Promise<string>((resolve) => {
          const { command, args } = launch;
          const child = spawnPiped(command, args, { cwd: where.spawn, windowsHide: true }, input);
          let out = "";
          child.stdout.on("data", (chunk) => (out += String(chunk)));
          child.stderr.on("data", (chunk) => (out += String(chunk)));
          child.stdout.once("end", () => resolve(out));
          child.stdin.end();
        }),
    );
    return `ok ${cwd}\n${piped}`;
  }
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const said = yield* spawner.string(
    ChildProcess.make(launch.command, launch.args, {
      ...(where.spawn === undefined ? {} : { cwd: where.spawn }),
      additionalFds: {
        fd5: {
          type: "input",
          stream: Stream.make(new TextEncoder().encode(input)),
        },
      },
    }),
  );
  return `ok ${cwd}\n${said}`;
});

const program = Effect.gen(function* () {
  const path = yield* Path.Path;
  const { botsDir, stateDir } = yield* ServerConfig.ServerConfig;
  if (mode === "chat") {
    const fs = yield* FileSystem.FileSystem;
    const account = yield* BotAccount.BotAccount;
    const folder = path.join(botsDir, target);
    const chat = chatFolder(path, { botsDir, stateDir }, path.join(folder, "chat"));
    if (chat === undefined) return "failed: not a main chat";
    const given = givenBase(path, stateDir, target, folder);
    yield* account.ready("trial-chat", { botId: target, given, chat });
    const [soul, index, memory] = given.map(({ to }) => to);
    const notes = yield* fs.readDirectory(memory!);
    return yield* turn("trial-chat", chat.to, [
      soul!,
      index!,
      ...notes.map((name) => `${memory}/${name}`),
    ]);
  }
  if (mode === "agents") {
    yield* (yield* BotAgents.make()).check;
    return "ok";
  }
  if (mode === "window" || mode === "window-off") {
    const setup = yield* ProtectionSetup.make;
    const changes = yield* setup.subscribe;
    const way = mode === "window" ? setup.turnOn : setup.turnOff;
    const read = Effect.map(setup.setup, (all) =>
      mode === "window" ? all : { turnOn: all.turnOn, step: null, failure: null, ...all.turnOff },
    );
    yield* way;
    let now;
    do {
      yield* PubSub.take(changes);
      now = yield* read;
    } while (now.step !== null);
    const { failure, turnOn } = now;
    return failure === null ? `ok ${turnOn}` : `failed ${failure.reason}: ${failure.detail}`;
  }
  if (mode === "copy") {
    const account = yield* BotAccount.BotAccount;
    const { result, ms } = yield* timed(
      account.refreshCopy({ repository: target, projectId: "trial", timeout: Number(rest[0]) }),
    );
    return result._tag === "Success"
      ? `ok ${result.success.path}`
      : `failed ${ms} ${result.failure.reason}`;
  }
  if (mode === "task") {
    const account = yield* BotAccount.BotAccount;
    const threadId = "trial-task";
    const copy = yield* account.refreshCopy({ repository: target, projectId: "trial" });
    const tree = `${copy.path.replace(/\.git$/, "")}-tasks/${threadId}`;
    yield* account.addWorktree({ copy: copy.path, path: tree, branch: threadId, base: "main" });
    const draft = rest[0] === undefined ? undefined : path.join(rest[0], "SKILL.md");
    if (draft === undefined) return yield* turn(threadId, tree, []);
    const file = givenSkillFile(path, stateDir, "trial", draft);
    const given: ReadonlyArray<Given> = [
      { from: path.dirname(draft), to: path.dirname(file), skill: true },
    ];
    yield* account.ready(threadId, { botId: "trial", given });
    return yield* turn(threadId, tree, [file]);
  }
  const input = { operation: "trial", cwd: target, args: rest, allowNonZeroExit: true };
  const { result, ms } =
    mode === "vcs"
      ? yield* timed((yield* VcsProcess.VcsProcess).run({ ...input, command: "git" }))
      : yield* timed((yield* GitVcsDriver.GitVcsDriver).execute(input));
  return result._tag === "Success"
    ? `exit ${result.success.exitCode} ${ms}\n${result.success.stdout}${result.success.stderr}`
    : `failed ${ms} ${result.failure.message}`;
});

const config = ServerConfig.layerTest(baseDir, baseDir);
const botAccount = BotAccount.layer.pipe(
  Layer.provide(Layer.mergeAll(ProcessRunner.layer, config)),
);
Effect.runPromise(
  program.pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        GitVcsDriver.layer.pipe(Layer.provide(config)),
        botAccount,
        // What the daily update of the bots' agents needs.
        ProcessRunner.layer,
        FetchHttpClient.layer,
        ModelManifest.layerTest,
        ServerSettings.layerTest({ appsEnabled: true }),
      ).pipe(
        Layer.provideMerge(VcsProcess.layer),
        Layer.provideMerge(config),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
).then((line) => process.stdout.write(`${line}\n`));
