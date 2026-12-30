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

// Files that start processes themselves and name git, however they hand it over. Each gives its
// reason; protect/botsCommand.ts decides which account runs git, and in which very folder.
const ALLOWED = {
  "apps/server/src/vcs/VcsProcess.ts": "asks protect/botsCommand.ts first, `gitIn` too",
  "apps/server/src/vcs/GitVcsDriverCore.ts": "its own spawn asks protect/botsCommand.ts first",
  "apps/server/src/protect/BotAccount.ts":
    "packs the owner's repository, as the owner, from a folder protect/botsCommand.ts gave",
  "apps/server/src/sourceControl/SourceControlDiscovery.ts": "git --version, in no folder",
  "packages/provider-cursor/src/server/workspaceMcpServers.ts":
    "Cursor's threads, which never run as the bots nor start in a folder of theirs",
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

const PROCESSES =
  /\bChildProcess\b|ChildProcessSpawner\.(?!ExitCode)|node:child_process|[pP]rocessRunner|PtyAdapter|resolveSpawnCommand/;
/** Git as a whole text, by its name or by its path. */
const PROGRAM = /(["'`])(?:[^"'`\s]*[/\\])?git(?:\.exe|\.cmd)?\1/;
/** Git in a line for a shell. */
const SHELL_LINE = /(["'`])(?:[^"'`]*(?:&&|[|;]|\$\(|\bexec)\s*)?git (?:-|[a-z])[^"'`]*\1/;
const EXPORTED = /export const \w+(?::[^=]+)? = (["'`])(?:[^"'`\s]*[/\\])?git(?:\.exe|\.cmd)?\1/;

/** Whether a source starts processes and names git, or names it for another file to start. */
const startsGit = (source: string) => {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\bfrom "[^"]+"/g, (from) => (PROCESSES.test(from) ? from : ""));
  return (
    EXPORTED.test(code) || (PROCESSES.test(code) && (PROGRAM.test(code) || SHELL_LINE.test(code)))
  );
};

it("starts git outside VcsProcess only where a reason is written down", () => {
  const direct = grep(["-l", "-w", "git"]).filter(
    (file) =>
      /\.[cm]?[jt]sx?$/.test(file) && startsGit(NodeFS.readFileSync(`${ROOT}/${file}`, "utf8")),
  );
  assert.deepStrictEqual(direct.toSorted(), Object.keys(ALLOWED).toSorted());
});

it("sees git however a file hands it over", () => {
  const runner = 'import * as ProcessRunner from "../processRunner.ts";\n';
  for (const code of [
    'runner.run({ command: "git", args });',
    'const program = "git";\nrunner.run({ command: program, args });',
    'const [program, ...args] = ["git", "status"];',
    'const program = found ? path : "git";',
    'runner.run({ command: "/usr/bin/git", args });',
    "runner.run({ command: `git`, args });",
    'runner.run({ command: "sh", args: ["-c", "cd x && git status"] });',
    'runner.run({ command: "git -C x status", shell: true });',
  ]) {
    assert.isTrue(startsGit(runner + code), code);
  }
  assert.isTrue(startsGit("import { spawn } from \"node:child_process\";\nspawn('git', args);"));
  assert.isTrue(startsGit('export const PROGRAM = "git";'));
  // A name of git's that starts nothing.
  assert.isFalse(startsGit(`${runner}import { parse } from "@yunoo/shared/git";`));
  assert.isFalse(startsGit(`${runner}// Runs "git" elsewhere.`));
  assert.isFalse(startsGit('const kind = { kind: "git" };'));
});

it("never turns off git's own refusal of a folder another account owns", () => {
  assert.deepStrictEqual(grepOrNone(["-n", "safe.directory"]), []);
});
