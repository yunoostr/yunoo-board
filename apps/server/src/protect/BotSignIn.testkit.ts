// @effect-diagnostics nodeBuiltinImport:off globalFetchInEffect:off - The stand-ins are real programs.
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ProviderAuthState } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { FetchHttpClient } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { PROTECT_FILE, protectStateJson } from "./BotAccount.ts";
import * as BotSignIn from "./BotSignIn.ts";
import { AGENT_PROGRAMS, BOTS_AGENTS } from "./scripts.ts";
import { makeSignIns } from "./signIns.ts";

const read = (url: URL) => NodeFS.readFileSync(NodeURL.fileURLToPath(url), "utf8");
const AGENTS = read(new URL("../../../../scripts/protect-trial/sign-in.cjs", import.meta.url));
const GITHUB = read(new URL("../../../../scripts/protect-trial/github.cjs", import.meta.url));
/** The PATH protection gives what it runs as the bots, but for their agents. */
const MACHINE_PATH = "/usr/local/bin:/usr/bin:/bin";

/**
 * A machine under protection whose `sudo` runs what it is given in the bots' home of the test, with
 * stand-ins for both agents and for gh. `commands` holds every argument seen, as the machine's
 * process list.
 */
export const machine = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bot-sign-in-" });
  const home = path.join(root, "home");
  const agents = path.join(root, "agents");
  const config = ServerConfig.layerTest(root, root);
  const { stateDir } = yield* ServerConfig.ServerConfig.pipe(Effect.provide(config));
  yield* fs.makeDirectory(home);
  yield* fs.makeDirectory(stateDir, { recursive: true });
  const bin = path.join(root, "bin");
  yield* fs.makeDirectory(bin);
  yield* fs.writeFileString(path.join(bin, "gh"), `#!${process.execPath}\n${GITHUB}`, {
    mode: 0o755,
  });
  for (const agent of ["claude", "codex"] as const) {
    const program = path.join(agents, agent, "1.0.0", AGENT_PROGRAMS[agent]);
    yield* fs.makeDirectory(path.dirname(program), { recursive: true });
    yield* fs.writeFileString(program, `#!${process.execPath}\n${AGENTS}`, { mode: 0o755 });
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

  const testPath = `${bin}:/usr/bin:/bin`;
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
      .map((arg) => arg.replaceAll(BOTS_AGENTS, agents).replaceAll(MACHINE_PATH, testPath));
    return real.spawn(
      ChildProcess.make(program, rest, {
        ...command.options,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
        extendEnv: false,
      }),
    );
  });
  // The server's own calls to GitHub's API go to the stand-in, once it listens.
  let gitHubAddress = "http://127.0.0.1:1";
  const fetchLayer = FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, (input, init) =>
        // @effect-diagnostics-next-line globalFetch:off - This is the fetch the client calls.
        fetch(String(input).replace("https://api.github.com", gitHubAddress), init),
      ),
    ),
  );
  const layer = ProcessRunner.layer.pipe(
    Layer.provideMerge(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner)),
  );
  const signIns = yield* makeSignIns(stateDir, Effect.succeed("yunoo-bots")).pipe(
    Effect.provide(layer),
  );
  const { controller } = yield* BotSignIn.make(signIns, "yunoo-bot-test-").pipe(
    Effect.provide([layer, config, fetchLayer]),
  );
  const listen = Effect.fnUntraced(function* (code: string, args: ReadonlyArray<string>) {
    const program = path.join(
      yield* fs.makeTempDirectoryScoped({ directory: root, prefix: "service-" }),
      "service.cjs",
    );
    yield* fs.writeFileString(program, code);
    const handle = yield* real.spawn(ChildProcess.make(process.execPath, [program, ...args]));
    const port = Option.getOrThrow(
      yield* handle.stdout.pipe(Stream.decodeText(), Stream.runHead),
    ).trim();
    return { port, address: `http://127.0.0.1:${port}` };
  });
  /** The service the agents sign in to, once it listens. */
  const service = Effect.gen(function* () {
    const { port, address } = yield* listen(AGENTS, []);
    yield* fs.writeFileString(path.join(home, "sign-in-port"), port);
    return address;
  });
  /** GitHub, once it listens, with an empty repository `trial/repo`; the bots' git finds it there. */
  const gitHub = Effect.gen(function* () {
    const folder = path.join(root, "github");
    const repository = path.join(folder, "trial/repo.git");
    yield* real.string(ChildProcess.make("git", ["init", "-q", "--bare", repository]));
    const { port, address } = yield* listen(GITHUB, [folder]);
    gitHubAddress = address;
    yield* fs.writeFileString(path.join(home, "github-port"), port);
    yield* fs.writeFileString(
      path.join(home, ".gitconfig"),
      `[http "https://github.com/"]\n\tproxy = ${address}\n\tsslCAInfo = ${path.join(folder, "cert.pem")}\n`,
    );
    return { address, repository };
  });
  return {
    fs,
    path,
    root,
    stateDir,
    home,
    bin,
    commands,
    protect,
    signIns,
    controller,
    service,
    gitHub,
    spawner,
  };
});

export const until = (
  states: Stream.Stream<ProviderAuthState>,
  isWanted: (state: ProviderAuthState) => boolean,
) => states.pipe(Stream.filter(isWanted), Stream.runHead, Effect.map(Option.getOrThrow));
export const isWaiting = (state: ProviderAuthState) => state.interaction != null;
export const isOver = ({ phase }: ProviderAuthState) => phase === "succeeded" || phase === "failed";

export const provided = Effect.provide([NodeServices.layer, NodeCrypto.layer]);
