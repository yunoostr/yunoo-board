// @effect-diagnostics nodeBuiltinImport:off -- runs the scripts themselves, as the bots' do.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@yunoo/shared/HostProcess";
import { afterEach, assert, beforeEach, describe, it } from "vite-plus/test";

import { BOT_READ_NAMED_SCRIPT, BOT_READ_SCRIPT, BOTS_HOME } from "./scripts.ts";

const runsScripts = HostProcess.Platform.defaultValue() !== "win32";
let root = "";
let home = "";
let work = "";
beforeEach(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-read-")));
  home = `${root}/bots`;
  work = `${home}/work/t1`;
  NodeFS.mkdirSync(`${work}/src`, { recursive: true });
  NodeFS.mkdirSync(`${home}/.codex`);
  NodeFS.writeFileSync(`${work}/src/a.ts`, "hello\n");
  NodeFS.writeFileSync(`${home}/.codex/auth.json`, "sign-in");
  NodeFS.writeFileSync(`${root}/outside`, "outside");
});
afterEach(() => NodeFS.rmSync(root, { recursive: true, force: true }));

const sh = (script: string, args: ReadonlyArray<string>) => {
  const run = NodeChildProcess.spawnSync(
    "sh",
    ["-c", script.replaceAll(BOTS_HOME, home), "yunoo-test", ...args],
    { encoding: "utf8", timeout: 10_000 },
  );
  return run.status === 0 ? run.stdout : run.status;
};
const inFolder = (file: string, max = 100) => sh(BOT_READ_SCRIPT, [work, file, String(max)]);
const named = (file: string, max = 100) => sh(BOT_READ_NAMED_SCRIPT, [file, String(max)]);

describe.skipIf(!runsScripts)("a file of the bots', read as their account", () => {
  it("gives a regular file, its size first, no further than asked", () => {
    assert.strictEqual(inFolder("src/a.ts"), "6\nhello\n");
    assert.strictEqual(inFolder("src/a.ts", 2), "6\nhe");
    NodeFS.symlinkSync("src/a.ts", `${work}/link`);
    assert.strictEqual(inFolder("link"), "6\nhello\n");
    assert.strictEqual(named(`${work}/link`, 3), "hel");
    assert.strictEqual(named(`${root}/outside`), "outside");
  });

  it("says what is missing, outside the folder or not a file", () => {
    NodeFS.symlinkSync(`${root}/outside`, `${work}/out`);
    NodeChildProcess.execFileSync("mkfifo", [`${work}/pipe`]);
    assert.strictEqual(inFolder("none"), 3);
    assert.strictEqual(inFolder("out"), 4);
    assert.strictEqual(inFolder("../../../outside"), 4);
    assert.strictEqual(inFolder("src"), 5);
    assert.strictEqual(inFolder("pipe"), 5);
    assert.strictEqual(named(`${work}/pipe`), 5);
  });

  it("never gives a sign-in file, under any name", () => {
    const secret = `${home}/.codex/auth.json`;
    NodeFS.symlinkSync(secret, `${work}/link`);
    NodeFS.linkSync(secret, `${work}/hard`);
    NodeFS.writeFileSync(`${home}/.other`, "theirs alone");
    for (const file of [secret, `${work}/link`, `${work}/hard`, `${home}/.other`]) {
      assert.strictEqual(named(file), 4, file);
    }
    for (const file of ["link", "hard"]) assert.strictEqual(inFolder(file), 4, file);
    assert.strictEqual(sh(BOT_READ_SCRIPT, [home, ".codex/auth.json", "100"]), 4);
    // Sign-ins kept behind a link of the bots' home are the same files.
    NodeFS.renameSync(`${home}/.codex`, `${home}/work/codex`);
    NodeFS.symlinkSync("work/codex", `${home}/.codex`);
    assert.strictEqual(named(`${home}/work/codex/auth.json`), 4);
  });

  it("checks the file it opened, not the one that had the name before", () => {
    // The name changes between the first look and the opening.
    const swapped = (script: string, target: string) =>
      script.replace('exec 3<"$named"', `ln -sfn "${target}" "${work}/src/a.ts"; exec 3<"$named"`);
    for (const target of [`${home}/.codex/auth.json`, `${root}/outside`]) {
      const script = swapped(BOT_READ_SCRIPT, target);
      assert.notStrictEqual(script, BOT_READ_SCRIPT);
      assert.strictEqual(sh(script, [work, "src/a.ts", "100"]), 4, target);
      NodeFS.rmSync(`${work}/src/a.ts`);
      NodeFS.writeFileSync(`${work}/src/a.ts`, "hello\n");
    }
    assert.strictEqual(
      sh(swapped(BOT_READ_NAMED_SCRIPT, `${home}/.codex/auth.json`), [`${work}/src/a.ts`, "100"]),
      4,
    );
    NodeFS.rmSync(`${work}/src/a.ts`);
    NodeFS.writeFileSync(`${work}/src/a.ts`, "hello\n");
    // And again once it is open: what was opened is what is read.
    const later = BOT_READ_SCRIPT.replace(
      'exec head -c "$3"',
      `ln -sfn "${home}/.codex/auth.json" "${work}/src/a.ts"; exec head -c "$3"`,
    );
    assert.strictEqual(sh(later, [work, "src/a.ts", "100"]), "6\nhello\n");
  });
});
