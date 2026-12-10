// @effect-diagnostics nodeBuiltinImport:off - builds real homes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { MIGRATED_MARKER, migrateLegacyHome } from "./legacyHome.ts";

const roots: Array<string> = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    NodeFS.chmodSync(root, 0o700);
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});

const makeHomes = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-legacy-home-"));
  roots.push(root);
  const legacy = NodePath.join(root, ".t3");
  const home = NodePath.join(root, ".yunoo");
  NodeFS.mkdirSync(NodePath.join(legacy, "userdata"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(legacy, "worktrees", "repo", "feature"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(legacy, "userdata", "settings.json"), "{}");
  const database = new NodeSqlite.DatabaseSync(NodePath.join(legacy, "userdata", "statev2.sqlite"));
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("CREATE TABLE projects (id TEXT, root TEXT, payload TEXT)");
  const insert = database.prepare("INSERT INTO projects VALUES (?, ?, ?)");
  insert.run("scratch", `${legacy}/scratch/one`, JSON.stringify({ cwd: `${legacy}/scratch/one` }));
  insert.run("worktree", `${legacy}/worktrees/repo/feature`, null);
  insert.run("elsewhere", "/src/app", null);
  // Left in the WAL on purpose: the copy must not lose it.
  database.exec("PRAGMA wal_autocheckpoint = 0");
  insert.run("late", `${legacy}/projects/late`, null);
  return { root, legacy, home, close: () => database.close() };
};

const rows = (file: string) => {
  const database = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    return database.prepare("SELECT id, root, payload FROM projects ORDER BY rowid").all();
  } finally {
    database.close();
  }
};

const snapshot = (dir: string): Record<string, string> =>
  Object.fromEntries(
    NodeFS.readdirSync(dir, { recursive: true, encoding: "utf8" })
      .map((name) => NodePath.join(dir, name))
      .filter((path) => NodeFS.statSync(path).isFile())
      .map((path) => [path, NodeFS.readFileSync(path).toString("base64")]),
  );

describe("migrateLegacyHome", () => {
  it("copies the old home, rewrites stored paths outside worktrees, and leaves the old home as it was", () => {
    const { legacy, home, close } = makeHomes();
    const before = snapshot(legacy);

    const result = migrateLegacyHome(legacy, home);
    const after = snapshot(legacy);
    close();

    expect(result).toMatchObject({ status: "migrated", rewrittenValues: 3 });
    expect(rows(NodePath.join(home, "userdata", "statev2.sqlite"))).toEqual([
      {
        id: "scratch",
        root: `${home}/scratch/one`,
        payload: JSON.stringify({ cwd: `${home}/scratch/one` }),
      },
      { id: "worktree", root: `${legacy}/worktrees/repo/feature`, payload: null },
      { id: "elsewhere", root: "/src/app", payload: null },
      { id: "late", root: `${home}/projects/late`, payload: null },
    ]);
    expect(NodeFS.readFileSync(NodePath.join(home, "userdata", "settings.json"), "utf8")).toBe(
      "{}",
    );
    expect(NodeFS.existsSync(NodePath.join(home, "worktrees"))).toBe(false);
    expect(NodeFS.readdirSync(NodePath.dirname(home)).sort()).toEqual([".t3", ".yunoo"]);
    delete after[NodePath.join(legacy, MIGRATED_MARKER)];
    expect(after).toEqual(before);
    expect(NodeFS.readFileSync(NodePath.join(legacy, MIGRATED_MARKER), "utf8")).toBe(`${home}\n`);
  });

  it("does nothing on the next launch", () => {
    const { legacy, home, close } = makeHomes();
    close();
    expect(migrateLegacyHome(legacy, home).status).toBe("migrated");
    NodeFS.rmSync(NodePath.join(legacy, MIGRATED_MARKER));
    NodeFS.writeFileSync(NodePath.join(home, "userdata", "settings.json"), '{"new":true}');

    expect(migrateLegacyHome(legacy, home)).toEqual({ status: "skipped" });
    expect(NodeFS.readFileSync(NodePath.join(home, "userdata", "settings.json"), "utf8")).toBe(
      '{"new":true}',
    );
  });

  it("keeps an existing new home and migrates nothing", () => {
    const { legacy, home, close } = makeHomes();
    close();
    NodeFS.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });

    expect(migrateLegacyHome(legacy, home)).toEqual({ status: "skipped" });
    expect(NodeFS.readdirSync(NodePath.join(home, "userdata"))).toEqual([]);
    expect(NodeFS.existsSync(NodePath.join(legacy, MIGRATED_MARKER))).toBe(false);
  });

  it("migrates into a new home that only holds runtime files", () => {
    const { legacy, home, close } = makeHomes();
    close();
    NodeFS.mkdirSync(NodePath.join(home, "runtime"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(home, "runtime", "launchers"), "new");

    expect(migrateLegacyHome(legacy, home).status).toBe("migrated");
    expect(NodeFS.readFileSync(NodePath.join(home, "runtime", "launchers"), "utf8")).toBe("new");
    expect(NodeFS.existsSync(NodePath.join(home, "userdata", "statev2.sqlite"))).toBe(true);
  });

  it.skipIf(process.getuid?.() === 0)(
    "fails without touching the old home or leaving a partial copy",
    () => {
      const { root, legacy, home, close } = makeHomes();
      close();
      const before = snapshot(legacy);
      NodeFS.chmodSync(root, 0o500);

      const result = migrateLegacyHome(legacy, home);

      NodeFS.chmodSync(root, 0o700);
      expect(result.status).toBe("failed");
      expect(NodeFS.readdirSync(root)).toEqual([".t3"]);
      expect(snapshot(legacy)).toEqual(before);
    },
  );
});
