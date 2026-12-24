/**
 * For the Linux trial (scripts/protect-trial/cli.sh): brings the bots' copy of the repository
 * `$2` up to date for the Yunoo whose base folder is `$1`, giving one send `$3` milliseconds.
 * Prints `ok <copy>` or `failed <ms> <reason>`, with how long it took.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../src/config.ts";
import * as ProcessRunner from "../src/processRunner.ts";
import * as BotAccount from "../src/protect/BotAccount.ts";

const [baseDir = "", repository = "", timeout = "0"] = process.argv.slice(2);

const program = Effect.gen(function* () {
  const account = yield* BotAccount.BotAccount;
  const start = yield* Clock.currentTimeMillis;
  return yield* account
    .refreshCopy({ repository, projectId: "trial", timeout: Number(timeout) })
    .pipe(
      Effect.map((copy) => `ok ${copy.path}`),
      Effect.catch((error) =>
        Effect.map(Clock.currentTimeMillis, (end) => `failed ${end - start} ${error.reason}`),
      ),
    );
}).pipe(
  Effect.provide(
    BotAccount.layer.pipe(
      Layer.provide(Layer.mergeAll(ProcessRunner.layer, ServerConfig.layerTest(baseDir, baseDir))),
      Layer.provide(NodeServices.layer),
    ),
  ),
);

Effect.runPromise(program).then((line) => process.stdout.write(`${line}\n`));
