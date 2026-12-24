/**
 * The server's side of scripts/protect-trial/cli.sh, for the Yunoo whose base folder is `$2`:
 * `copy <base> <repository> <ms>` prints `ok <copy>` or `failed <ms> <reason>`, and
 * `git <base> <folder> <args...>` prints `exit <code> <ms>`, then git's stderr.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../src/config.ts";
import * as ProcessRunner from "../src/processRunner.ts";
import * as BotAccount from "../src/protect/BotAccount.ts";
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
  const vcs = yield* VcsProcess.VcsProcess;
  const { result, ms } = yield* timed(
    vcs.run({
      operation: "trial",
      command: "git",
      args: rest,
      cwd: target,
      allowNonZeroExit: true,
    }),
  );
  return result._tag === "Success"
    ? `exit ${result.success.exitCode} ${ms}\n${result.success.stderr}`
    : `failed ${ms}`;
});

const botAccount = BotAccount.layer.pipe(
  Layer.provide(Layer.mergeAll(ProcessRunner.layer, ServerConfig.layerTest(baseDir, baseDir))),
);
Effect.runPromise(
  program.pipe(
    Effect.provide(
      Layer.provideMerge(VcsProcess.layer, botAccount).pipe(Layer.provide(NodeServices.layer)),
    ),
  ),
).then((line) => process.stdout.write(`${line}\n`));
