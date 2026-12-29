/**
 * What protection needs to know of the system it runs on, in one place: Linux for now. The other
 * half, what each system does as an administrator and as the bots' account, is in scripts.ts.
 */
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { BOT_INPUT_FD, type BotsAgent } from "./scripts.ts";

/** Whether protection can run on this system. */
export const protects = (platform: NodeJS.Platform) => platform === "linux";

/** What each agent's publisher calls this machine, or undefined where none is published. */
export const releaseTargets = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const arch = yield* HostProcess.Architecture;
  if (!protects(yield* HostProcess.Platform) || (arch !== "x64" && arch !== "arm64")) {
    return undefined;
  }
  const cpu = arch === "arm64" ? "aarch64" : "x86_64";
  const musl = yield* fs
    .exists(`/lib/libc.musl-${cpu}.so.1`)
    .pipe(Effect.orElseSucceed(() => false));
  const targets: Readonly<Record<BotsAgent, string>> = {
    claude: `linux-${arch}${musl ? "-musl" : ""}`,
    codex: `${cpu}-unknown-linux-musl`,
  };
  return targets;
});

/**
 * The command that runs `script` with `args` as the bots' `account`. `input` keeps the descriptor
 * values come on open; `run` is the name its processes carry from the start, to stop them by.
 */
export const asBots = (
  account: string,
  script: string,
  args: ReadonlyArray<string>,
  options: { readonly input?: boolean; readonly run?: string } = {},
) => ({
  command: "sudo",
  args: [
    "-n",
    "-H",
    ...(options.input === true ? ["-C", String(BOT_INPUT_FD + 1)] : []),
    "-u",
    account,
    "--",
    ...(options.run === undefined ? [] : ["/usr/bin/env", `YUNOO_BOT_RUN=${options.run}`]),
    "/bin/sh",
    "-c",
    script,
    "yunoo-bot",
    ...args,
  ],
});
