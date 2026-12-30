/**
 * What protection needs to know of the system it runs on, in one place: Linux, and macOS and
 * Windows while it is on trial there. The other half, what each system does as an administrator and as the bots'
 * account, is in scripts.ts.
 */
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { macAsBots } from "./macLaunch.ts";
import {
  BOT_GITCONFIG,
  BOT_INPUT_FD,
  BOTS_PATH,
  type BotsAgent,
  inBotsHome,
  onMac,
  onWindows,
} from "./scripts.ts";
import { winAsBots } from "./winLaunch.ts";

/** Whether anyone can turn protection on on this system. */
const protects = (platform: NodeJS.Platform) => platform === "linux";

/** Whether protection holds on this system once it is on, a trial's included. */
export const holdsProtection = (platform: NodeJS.Platform) =>
  protects(platform) || platform === "darwin" || platform === "win32";

/** Set by the trials of protection on macOS and Windows, where people can't turn it on yet. */
const TRIALS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "YUNOO_PROTECT_MACOS_TRIAL",
  win32: "YUNOO_PROTECT_WINDOWS_TRIAL",
};

/** Whether this machine is Windows' Linux, where protection doesn't hold. */
export const isInWsl = Effect.gen(function* () {
  if ((yield* HostProcess.Platform) !== "linux") return false;
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString("/proc/sys/kernel/osrelease").pipe(
    Effect.map((kernel) => kernel.toLowerCase().includes("microsoft")),
    Effect.orElseSucceed(() => false),
  );
});

/** The same for this machine, where the trial may run. */
export const offersProtection = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  if (yield* isInWsl) return false;
  const trial = TRIALS[platform];
  return protects(platform) || (trial !== undefined && env[trial] === "1");
});

/** What each agent's publisher calls this machine, or undefined where none is published. */
export const releaseTargets = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const arch = yield* HostProcess.Architecture;
  const platform = yield* HostProcess.Platform;
  if (!holdsProtection(platform) || (arch !== "x64" && arch !== "arm64")) return undefined;
  const cpu = arch === "arm64" ? "aarch64" : "x86_64";
  if (platform === "darwin") {
    const targets: Readonly<Record<BotsAgent, string>> = {
      claude: `darwin-${arch}`,
      codex: `${cpu}-apple-darwin`,
    };
    return targets;
  }
  if (platform === "win32") {
    const targets: Readonly<Record<BotsAgent, string>> = {
      claude: `win32-${arch}`,
      codex: `${cpu}-pc-windows-msvc`,
    };
    return targets;
  }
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
) => {
  if (onWindows) {
    // The scripts read paths with slashes, which Windows takes as well.
    const written = args.map((arg) => (inBotsHome(arg) ? arg.replaceAll("\\", "/") : arg));
    return winAsBots(script, written, BOT_GITCONFIG, options);
  }
  const command = ["/bin/sh", "-c", script, "yunoo-bot", ...args];
  if (onMac) {
    const mac = macAsBots(BOTS_PATH, options);
    return { command: mac.command, args: [...mac.args, ...command] };
  }
  return {
    command: "sudo",
    args: [
      "-n",
      "-H",
      ...(options.input === true ? ["-C", String(BOT_INPUT_FD + 1)] : []),
      "-u",
      account,
      "--",
      ...(options.run === undefined ? [] : ["/usr/bin/env", `YUNOO_BOT_RUN=${options.run}`]),
      ...command,
    ],
  };
};
