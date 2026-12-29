// @effect-diagnostics nodeBuiltinImport:off -- runs the scripts themselves, as root's do.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@yunoo/shared/HostProcess";
import { afterEach, assert, beforeEach, describe, it } from "vite-plus/test";

import {
  BOT_CHAT_SCRIPT,
  BOTS_CHATS,
  CHAT_RECEIVE,
  CHAT_SEND,
  CHAT_STAYS,
  ROOT_SCRIPT,
} from "./scripts.ts";

const isLinux = HostProcess.Platform.defaultValue() === "linux";
const STAMP = "20261229T101500Z";
let root = "";
let bots = "";
let owners = "";
beforeEach(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-chat-")));
  bots = `${root}/bots/chat`;
  owners = `${root}/owner/gojo/chat`;
  NodeFS.mkdirSync(bots, { recursive: true });
  NodeFS.mkdirSync(owners, { recursive: true });
});
afterEach(() => NodeFS.rmSync(root, { recursive: true, force: true }));

const sh = (script: string, args: ReadonlyArray<string>, input?: Buffer) =>
  NodeChildProcess.spawnSync("sh", ["-c", script, "yunoo-test", ...args], {
    input,
  });
const write = (file: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text);
};
const read = (file: string) => NodeFS.readFileSync(file, "utf8");
const files = (dir: string) =>
  NodeFS.readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => !NodeFS.lstatSync(`${dir}/${name}`).isDirectory())
    .toSorted();
const receive = (archive: Buffer) => sh(CHAT_RECEIVE, [owners, STAMP], archive).status;
const back = () => {
  const sent = sh(CHAT_SEND, [bots]);
  assert.strictEqual(sent.status, 0, sent.stderr.toString());
  return receive(sent.stdout);
};

describe.skipIf(!isLinux)("a bot's chat folder, back to the owner's", () => {
  it("brings new files, and leaves what is the same as it is", () => {
    write(`${bots}/notes/a file.md`, "new");
    write(`${bots}/same.md`, "same");
    write(`${bots}/run.sh`, "echo hi");
    NodeFS.chmodSync(`${bots}/run.sh`, 0o755);
    write(`${bots}/odd\nname`, "odd");
    write(`${owners}/same.md`, "same");
    write(`${owners}/mine.md`, "mine");
    assert.strictEqual(back(), 0);
    assert.deepStrictEqual(files(owners), [
      "mine.md",
      "notes/a file.md",
      "odd\nname",
      "run.sh",
      "same.md",
    ]);
    // Never a program as it lands.
    assert.strictEqual(NodeFS.statSync(`${owners}/run.sh`).mode & 0o777, 0o600);
    assert.deepStrictEqual(NodeFS.readdirSync(`${root}/owner/gojo`), ["chat"]);
  });

  it("keeps both versions of a file that differs", () => {
    write(`${bots}/plan.md`, "the bot's");
    write(`${owners}/plan.md`, "the owner's");
    assert.strictEqual(back(), 0);
    assert.strictEqual(read(`${owners}/plan.md`), "the bot's");
    assert.strictEqual(read(`${owners}/plan.md.before-${STAMP}`), "the owner's");
  });

  it("keeps every version when files come back twice in the same second", () => {
    write(`${owners}/plan.md`, "one");
    for (const text of ["two", "three"]) {
      write(`${bots}/plan.md`, text);
      assert.strictEqual(back(), 0);
    }
    assert.strictEqual(read(`${owners}/plan.md`), "three");
    assert.strictEqual(read(`${owners}/plan.md.before-${STAMP}`), "one");
    assert.strictEqual(read(`${owners}/plan.md.before-${STAMP}-2`), "two");
  });

  it("never brings a link, nor what one leads to", () => {
    write(`${root}/secret`, "secret");
    NodeFS.symlinkSync(`${root}/secret`, `${bots}/link`);
    NodeFS.symlinkSync(root, `${bots}/linked-folder`);
    write(`${bots}/plain`, "plain");
    NodeFS.linkSync(`${bots}/plain`, `${bots}/plain-too`);
    assert.strictEqual(back(), 0);
    assert.deepStrictEqual(files(owners), ["plain", "plain-too"]);
    assert.strictEqual(sh(CHAT_STAYS, [bots]).stdout.toString().trim(), "2");
  });

  it("brings nothing a program would obey by itself", () => {
    for (const file of [
      ".git/config",
      ".claude/settings.json",
      ".mcp.json",
      ".envrc",
      "sub/.vscode/tasks.json",
      "sub/CLAUDE.md",
      "AGENTS.md",
      "AGENTS.override.md",
      "opencode.json",
    ]) {
      write(`${bots}/${file}`, "x");
    }
    // A bare repository, which git would find from inside it: without its HEAD it is none.
    for (const file of ["HEAD", "config", "objects/x", "refs/heads/x"]) {
      write(`${bots}/bare/${file}`, "x");
    }
    assert.strictEqual(back(), 0);
    assert.deepStrictEqual(files(owners), ["bare/config", "bare/objects/x", "bare/refs/heads/x"]);
    assert.strictEqual(sh(CHAT_STAYS, [bots]).stdout.toString().trim(), "10");
  });

  it("writes nothing outside the chat folder, through a link of the owner's either", () => {
    NodeFS.mkdirSync(`${root}/elsewhere`);
    NodeFS.symlinkSync(`${root}/elsewhere`, `${owners}/docs`);
    write(`${root}/target`, "untouched");
    NodeFS.symlinkSync(`${root}/target`, `${owners}/todo.md`);
    write(`${owners}/folder/x`, "x");
    write(`${bots}/docs/a.md`, "a");
    write(`${bots}/todo.md`, "todo");
    write(`${bots}/folder`, "a file here");
    assert.strictEqual(back(), 0);
    assert.deepStrictEqual(NodeFS.readdirSync(`${root}/elsewhere`), []);
    assert.strictEqual(read(`${root}/target`), "untouched");
    const apart = `${owners}/from-protection-${STAMP}`;
    assert.deepStrictEqual(files(apart), ["docs/a.md", "folder", "todo.md"]);
    // A chat folder that is itself a link takes nothing.
    NodeFS.renameSync(owners, `${root}/moved`);
    NodeFS.symlinkSync(`${root}/moved`, owners);
    assert.notStrictEqual(back(), 0);
  });

  it("refuses an archive that holds anything else, and changes nothing", () => {
    write(`${root}/bad/.git/config`, "x");
    write(`${root}/bad/ok`, "x");
    NodeFS.symlinkSync("/etc", `${root}/bad/link`);
    const tar = (args: ReadonlyArray<string>) =>
      NodeChildProcess.spawnSync("tar", ["-cf", "-", "-C", `${root}/bad`, ...args]).stdout;
    for (const archive of [
      tar(["ok", ".git"]),
      tar(["ok", "link"]),
      tar(["-P", "--transform=s,^ok,../out,", "ok"]),
      tar(["ok"]).subarray(0, 700),
      Buffer.alloc(0),
    ]) {
      assert.notStrictEqual(receive(archive), 0);
      assert.deepStrictEqual(NodeFS.readdirSync(owners), []);
      assert.deepStrictEqual(NodeFS.readdirSync(`${root}/owner/gojo`), ["chat"]);
    }
    assert.isFalse(NodeFS.existsSync(`${root}/owner/out`));
  });
});

describe.skipIf(!isLinux)("a bot's chat folder, filled from the owner's", () => {
  const chat = () => `${root}/chats/abc/gojo`;
  const run = (since: string, stamp: string) =>
    sh(
      BOT_CHAT_SCRIPT.replaceAll(BOTS_CHATS, `${root}/chats`),
      [chat(), since, stamp],
      NodeChildProcess.spawnSync("tar", ["-cf", "-", "-C", owners, "."]).stdout,
    ).status;

  it("comes once per activation, and keeps what an earlier one left", () => {
    write(`${owners}/plan.md`, "one");
    assert.strictEqual(run("first", ""), 3);
    assert.strictEqual(run("first", STAMP), 0);
    assert.strictEqual(read(`${chat()}/plan.md`), "one");
    // The bot's from now on: the owner's no longer replaces it.
    write(`${chat()}/plan.md`, "the bot's");
    assert.strictEqual(run("first", ""), 0);
    assert.strictEqual(run("first", STAMP), 0);
    assert.strictEqual(read(`${chat()}/plan.md`), "the bot's");
    write(`${owners}/plan.md`, "two");
    assert.strictEqual(run("second", ""), 3);
    assert.strictEqual(run("second", "20261230T000000Z"), 0);
    assert.strictEqual(read(`${chat()}/plan.md`), "two");
    assert.strictEqual(read(`${chat()}.aside-20261230T000000Z/plan.md`), "the bot's");
    // Nothing differs: nothing more is kept.
    assert.strictEqual(run("third", "20261231T000000Z"), 0);
    assert.isFalse(NodeFS.existsSync(`${chat()}.aside-20261231T000000Z`));
  });

  it("changes nothing when the files don't come whole", () => {
    write(`${chat()}/plan.md`, "kept");
    const script = BOT_CHAT_SCRIPT.replaceAll(BOTS_CHATS, `${root}/chats`);
    assert.notStrictEqual(sh(script, [chat(), "new", STAMP], Buffer.from("not a tar")).status, 0);
    assert.strictEqual(read(`${chat()}/plan.md`), "kept");
  });
});

it.skipIf(!isLinux)("writes root's script so that a plain shell reads it", () => {
  const checked = NodeChildProcess.spawnSync("sh", ["-n"], { input: ROOT_SCRIPT });
  assert.strictEqual(checked.status, 0, checked.stderr.toString());
});
