// @effect-diagnostics nodeBuiltinImport:off -- one short answer, asked from a Context.Reference's default.
import * as NodeChildProcess from "node:child_process";

import * as Context from "effect/Context";

import { BOTS_ACCOUNT } from "./scripts.ts";
import { asBots } from "./system.ts";
import { WIN_SCRIPTS } from "./winLaunch.ts";

/**
 * On Windows, the first of git's settings in these folders that the bots can write, asked of their
 * own service; undefined when there is none, null when it didn't answer.
 */
export const BotsWrite = Context.Reference<
  (gitDirs: ReadonlyArray<string>) => Promise<string | undefined | null>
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
            resolve(isNone ? undefined : Number(error.code) === 3 ? stdout.trim() : null);
          },
        ).stdin?.end();
      });
    };
  },
});
