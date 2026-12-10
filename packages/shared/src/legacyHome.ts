// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalConsole:off - Runs at process start, before any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

export const HOME_DIR_NAME = ".yunoo";
const LEGACY_HOME_DIR_NAME = ".t3";
export const MIGRATED_MARKER = "MIGRATED_TO_YUNOO";

// Git links a worktree and its repository by absolute paths, so a copy is not a worktree.
// They stay in the old home, and the database keeps pointing at them.
const LEFT_IN_PLACE = "worktrees";
const STATE_DIRS = ["userdata", "dev"];
// Installers, SSH and WSL launches write only these before a server starts. Anything else
// in the new home is data the move must not mix with.
const RUNTIME_ENTRIES = new Set([
  "bin",
  "runtime",
  "device",
  "ssh-launch",
  "wsl-runtime",
  "frontend-keys",
]);
const LOCK_WAIT_MS = 10 * 60_000;

export type LegacyHomeMigration =
  | { readonly status: "skipped" }
  | { readonly status: "migrated"; readonly bytes: number; readonly rewrittenValues: number }
  | { readonly status: "failed"; readonly error: string };

const exists = (path: string) => NodeFS.existsSync(path);

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const isDone = (legacy: string, home: string) =>
  exists(NodePath.join(legacy, MIGRATED_MARKER)) ||
  STATE_DIRS.some((name) => exists(NodePath.join(home, name)));

// ponytail: two waiters that both judge the same dead owner stale can both take the lock;
// that needs the owner to die mid-move while two launches wait.
function acquireLock(lock: string): () => void {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      NodeFS.mkdirSync(lock);
      NodeFS.writeFileSync(NodePath.join(lock, "pid"), String(process.pid));
      return () => NodeFS.rmSync(lock, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let owner = Number.NaN;
    let age = 0;
    try {
      owner = Number(NodeFS.readFileSync(NodePath.join(lock, "pid"), "utf8"));
    } catch {
      // Not written yet, or the lock is gone.
    }
    try {
      age = Date.now() - NodeFS.statSync(lock).mtimeMs;
    } catch {
      continue;
    }
    if (Number.isInteger(owner) ? !isAlive(owner) : age > 30_000) {
      NodeFS.rmSync(lock, { recursive: true, force: true });
      continue;
    }
    if (Date.now() > deadline) {
      throw new Error(`another process has held ${lock} for over 10 minutes.`);
    }
    sleep(200);
  }
}

/** Whether a server holds the ownership lock of a state folder (see apps/server serverOwnership.ts). */
function isServerRunning(stateDir: string): boolean {
  const lock = NodePath.join(stateDir, "server-owner.sqlite");
  if (!exists(lock)) return false;
  let database: NodeSqlite.DatabaseSync | undefined;
  try {
    database = new NodeSqlite.DatabaseSync(lock, { readOnly: true, timeout: 0 });
    database.prepare("SELECT 1 FROM sqlite_schema").get();
    return false;
  } catch (error) {
    return (
      error instanceof Error &&
      (("errcode" in error && error.errcode === 5) ||
        ("code" in error && error.code === "SQLITE_BUSY"))
    );
  } finally {
    database?.close();
  }
}

const temporaryBase = (home: string) => (exists(home) ? NodeFS.realpathSync(home) : home);

function removeStaleTemporaries(home: string) {
  const base = temporaryBase(home);
  const pattern = new RegExp(
    `^${NodePath.basename(base).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.migrating-(\\d+)-\\d+$`,
  );
  let names: Array<string> = [];
  try {
    names = NodeFS.readdirSync(NodePath.dirname(base));
  } catch {
    return;
  }
  for (const name of names) {
    const pid = pattern.exec(name)?.[1];
    if (pid !== undefined && !isAlive(Number(pid))) {
      NodeFS.rmSync(NodePath.join(NodePath.dirname(base), name), { recursive: true, force: true });
    }
  }
}

function copyTree(from: string, to: string, top: boolean): number {
  NodeFS.mkdirSync(to, { mode: NodeFS.statSync(from).mode });
  let bytes = 0;
  for (const entry of NodeFS.readdirSync(from, { withFileTypes: true })) {
    if (top && (entry.name === LEFT_IN_PLACE || entry.name === MIGRATED_MARKER)) continue;
    const source = NodePath.join(from, entry.name);
    const target = NodePath.join(to, entry.name);
    if (entry.isDirectory()) {
      bytes += copyTree(source, target, false);
    } else if (entry.isSymbolicLink()) {
      NodeFS.symlinkSync(NodeFS.readlinkSync(source), target);
    } else if (entry.isFile()) {
      const { size } = NodeFS.statSync(source);
      NodeFS.copyFileSync(source, target, NodeFS.constants.COPYFILE_FICLONE);
      if (NodeFS.statSync(target).size !== size) {
        throw new Error(`${source} changed while it was copied. Close T3 Code and try again.`);
      }
      bytes += size;
    }
    // Sockets and FIFOs belong to running processes, which recreate them.
  }
  return bytes;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PATH_CHAR = /[\w./\\~-]/;

/**
 * Points every path that starts with `legacy` at `home`, except worktrees, in plain text and
 * in JSON strings (which escape Windows separators). A longer path that merely contains
 * `legacy`, such as `/other/Users/me/.t3/x`, is left alone.
 */
function rewriteLegacyPaths(value: string, legacy: string, home: string): string {
  const json = (text: string) => JSON.stringify(text).slice(1, -1);
  const forms = [
    { from: legacy, to: home, sep: NodePath.sep },
    { from: json(legacy), to: json(home), sep: json(NodePath.sep) },
  ].filter((form, index, all) => index === 0 || form.from !== all[0]!.from);
  let result = value;
  for (const { from, to, sep } of forms) {
    const pattern = new RegExp(`${escapeRegExp(from)}(?=$|${escapeRegExp(sep)}|[^\\w.~-])`, "g");
    result = result.replace(pattern, (match, offset: number, whole: string) => {
      const before = whole.slice(0, offset);
      if (offset > 0 && PATH_CHAR.test(whole[offset - 1]!) && !before.endsWith("file://")) {
        return match;
      }
      const rest = whole.slice(offset + match.length);
      const worktrees = `${sep}${LEFT_IN_PLACE}`;
      const intoWorktrees =
        rest.startsWith(worktrees) && !/^[\w.~-]/.test(rest.slice(worktrees.length));
      return intoWorktrees ? match : to;
    });
  }
  return result;
}

const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Folds the copied WAL in, checks the copy, and points paths under `legacy` at `home`. */
function finishDatabase(file: string, legacy: string, home: string): number {
  const database = new NodeSqlite.DatabaseSync(file);
  try {
    database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const problems = database
      .prepare("PRAGMA integrity_check")
      .all()
      .map((row) => String(row.integrity_check))
      .filter((result) => result !== "ok");
    if (problems.length > 0) {
      throw new Error(`${file} failed its integrity check: ${problems.slice(0, 3).join("; ")}`);
    }

    const tables = database
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => ({ name: String(row.name), sql: String(row.sql) }));
    const virtualTables = tables.filter((t) => /^CREATE VIRTUAL TABLE/i.test(t.sql));
    const plainTables = tables.filter(
      (t) =>
        !t.name.startsWith("sqlite_") &&
        !virtualTables.some((v) => t.name === v.name || t.name.startsWith(`${v.name}_`)),
    );
    database.function("yunoo_rewrite", { deterministic: true }, (value) =>
      typeof value === "string" ? rewriteLegacyPaths(value, legacy, home) : value,
    );
    const needle = NodePath.basename(legacy);

    let rewritten = 0;
    database.exec("BEGIN IMMEDIATE");
    try {
      for (const table of plainTables) {
        const columns = database
          .prepare(`PRAGMA table_info(${quoteIdentifier(table.name)})`)
          .all()
          .map((row) => quoteIdentifier(String(row.name)));
        for (const column of columns) {
          rewritten += Number(
            database
              .prepare(
                `UPDATE ${quoteIdentifier(table.name)} SET ${column} = yunoo_rewrite(${column}) WHERE typeof(${column}) = 'text' AND instr(${column}, ?) > 0 AND yunoo_rewrite(${column}) IS NOT ${column}`,
              )
              .run(needle).changes,
          );
        }
      }
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
    return rewritten;
  } finally {
    database.close();
  }
}

function migrateLocked(legacy: string, home: string): LegacyHomeMigration {
  if (isDone(legacy, home)) return { status: "skipped" };
  const running = STATE_DIRS.map((name) => NodePath.join(legacy, name)).find(isServerRunning);
  if (running !== undefined) {
    return {
      status: "failed",
      error: `A T3 Code server is running on ${running}, so its data was not moved. Quit T3 Code and stop its background service, then start yunoo again.`,
    };
  }
  const inUse = exists(home)
    ? NodeFS.readdirSync(home).filter((name) => !RUNTIME_ENTRIES.has(name))
    : [];
  if (inUse.length > 0) {
    return {
      status: "failed",
      error: `${home} already holds ${inUse.join(", ")}, so nothing was moved. Move these out of ${home}, then start yunoo again.`,
    };
  }

  const temporary = `${temporaryBase(home)}.migrating-${process.pid}-${Date.now()}`;
  let result: LegacyHomeMigration;
  try {
    const bytes = copyTree(legacy, temporary, true);
    let rewrittenValues = 0;
    for (const state of STATE_DIRS) {
      const database = NodePath.join(temporary, state, "statev2.sqlite");
      if (exists(database)) rewrittenValues += finishDatabase(database, legacy, home);
    }
    if (exists(home)) {
      // Only runtime entries are there; the launcher's copies win, state folders go last.
      const entries = [...NodeFS.readdirSync(temporary)].sort(
        (a, b) => Number(STATE_DIRS.includes(a)) - Number(STATE_DIRS.includes(b)),
      );
      for (const name of entries) {
        const target = NodePath.join(home, name);
        if (!exists(target)) NodeFS.renameSync(NodePath.join(temporary, name), target);
      }
    } else {
      NodeFS.renameSync(temporary, home);
    }
    result = { status: "migrated", bytes, rewrittenValues };
  } catch (error) {
    result = isDone(legacy, home)
      ? { status: "skipped" }
      : { status: "failed", error: error instanceof Error ? error.message : String(error) };
  }
  NodeFS.rmSync(temporary, { recursive: true, force: true });
  if (result.status === "migrated") {
    try {
      NodeFS.writeFileSync(NodePath.join(legacy, MIGRATED_MARKER), `${home}\n`);
    } catch {
      // A read-only old home still counts as migrated: the new home now holds its state.
    }
  }
  return result;
}

/**
 * Copies `legacy` into `home` once, one process at a time: into a temporary sibling first,
 * checked, then renamed in. Never changes `legacy` beyond writing the marker.
 */
export function migrateLegacyHome(legacy: string, home: string): LegacyHomeMigration {
  try {
    removeStaleTemporaries(home);
  } catch {
    // Leftovers only cost disk space.
  }
  if (!exists(legacy) || !NodeFS.statSync(legacy).isDirectory() || isDone(legacy, home)) {
    return { status: "skipped" };
  }
  let release: () => void;
  try {
    release = acquireLock(`${home}.migrating.lock`);
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.message : String(error) };
  }
  try {
    return migrateLocked(legacy, home);
  } finally {
    release();
  }
}

export interface LegacyHomeMigrationFailure {
  readonly legacy: string;
  readonly home: string;
  readonly error: string;
}

const resolved = new Map<
  string,
  { readonly dir: string; readonly failure?: LegacyHomeMigrationFailure }
>();

/** Why this process runs on the old home, if moving it failed. */
export const legacyHomeMigrationFailure = (): LegacyHomeMigrationFailure | undefined =>
  [...resolved.values()].find((result) => result.failure !== undefined)?.failure;

/**
 * The default home, `~/.yunoo`, after moving `~/.t3` there on first launch. If that move
 * fails, `~/.t3` for this run so no data goes missing; the next launch tries again.
 */
export function resolveDefaultHome(
  userHome: string,
  join: (first: string, ...rest: string[]) => string = NodePath.join,
): string {
  const home = join(userHome, HOME_DIR_NAME);
  const cached = resolved.get(home);
  if (cached) return cached.dir;
  const legacy = join(userHome, LEGACY_HOME_DIR_NAME);
  const started = Date.now();
  const migration = migrateLegacyHome(legacy, home);
  if (migration.status === "migrated") {
    console.info(
      `Moved ${legacy} to ${home} (${migration.bytes} bytes, ${migration.rewrittenValues} stored paths rewritten, ${Date.now() - started} ms). ${legacy} is left as it was.`,
    );
  } else if (migration.status === "failed") {
    console.error(
      `Could not move ${legacy} to ${home}: ${migration.error} Your data is still in ${legacy}, which this run uses; the move is retried on the next launch.`,
    );
    resolved.set(home, { dir: legacy, failure: { legacy, home, error: migration.error } });
    return legacy;
  }
  resolved.set(home, { dir: home });
  return home;
}
