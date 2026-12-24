// @effect-diagnostics nodeBuiltinImport:off -- reads the server's own sources.
import * as NodeChildProcess from "node:child_process";

import { assert, it } from "vite-plus/test";

// Git started straight from the process runner skips VcsProcess, which runs it as the bots'
// account in their folders. Each file here gives its reason.
const ALLOWED = [
  // The owner's own terminal, on the owner's folders.
  "apps/server/src/cli/thread.ts",
  // These read project roots and the owner's agent sessions as the owner. The bots' home is
  // theirs alone (mode 700), so there git fails instead of reading the bots' config.
  "apps/server/src/project/AgentSessionScanner.ts",
  "apps/server/src/project/RepositoryIdentityResolver.ts",
  "apps/server/src/project/worktreeContainer.ts",
  // The owner's repository, packed for the bots' copy.
  "apps/server/src/protect/BotAccount.ts",
];

const grep = (args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", ["grep", "-l", ...args], {
    cwd: `${import.meta.dirname}/../../../..`,
    encoding: "utf8",
  })
    .trim()
    .split("\n");

it("starts git outside VcsProcess only where a reason is written down", () => {
  const sources = ["--", "apps/server/src", ":!*.test.ts", ":!*.testkit.ts"];
  const runner = new Set(grep(["-F", 'processRunner.ts"', ...sources]));
  const direct = grep(["-F", 'command: "git"', ...sources]).filter((file) => runner.has(file));
  assert.deepStrictEqual(direct.toSorted(), ALLOWED.toSorted());
});
