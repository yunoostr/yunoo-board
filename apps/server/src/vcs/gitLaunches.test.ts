// @effect-diagnostics nodeBuiltinImport:off -- reads the server's own sources.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import { assert, it } from "vite-plus/test";

const ROOT = `${import.meta.dirname}/../../../..`;
const SOURCES = [
  "--",
  "apps/server/src",
  "packages/*/src/**",
  ":!*.test.ts",
  ":!*.testkit.ts",
  ":!*.fixture.ts",
  ":!**/testkit/**",
  ":!**/testing/**",
  ":!**/_generated/**",
  // Helpers for tests only, which the server doesn't ship.
  ":!packages/*-testing/**",
];

// Git started outside VcsProcess, by any means. Each file gives its reason; VcsProcess and the
// git driver decide on protect/botsCommand.ts which account runs it.
const ALLOWED = {
  "apps/server/src/vcs/GitVcsDriverCore.ts": "its own spawn asks protect/botsCommand.ts first",
  "apps/server/src/protect/BotAccount.ts": "packs the owner's repository, as the owner",
  "apps/server/src/cli/thread.ts": "the owner's own terminal, on the owner's folders",
  // The bots' home is closed to the owner (mode 700) and git refuses a folder another account
  // owns: there these fail as the owner and read nothing.
  "apps/server/src/project/AgentSessionScanner.ts": "the owner's agent sessions",
  "apps/server/src/project/RepositoryIdentityResolver.ts": "a project's remotes, read first",
  "apps/server/src/project/worktreeContainer.ts": "whether a project root holds worktrees",
  "apps/server/src/sourceControl/SourceControlDiscovery.ts": "git --version, in no folder",
  "packages/provider-cursor/src/server/workspaceMcpServers.ts":
    "Cursor's threads, which never run as the bots",
  "packages/provider-acp/src/server/clientTerminals.ts": "finds Git's bash on Windows",
  "packages/shared/src/shell.ts": "finds where Git is installed on macOS",
};

const grep = (args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", ["grep", ...args, ...SOURCES], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean);
const grepOrNone = (args: ReadonlyArray<string>) => {
  try {
    return grep(args);
  } catch {
    return [];
  }
};

const startsGit = (text: string) =>
  /ChildProcess\.make\(|from "node:child_process"/.test(text) ||
  (/processRunner\.ts"/.test(text) && /command: "git"/.test(text)) ||
  /(?:const|let)\s+\w+\s*(?::\s*string)?\s*=\s*["'`]git["'`]/.test(text) ||
  /executable: "git"/.test(text);

it("starts git outside VcsProcess only where a reason is written down", () => {
  const direct = grep(["-l", "-E", "[\"'`]git[\"'`]"]).filter((file) =>
    startsGit(NodeFS.readFileSync(`${ROOT}/${file}`, "utf8")),
  );
  assert.deepStrictEqual(direct.toSorted(), Object.keys(ALLOWED).toSorted());
});

it("never turns off git's own refusal of a folder another account owns", () => {
  assert.deepStrictEqual(grepOrNone(["-n", "safe.directory"]), []);
});
