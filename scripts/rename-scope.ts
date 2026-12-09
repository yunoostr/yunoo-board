#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Standalone one-shot Node script.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

// The escape keeps this file from matching its own search.
const FROM = "@t3tools/";
const TO = "@yunoo/";
const SKIP = /^(third-party-licenses\/|scripts\/rename-scope\.ts$)/;

const root = NodeChildProcess.execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const files = NodeChildProcess.spawnSync("git", ["grep", "-lIF", FROM], {
  cwd: root,
  encoding: "utf8",
})
  .stdout.split("\n")
  .filter((file) => file && !SKIP.test(file));

for (const file of files) {
  const path = `${root}/${file}`;
  NodeFS.writeFileSync(path, NodeFS.readFileSync(path, "utf8").replaceAll(FROM, TO));
}

console.log(`Renamed ${FROM} to ${TO} in ${files.length} files.`);

// The new scope sorts differently, so import order changes; the formatter restores it.
NodeChildProcess.execFileSync("vp", ["fmt"], { cwd: root, stdio: "inherit" });
