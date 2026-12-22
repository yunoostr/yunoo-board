// @effect-diagnostics nodeBuiltinImport:off -- The scenario builds a real gzip-compressed TAR with the system tar.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect } from "e2e";

import { test, WEB } from "./yunoo.ts";

test(
  "A gzip-compressed TAR still lists its files after being renamed to .gz",
  WEB,
  async ({ yunoo, app, browser, screen }) => {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "gzip-tar-"));
    const bytes = (() => {
      try {
        NodeFS.writeFileSync(NodePath.join(temp, "notes.txt"), "Backup notes\n");
        // To a file: bsdtar (macOS) pads what it writes to a pipe with zeros after the gzip data.
        // COPYFILE_DISABLE keeps it from adding a `._notes.txt` entry for the file's attributes.
        NodeChildProcess.execFileSync("tar", ["-czf", "backup.gz", "notes.txt"], {
          cwd: temp,
          env: { ...process.env, COPYFILE_DISABLE: "1" },
        });
        return NodeFS.readFileSync(NodePath.join(temp, "backup.gz"));
      } finally {
        NodeFS.rmSync(temp, { recursive: true, force: true });
      }
    })();
    await yunoo.project("demo", { "backup.gz": bytes });
    await yunoo.open();
    await yunoo.draft("demo");

    await browser.keyboard.press("ControlOrMeta+p");
    await screen.getByPlaceholder("Search files…").fill("backup.gz");
    await screen.getByRole("option", "backup.gz", { exact: false }).tap();
    const listing = screen.getByRole("table", "Archive entries");
    await listing.waitFor();
    const hideExplorer = screen.getByRole("button", "Hide file explorer");
    if (await hideExplorer.isVisible()) await hideExplorer.tap();
    await app.screenshot("archive-entries");
    expect(await listing.getByRole("button").allTextContents()).toEqual(["notes.txt"]);
  },
);
