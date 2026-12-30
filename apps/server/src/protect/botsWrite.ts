// @effect-diagnostics nodeBuiltinImport:off -- one short answer, asked from a Context.Reference's default.
import * as NodeChildProcess from "node:child_process";

import * as Context from "effect/Context";

import { BOTS_ACCOUNT } from "./scripts.ts";
import { asBots } from "./system.ts";
import { WIN_SCRIPTS } from "./winLaunch.ts";

/** One of git's settings, and whether it is the bots' own, or the person's and open to them. */
interface BotsSetting {
  readonly file: string;
  readonly isTheirs: boolean;
}

/**
 * On Windows, the first of git's settings in these folders that the bots own or can write, asked of
 * their own service; undefined when there is none, null when that can't be known.
 */
export const BotsWrite = Context.Reference<
  (gitDirs: ReadonlyArray<string>) => Promise<BotsSetting | undefined | null>
>("yunoo/protect/BotsWrite", {
  defaultValue: () => {
    // Yunoo runs git often, and these rights seldom change.
    const closed = new Map<string, number>();
    return (gitDirs) => {
      const key = gitDirs.join("\n");
      if (performance.now() - (closed.get(key) ?? -Infinity) < 60_000) {
        return Promise.resolve(undefined);
      }
      return new Promise((resolve) => {
        const { command, args } = asBots(BOTS_ACCOUNT, WIN_SCRIPTS.writes, gitDirs);
        NodeChildProcess.execFile(
          command,
          args,
          { timeout: 20_000, windowsHide: true },
          (error, stdout) => {
            // Protection is off: the program went with the account.
            const isNone = error === null || error.code === "ENOENT";
            if (isNone) closed.set(key, performance.now());
            if (isNone) return resolve(undefined);
            const isTheirs = Number(error.code) === 4;
            resolve(
              isTheirs || Number(error.code) === 3 ? { file: stdout.trim(), isTheirs } : null,
            );
          },
        ).stdin?.end();
      });
    };
  },
});
