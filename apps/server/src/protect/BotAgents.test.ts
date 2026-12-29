// @effect-diagnostics nodeBuiltinImport:off -- checksums of what the fake publisher serves.
import * as NodeCrypto from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as ServerSettings from "../serverSettings.ts";
import { lookupRelease, stageRelease } from "./agentReleases.ts";
import * as BotAccount from "./BotAccount.ts";
import * as BotAgents from "./BotAgents.ts";
import { AGENTS_USED_SCRIPT } from "./scripts.ts";

const sha256 = (bytes: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");
const program = (version: string) => `#!/bin/sh\necho ${version}\n`;

/** The publishers: `claude` is the latest version, and what it serves for that version. */
const publisher = {
  claude: "2.1.400",
  body: undefined as string | undefined,
  offline: false,
  codex: new Uint8Array(),
  codexSha: "",
  asked: [] as Array<string>,
};
const http = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.sync(() => {
      const { url } = request;
      publisher.asked.push(url);
      const answer = (body: string | Blob | null, status = 200) =>
        HttpClientResponse.fromWeb(request, new Response(body, { status }));
      if (publisher.offline) return answer(null, 503);
      const version = publisher.claude;
      if (url.endsWith("/latest") && url.includes("claude")) return answer(`${version}\n`);
      if (url.endsWith("/manifest.json")) {
        const file = program(version);
        const linux = { binary: "claude", checksum: sha256(file), size: file.length };
        const windows = { binary: "claude.exe", checksum: sha256("windows"), size: 7 };
        const platforms = { "linux-x64": linux, "win32-x64": windows };
        return answer(JSON.stringify({ version, platforms }));
      }
      if (url.endsWith("/linux-x64/claude")) return answer(publisher.body ?? program(version));
      if (url.startsWith("https://registry.npmjs.org/")) {
        return answer(JSON.stringify({ version: "0.190.0" }));
      }
      if (url.endsWith("SHA256SUMS")) {
        return answer(`${publisher.codexSha}  codex-package-x86_64-unknown-linux-musl.tar.gz\n`);
      }
      if (url.endsWith(".tar.gz")) return answer(new Blob([new Uint8Array(publisher.codex)]));
      return answer(null, 404);
    }),
  ),
);

/** Runs the scripts here, as this account, in the place of sudo: the programs in use are `used`. */
const bots = { used: "", starts: true };
const runner = Layer.effect(
  ProcessRunner.ProcessRunner,
  Effect.gen(function* () {
    const real = yield* ProcessRunner.make();
    return ProcessRunner.ProcessRunner.of({
      run: (input) => {
        if (input.command !== "sudo") return real.run(input);
        const [shell, ...args] = input.args.slice(input.args.indexOf("--") + 1);
        const script = args[1] === AGENTS_USED_SCRIPT ? `echo "${bots.used}"` : args[1]!;
        return real.run({
          ...input,
          command: shell!,
          args:
            bots.starts || args[1] === AGENTS_USED_SCRIPT
              ? ["-c", script, ...args.slice(2)]
              : ["-c", "exit 1"],
        });
      },
    });
  }),
);

const layer = Layer.mergeAll(
  runner,
  http,
  ServerSettings.layerTest(),
  Layer.succeed(
    ModelManifest.ModelManifest,
    ModelManifest.ModelManifest.of({
      current: Effect.succeed(ModelManifest.BUNDLED_MODEL_MANIFEST),
      refresh: Effect.succeed(ModelManifest.BUNDLED_MODEL_MANIFEST),
      forceRefresh: Effect.succeed(ModelManifest.BUNDLED_MODEL_MANIFEST),
      refreshOnDemand: Effect.succeed(ModelManifest.BUNDLED_MODEL_MANIFEST),
      refreshInBackground: Effect.void,
    }),
  ),
).pipe(
  Layer.provideMerge(
    Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-bot-agents-" })),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.succeed(HostProcess.Platform, "linux"),
      Layer.succeed(HostProcess.Architecture, "x64"),
    ),
  ),
  Layer.provideMerge(NodeServices.layer),
);

/** Protection on, with Claude Code 2.1.300 and Codex 0.170.0 already there for the bots. */
const protectedMachine = Effect.gen(function* () {
  Object.assign(publisher, { claude: "2.1.400", body: undefined, offline: false, asked: [] });
  Object.assign(bots, { used: "", starts: true });
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  yield* fs.makeDirectory(stateDir, { recursive: true });
  yield* fs.writeFileString(
    path.join(stateDir, BotAccount.PROTECT_FILE),
    BotAccount.protectStateJson({
      account: "yunoo-bots",
      owner: "anna",
      systemd: false,
      since: "2026-12-29T00:00:00.000Z",
    }),
  );
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-agents-" });
  const add = Effect.fnUntraced(function* (agent: "claude" | "codex", version: string) {
    const folder = path.join(root, agent, version, agent === "codex" ? "bin" : "");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(path.join(folder, agent), program(version), { mode: 0o755 });
  });
  yield* add("claude", "2.1.300");
  yield* add("codex", "0.190.0");
  yield* fs.symlink("2.1.300", path.join(root, "claude", "current"));
  yield* fs.symlink("0.190.0", path.join(root, "codex", "current"));
  const claude = BotAgents.installedVersion("claude", root).pipe(Effect.map(Option.getOrNull));
  return { fs, path, root, add, claude, agents: yield* BotAgents.make(root) };
});

it.layer(layer)("the bots' own agents", (it) => {
  it.effect("brings a newer release, and keeps the one a bot still runs", () =>
    Effect.gen(function* () {
      const { fs, path, root, claude, agents } = yield* protectedMachine;
      yield* agents.check;
      assert.strictEqual(yield* claude, "2.1.400");
      const { mode } = yield* fs.stat(path.join(root, "claude", "2.1.400", "claude"));
      assert.strictEqual(mode & 0o777, 0o755);
      assert.deepStrictEqual((yield* fs.readDirectory(root)).toSorted(), ["claude", "codex"]);
      // The next day: the earlier version waits for the bot that runs it, then goes.
      bots.used = path.join(root, "claude", "2.1.300", "claude");
      yield* TestClock.adjust("25 hours");
      yield* agents.check;
      assert.isTrue(yield* fs.exists(path.join(root, "claude", "2.1.300")));
      bots.used = "";
      yield* TestClock.adjust("25 hours");
      yield* agents.check;
      assert.isFalse(yield* fs.exists(path.join(root, "claude", "2.1.300")));
      assert.strictEqual(yield* claude, "2.1.400");
    }).pipe(Effect.scoped),
  );

  it.effect("leaves bots on what they have when an update fails", () =>
    Effect.gen(function* () {
      const { fs, root, claude, agents } = yield* protectedMachine;
      publisher.offline = true;
      yield* agents.check;
      assert.strictEqual(yield* claude, "2.1.300");
      // Not the announced file: refused before anything starts it.
      publisher.offline = false;
      publisher.body = program("2.1.4OO");
      yield* agents.check;
      assert.strictEqual(yield* claude, "2.1.300");
      // One that doesn't start as the bots is not downloaded twice.
      publisher.body = undefined;
      bots.starts = false;
      yield* agents.check;
      publisher.asked.length = 0;
      bots.starts = true;
      yield* agents.check;
      assert.isFalse(publisher.asked.some((url) => url.endsWith("/linux-x64/claude")));
      assert.strictEqual(yield* claude, "2.1.300");
      assert.deepStrictEqual((yield* fs.readDirectory(root)).toSorted(), ["claude", "codex"]);
    }).pipe(Effect.scoped),
  );

  it.effect("asks nothing of the publishers while protection is off, nor twice a day", () =>
    Effect.gen(function* () {
      const { fs, path, agents } = yield* protectedMachine;
      yield* agents.check;
      publisher.asked.length = 0;
      yield* TestClock.adjust("2 hours");
      yield* agents.check;
      assert.deepStrictEqual(publisher.asked, []);
      const { stateDir } = yield* ServerConfig.ServerConfig;
      yield* fs.remove(path.join(stateDir, BotAccount.PROTECT_FILE));
      yield* TestClock.adjust("25 hours");
      yield* agents.check;
      assert.deepStrictEqual(publisher.asked, []);
    }).pipe(Effect.scoped),
  );

  it.effect("unpacks Codex's package, and refuses an archive that leaves its folder", () =>
    Effect.gen(function* () {
      const { fs, path, root } = yield* protectedMachine;
      const processes = yield* ProcessRunner.ProcessRunner;
      const source = path.join(root, "source");
      yield* fs.makeDirectory(path.join(source, "bin"), { recursive: true });
      yield* fs.writeFileString(path.join(source, "bin", "codex"), program("0.190.0"));
      const pack = Effect.fnUntraced(function* () {
        const archive = path.join(root, "codex.tar.gz");
        yield* processes.run({
          command: "tar",
          args: ["-czf", archive, "-C", source, ...(yield* fs.readDirectory(source))],
        });
        publisher.codex = new Uint8Array(yield* fs.readFile(archive));
        publisher.codexSha = sha256(publisher.codex);
        return yield* lookupRelease("codex", "x86_64-unknown-linux-musl");
      });
      const release = yield* pack();
      assert.strictEqual(release.version, "0.190.0");
      const into = yield* fs.makeTempDirectoryScoped();
      yield* stageRelease(release, into);
      assert.deepStrictEqual(yield* fs.readDirectory(path.join(into, "codex", "0.190.0")), ["bin"]);
      yield* fs.symlink("/etc", path.join(source, "elsewhere"));
      const unsafe = yield* stageRelease(yield* pack(), yield* fs.makeTempDirectoryScoped()).pipe(
        Effect.flip,
      );
      assert.include(unsafe.message, "unsafe entries");
    }).pipe(Effect.scoped),
  );
});
