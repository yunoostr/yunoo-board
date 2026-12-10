#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Standalone one-shot Node script.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

// Split so this file does not match its own search.
const FROM = "T3CODE" + "_";
const TO = "YUNOO_";
const SKIP =
  /^(third-party-licenses\/|scripts\/rename-(scope|env)\.ts$|packages\/shared\/src\/legacyEnv\.ts$)/;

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

// Names get shorter or longer, so alignment and import order change; the formatter restores them.
NodeChildProcess.execFileSync("vp", ["fmt"], { cwd: root, stdio: "inherit" });
