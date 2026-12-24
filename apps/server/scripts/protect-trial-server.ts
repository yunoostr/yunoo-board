/**
 * The server's side of scripts/protect-trial/cli.sh, for the Yunoo whose base folder is `$2`:
 * `copy <base> <repository> <ms>` prints `ok <copy>` or `failed <ms> <reason>`; `git` (through
 * the git driver, as most of the server) and `vcs` (through VcsProcess) `<base> <folder> <args>`
 * print `exit <code> <ms>`, then git's stderr.
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../src/config.ts";
import * as ProcessRunner from "../src/processRunner.ts";
import * as BotAccount from "../src/protect/BotAccount.ts";
import * as GitVcsDriver from "../src/vcs/GitVcsDriver.ts";
import * as VcsProcess from "../src/vcs/VcsProcess.ts";

const [mode, baseDir = "", target = "", ...rest] = process.argv.slice(2);

const timed = Effect.fn("trial.timed")(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const start = yield* Clock.currentTimeMillis;
  const result = yield* Effect.result(effect);
  return { result, ms: (yield* Clock.currentTimeMillis) - start };
});

const program = Effect.gen(function* () {
  if (mode === "copy") {
    const account = yield* BotAccount.BotAccount;
    const { result, ms } = yield* timed(
      account.refreshCopy({ repository: target, projectId: "trial", timeout: Number(rest[0]) }),
    );
    return result._tag === "Success"
      ? `ok ${result.success.path}`
      : `failed ${ms} ${result.failure.reason}`;
  }
  const input = { operation: "trial", cwd: target, args: rest, allowNonZeroExit: true };
  const { result, ms } =
    mode === "vcs"
      ? yield* timed((yield* VcsProcess.VcsProcess).run({ ...input, command: "git" }))
      : yield* timed((yield* GitVcsDriver.GitVcsDriver).execute(input));
  return result._tag === "Success"
    ? `exit ${result.success.exitCode} ${ms}\n${result.success.stderr}`
    : `failed ${ms}`;
});

const config = ServerConfig.layerTest(baseDir, baseDir);
const botAccount = BotAccount.layer.pipe(
  Layer.provide(Layer.mergeAll(ProcessRunner.layer, config)),
);
Effect.runPromise(
  program.pipe(
    Effect.provide(
      Layer.mergeAll(GitVcsDriver.layer.pipe(Layer.provide(config)), botAccount).pipe(
        Layer.provideMerge(VcsProcess.layer),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
).then((line) => process.stdout.write(`${line}\n`));
