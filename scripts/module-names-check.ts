#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A one-shot CI check; synchronous Node APIs keep it small.
// Fails when two modules have the same path but for its case and extension: Linux builds them, a
// Mac imports one for the other. New and removed files count before they are
// added to git.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { moduleNameClashes } from "./lib/module-name-clashes.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const files = NodeChildProcess.execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ":!.repos"],
  { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)
  .split("\0")
  .filter((file) => NodeFS.existsSync(NodePath.join(root, file)));

const clashes = moduleNameClashes(files);
if (clashes.length > 0) {
  console.error(
    "These modules differ only by case or extension, so a Mac imports one for the other. Rename one of each:\n" +
      clashes.map((group) => `  ${group.join("  ")}`).join("\n"),
  );
  process.exitCode = 1;
} else {
  console.log("No two modules differ only by case or extension.");
}
