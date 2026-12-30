// @effect-diagnostics nodeBuiltinImport:off -- runs the scripts themselves, as the bots' do.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@yunoo/shared/HostProcess";
import { afterEach, assert, beforeEach, describe, it } from "vite-plus/test";

import {
  BOT_ASIDES_SCRIPT,
  BOT_WORKTREE_REMOVE_SCRIPT,
  BOT_WORKTREE_SCRIPT,
  BOTS_HOME,
} from "./scripts.ts";

const runsScripts = HostProcess.Platform.defaultValue() !== "win32";
let root = "";
let copy = "";
let tree = "";

const run = (command: string, args: ReadonlyArray<string>) =>
  NodeChildProcess.spawnSync(command, [...args], {
    encoding: "utf8",
    timeout: 20_000,
    env: {
      PATH: "/usr/local/bin:/usr/bin:/bin",
      HOME: root,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
const git = (...args: ReadonlyArray<string>) => {
  const { status, stdout, stderr } = run("git", args);
  assert.strictEqual(status, 0, stderr);
  return stdout.trim();
};
const sh = (script: string, ...args: ReadonlyArray<string>) =>
  run("sh", ["-c", script.replaceAll(BOTS_HOME, root), "yunoo-test", ...args]);
const add = (branch: string, at = tree) => sh(BOT_WORKTREE_SCRIPT, copy, at, branch, "main").status;
const remove = (at = tree) => sh(BOT_WORKTREE_REMOVE_SCRIPT, copy, at).status;
const branches = () => git("-C", copy, "branch", "--format=%(refname:short)").split("\n").sort();
const worktrees = () => git("-C", copy, "worktree", "list", "--porcelain").match(/^worktree /gm);

describe.skipIf(!runsScripts)("a task's worktree in the bots' copy", () => {
  beforeEach(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-tree-")));
    copy = `${root}/work/p1.git`;
    tree = `${root}/work/p1-tasks/t1`;
    NodeFS.mkdirSync(`${root}/work`);
    git("init", "--quiet", "--bare", "--initial-branch=kept", copy);
    const commit = git("-C", copy, "commit-tree", "-m", "first", git("-C", copy, "mktree"));
    git("-C", copy, "update-ref", "refs/remotes/owner/main", commit);
    git("-C", copy, "update-ref", "refs/heads/kept", commit);
  });
  afterEach(() => NodeFS.rmSync(root, { recursive: true, force: true }));

  it("leaves nothing of one that fails halfway, so the same branch works next", () => {
    // Git has made the folder and the branch when this hook fails.
    const hook = `${copy}/hooks/post-checkout`;
    NodeFS.mkdirSync(`${copy}/hooks`, { recursive: true });
    NodeFS.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    assert.strictEqual(add("fix"), 1);
    assert.isFalse(NodeFS.existsSync(tree));
    assert.deepStrictEqual(branches(), ["kept"]);
    assert.lengthOf(worktrees()!, 1);
    NodeFS.rmSync(hook);
    assert.strictEqual(add("fix"), 0);
    assert.strictEqual(git("-C", tree, "symbolic-ref", "--short", "HEAD"), "fix");
  });

  it("says when the branch is there already, and keeps it", () => {
    assert.strictEqual(add("kept"), 3);
    assert.isFalse(NodeFS.existsSync(tree));
    assert.deepStrictEqual(branches(), ["kept"]);
  });

  it("leaves a folder that was there before as it is", () => {
    NodeFS.mkdirSync(tree, { recursive: true });
    NodeFS.writeFileSync(`${tree}/work`, "theirs");
    assert.strictEqual(add("fix"), 1);
    assert.strictEqual(NodeFS.readFileSync(`${tree}/work`, "utf8"), "theirs");
    assert.deepStrictEqual(branches(), ["kept"]);
  });

  it("removes one with its branch, and nothing else", () => {
    const other = `${root}/work/p1-tasks/t2`;
    assert.deepStrictEqual([add("fix"), add("other", other)], [0, 0]);
    assert.strictEqual(remove(), 0);
    assert.isFalse(NodeFS.existsSync(tree));
    assert.isTrue(NodeFS.existsSync(other));
    assert.deepStrictEqual(branches(), ["kept", "other"]);
    // Already gone: nothing to do.
    assert.strictEqual(remove(), 0);
    // Only a task's folder of this copy.
    for (const at of [copy, `${root}/work`, `${root}/work/p2-tasks/t1`, `${tree}/../t2`]) {
      assert.strictEqual(remove(at), 2, at);
    }
    assert.isTrue(NodeFS.existsSync(other));
  });

  it("lists the copies set aside in printable characters only", () => {
    NodeFS.mkdirSync(`${root}/work/p1-aside-\u001b[2J\n1.git`);
    const { stdout } = sh(BOT_ASIDES_SCRIPT);
    assert.match(stdout, /^\d+\t[\x20-\x7e]+p1-aside-\[2J1\.git\n$/);
  });
});
