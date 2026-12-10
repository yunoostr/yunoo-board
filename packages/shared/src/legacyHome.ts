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
// Launchers create runtime folders in the home before the server starts; only state means
// the new home is already in use.
const STATE_DIRS = ["userdata", "dev"];

export type LegacyHomeMigration =
  | { readonly status: "skipped" }
  | { readonly status: "migrated"; readonly bytes: number; readonly rewrittenValues: number }
  | { readonly status: "failed"; readonly error: string };

const exists = (path: string) => NodeFS.existsSync(path);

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
    const withSep = (path: string) => `${path}${NodePath.sep}`;
    const form = (wrap: (path: string) => string) => ({
      from: wrap(withSep(legacy)),
      to: wrap(withSep(home)),
      kept: wrap(withSep(NodePath.join(legacy, LEFT_IN_PLACE))),
    });
    // JSON payloads store Windows separators escaped.
    const forms = [
      ...new Map(
        [form((path) => path), form((path) => JSON.stringify(path).slice(1, -1))].map((f) => [
          f.from,
          f,
        ]),
      ).values(),
    ];
    const hold = "\u0001yunoo-worktrees\u0001";

    let rewritten = 0;
    database.exec("BEGIN IMMEDIATE");
    try {
      for (const table of plainTables) {
        const columns = database
          .prepare(`PRAGMA table_info(${quoteIdentifier(table.name)})`)
          .all()
          .map((row) => quoteIdentifier(String(row.name)));
        for (const column of columns) {
          for (const { from, to, kept } of forms) {
            rewritten += Number(
              database
                .prepare(
                  `UPDATE ${quoteIdentifier(table.name)} SET ${column} = replace(replace(replace(${column}, ?, ?), ?, ?), ?, ?) WHERE typeof(${column}) = 'text' AND instr(replace(${column}, ?, ''), ?) > 0`,
                )
                .run(kept, hold, from, to, hold, kept, kept, from).changes,
            );
          }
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

/**
 * Copies `legacy` into `home` once: into a temporary sibling first, checked, then moved in
 * with the state folders last, so an interrupted run leaves no state and is retried.
 * Never changes `legacy` beyond writing the marker.
 */
export function migrateLegacyHome(legacy: string, home: string): LegacyHomeMigration {
  if (
    !exists(legacy) ||
    !NodeFS.statSync(legacy).isDirectory() ||
    exists(NodePath.join(legacy, MIGRATED_MARKER)) ||
    STATE_DIRS.some((name) => exists(NodePath.join(home, name)))
  ) {
    return { status: "skipped" };
  }
  // Beside the folder a symlinked home points at, so moving entries in stays a rename.
  const temporary = `${exists(home) ? NodeFS.realpathSync(home) : home}.migrating-${process.pid}-${Date.now()}`;
  let result: LegacyHomeMigration;
  try {
    const bytes = copyTree(legacy, temporary, true);
    let rewrittenValues = 0;
    for (const state of STATE_DIRS) {
      const database = NodePath.join(temporary, state, "statev2.sqlite");
      if (exists(database)) rewrittenValues += finishDatabase(database, legacy, home);
    }
    NodeFS.mkdirSync(home, { recursive: true });
    const entries = [...NodeFS.readdirSync(temporary)].sort(
      (a, b) => Number(STATE_DIRS.includes(a)) - Number(STATE_DIRS.includes(b)),
    );
    for (const name of entries) {
      const target = NodePath.join(home, name);
      if (!exists(target)) NodeFS.renameSync(NodePath.join(temporary, name), target);
    }
    result = { status: "migrated", bytes, rewrittenValues };
  } catch (error) {
    result = { status: "failed", error: error instanceof Error ? error.message : String(error) };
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
