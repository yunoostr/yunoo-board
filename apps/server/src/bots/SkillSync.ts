import {
  type BotFileInvalidError,
  type BotNotFoundError,
  BotSkillRejectedError,
  BotStorageError,
  type SkillSyncApplyInput,
  type SkillSyncPlan,
  type SkillSyncPlanInput,
  type SkillSyncResult,
  type SkillSyncState,
  type SkillSyncStateInput,
} from "@yunoo/contracts";
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as Bots from "./Bots.ts";

type SyncError = BotNotFoundError | BotFileInvalidError | BotSkillRejectedError | BotStorageError;

/**
 * One version of a skill kept everywhere: the other versions become copies of it, their old
 * folders backed up first. Nothing is copied from the disk by itself: only a choice made in Yunoo,
 * or an edit made in the Atelier, goes to the copies.
 */
export class SkillSync extends Context.Service<
  SkillSync,
  {
    /** What keeping `keep` replaces: the copies, which a project tracks with git, which stay. */
    readonly plan: (
      input: SkillSyncPlanInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillSyncPlan, SyncError>;
    /**
     * Backs every copy up whole, reads the backup back, then makes each copy the kept version's
     * visible files. A copy that cannot be written is named; the others are written.
     */
    readonly apply: (
      input: SkillSyncApplyInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillSyncResult, SyncError>;
    /** The kept version and each copy: in step, modified elsewhere, or gone. Null when none. */
    readonly state: (input: SkillSyncStateInput) => Effect.Effect<SkillSyncState | null, SyncError>;
    /** Writes the kept version again over the copies modified elsewhere, backed up first. */
    readonly restore: (input: SkillSyncStateInput) => Effect.Effect<SkillSyncResult, SyncError>;
    /**
     * Puts back every folder as it was before the first sync, to the byte, modes and dates
     * included; a copy changed since the last sync is backed up first. The sync ends.
     */
    readonly revert: (input: SkillSyncStateInput) => Effect.Effect<SkillSyncResult, SyncError>;
    /** After an edit in the Atelier of one copy: the others get it, backed up first. */
    readonly afterEdit: (file: string) => Effect.Effect<void, SyncError>;
  }
>()("yunoo/bots/SkillSync") {}

const SKILL_FILE = "SKILL.md";
/** Backups kept besides the original one, which is never removed. */
const BACKUPS_KEPT = 5;

// Decoding: this service's own state file.
const SyncCopy = Schema.Struct({
  path: Schema.String,
  dir: Schema.String,
  fingerprint: Schema.String,
});
const SyncFile = Schema.Struct({
  kept: Schema.String,
  keptDir: Schema.String,
  keptFingerprint: Schema.String,
  copies: Schema.Array(SyncCopy),
  syncedAt: Schema.String,
  /** The backup from before the first sync, which revert puts back. */
  original: Schema.String,
  backups: Schema.Array(Schema.String),
});
type SyncFile = typeof SyncFile.Type;
const decodeSyncFile = Schema.decodeUnknownOption(Schema.fromJsonString(SyncFile));
const BackupManifest = Schema.Struct({
  folders: Schema.Array(Schema.Struct({ index: Schema.Number, dir: Schema.String })),
});
const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(BackupManifest));
const encodeManifest = Schema.encodeEffect(Schema.fromJsonString(BackupManifest));

const make = Effect.gen(function* () {
  const bots = yield* Bots.Bots;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const config = yield* ServerConfig.ServerConfig;
  const git = yield* Effect.serviceOption(GitVcsDriver.GitVcsDriver);
  const digest = yield* Digest.Digest;
  const lock = yield* Semaphore.make(1);
  const root = path.join(config.baseDir, "skill-sync");
  const stateFile = (name: string) => path.join(root, `${name}.json`);
  const backupsDir = (name: string) => path.join(root, name, "backups");
  const keptSnapshot = (name: string) => path.join(root, name, "kept");
  const storage =
    (operation: "read" | "write" | "delete") => (cause: PlatformError.PlatformError) =>
      new BotStorageError({ operation, cause });
  const real = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => file));

  /** A folder's visible regular files, `/`-separated and sorted; links and dot entries left out. */
  const visibleFiles = Effect.fn("SkillSync.visibleFiles")(function* (dir: string) {
    const found: Array<string> = [];
    const queue: Array<string> = [""];
    while (queue.length > 0) {
      const relative = queue.shift()!;
      const entries = yield* fs
        .readDirectory(path.join(dir, relative))
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of entries.toSorted()) {
        if (name.startsWith(".")) continue;
        const entry = relative === "" ? name : `${relative}/${name}`;
        const info = yield* fs.lstat(path.join(dir, ...entry.split("/"))).pipe(Effect.option);
        if (Option.isNone(info)) continue;
        if (info.value.type === "Directory") queue.push(entry);
        else if (info.value.type === "File") found.push(entry);
      }
    }
    return found.toSorted();
  });

  /**
   * What a folder's visible files hold: paths, bytes and modes (not on Windows). Line ends count
   * as `\n`, so git turning them into `\r\n` is no change.
   */
  const fingerprint = Effect.fn("SkillSync.fingerprint")(function* (dir: string) {
    const parts: Array<Uint8Array> = [];
    for (const file of yield* visibleFiles(dir)) {
      const full = path.join(dir, ...file.split("/"));
      const bytes = yield* fs.readFile(full).pipe(Effect.orElseSucceed(() => new Uint8Array()));
      const text = Buffer.from(bytes).toString("latin1").replaceAll("\r\n", "\n");
      const mode =
        platform === "win32"
          ? ""
          : String(
              yield* fs.stat(full).pipe(
                Effect.map((info) => info.mode & 0o777),
                Effect.orElseSucceed(() => 0),
              ),
            );
      parts.push(Buffer.from(`${file}\0${mode}\0${text.length}\0`), Buffer.from(text, "latin1"));
    }
    const sum = yield* digest.digest(Digest.sha256, Buffer.concat(parts));
    return Buffer.from(sum).toString("hex");
  });

  /** A read-only folder copied as is could not be pruned; its files keep their modes. */
  const ownerWritable: (dir: string) => Effect.Effect<void> = Effect.fnUntraced(function* (
    dir: string,
  ) {
    const info = yield* fs.lstat(dir).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "Directory") return;
    yield* fs.chmod(dir, (info.value.mode & 0o777) | 0o700).pipe(Effect.ignore);
    const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
    for (const name of entries) yield* ownerWritable(path.join(dir, name));
  });

  /** A folder copied whole, hidden files, links, modes and dates included; then read back. */
  const backupFolder = Effect.fn("SkillSync.backupFolder")(function* (from: string, to: string) {
    yield* fs.makeDirectory(path.dirname(to), { recursive: true });
    yield* fs.copy(from, to, { overwrite: true, preserveTimestamps: true });
    if (platform !== "win32") yield* ownerWritable(to);
    // The backup is whole before a single file is replaced.
    if ((yield* fingerprint(from)) !== (yield* fingerprint(to))) {
      return yield* new BotSkillRejectedError({ reason: "partly-saved" });
    }
  });

  /**
   * Makes `to` hold `from`'s visible files: a file that differs is replaced through a temporary
   * file, one `from` lacks is removed. Hidden files stay, and nothing is written through a link.
   */
  const mirror = Effect.fn("SkillSync.mirror")(function* (from: string, to: string) {
    const wanted = yield* visibleFiles(from);
    const present = yield* visibleFiles(to);
    const realTo = yield* real(to);
    for (const file of wanted) {
      const target = path.join(to, ...file.split("/"));
      const folder = yield* real(path.dirname(target));
      const relative = path.relative(realTo, folder);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
      }
      const bytes = yield* fs.readFile(path.join(from, ...file.split("/")));
      const old = yield* fs.readFile(target).pipe(Effect.option);
      if (Option.isSome(old) && Buffer.from(old.value).equals(Buffer.from(bytes))) continue;
      yield* fs.makeDirectory(path.dirname(target), { recursive: true });
      yield* writeFileStringAtomically({ filePath: target, contents: bytes }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(HostProcess.Platform, platform),
      );
      if (platform !== "win32") {
        const mode = (yield* fs.stat(path.join(from, ...file.split("/")))).mode & 0o777;
        yield* fs.chmod(target, mode);
      }
    }
    for (const file of present.filter((entry) => !wanted.includes(entry))) {
      yield* fs.remove(path.join(to, ...file.split("/")));
    }
  });

  const readState = (name: string) =>
    fs.readFileString(stateFile(name)).pipe(
      Effect.map(decodeSyncFile),
      Effect.orElseSucceed(() => Option.none<SyncFile>()),
    );
  const writeState = (name: string, state: SyncFile) =>
    writeFileStringAtomically({
      filePath: stateFile(name),
      contents: `${JSON.stringify(state, null, 2)}\n`,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(storage("write")),
    );

  /** Whether git tracks `file` in the repository holding it. */
  const tracked = (file: string) =>
    Option.isNone(git)
      ? Effect.succeed(false)
      : git.value
          .execute({
            operation: "skill-sync.tracked",
            cwd: path.dirname(file),
            args: ["ls-files", "--error-unmatch", "--", path.basename(file)],
            allowNonZeroExit: true,
            timeoutMs: 10_000,
          })
          .pipe(
            Effect.map((result) => result.exitCode === 0),
            Effect.orElseSucceed(() => false),
          );

  /** The versions of `name`: the kept one, the copies (one per real folder), those left aside. */
  const versionsOf = Effect.fn("SkillSync.versionsOf")(function* (
    name: string,
    keep: string,
    projectRoots: ReadonlyArray<string>,
  ) {
    const entry = (yield* bots.skillLibrary({ projectRoots })).find((skill) => skill.name === name);
    const kept = entry?.versions.find((version) => version.path === keep);
    if (entry === undefined || kept === undefined) {
      return yield* new BotSkillRejectedError({ reason: "unknown-skill" });
    }
    const keptDir = yield* real(path.dirname(kept.path));
    const seen = new Set([keptDir]);
    const copies: Array<{ readonly path: string; readonly dir: string; readonly origin: string }> =
      [];
    const aside: Array<{ readonly path: string; readonly reason: "plugin" }> = [];
    for (const version of entry.versions) {
      if (version.path === kept.path) continue;
      if (version.origin === "plugin") {
        aside.push({ path: version.path, reason: "plugin" });
        continue;
      }
      // Two paths to one real folder are written once.
      const dir = yield* real(path.dirname(version.path));
      if (seen.has(dir)) continue;
      seen.add(dir);
      copies.push({ path: version.path, dir, origin: version.origin });
    }
    return { kept, keptDir, copies, aside };
  });

  let backupCount = 0;
  // Sorted by date; the count keeps two backups of the same millisecond apart.
  const newBackupId = Effect.map(
    DateTime.now,
    (now) =>
      `${DateTime.formatIso(now).replace(/[:.]/g, "-")}-${String(++backupCount).padStart(4, "0")}`,
  );

  /** Every folder in `dirs` backed up whole under one id, with what each was. */
  const backup = Effect.fn("SkillSync.backup")(function* (
    name: string,
    dirs: ReadonlyArray<string>,
  ) {
    const id = yield* newBackupId;
    const dir = path.join(backupsDir(name), id);
    for (const [index, from] of dirs.entries()) {
      yield* backupFolder(from, path.join(dir, String(index)));
    }
    const manifest = yield* encodeManifest({
      folders: dirs.map((from, index) => ({ index, dir: from })),
    }).pipe(Effect.orDie);
    yield* fs
      .writeFileString(path.join(dir, "manifest.json"), manifest)
      .pipe(Effect.mapError(storage("write")));
    return id;
  });

  /** Keeps the last backups and the original one. */
  const pruneBackups = Effect.fn("SkillSync.pruneBackups")(function* (
    name: string,
    state: SyncFile,
  ) {
    const others = state.backups.filter((id) => id !== state.original);
    const dropped = others.slice(0, Math.max(0, others.length - BACKUPS_KEPT));
    for (const id of dropped) {
      yield* fs.remove(path.join(backupsDir(name), id), { recursive: true }).pipe(Effect.ignore);
    }
    return { ...state, backups: state.backups.filter((id) => !dropped.includes(id)) };
  });

  /** Writes the kept snapshot to each copy; the ones that fail are named, not undone. */
  const writeCopies = Effect.fn("SkillSync.writeCopies")(function* (
    from: string,
    copies: ReadonlyArray<{ readonly path: string; readonly dir: string }>,
  ) {
    const replaced: Array<string> = [];
    const failed: Array<{ readonly path: string; readonly reason: string }> = [];
    for (const copy of copies) {
      const outcome = yield* mirror(from, copy.dir).pipe(Effect.exit);
      if (outcome._tag === "Success") replaced.push(copy.path);
      else failed.push({ path: copy.path, reason: "cannot-write" });
    }
    return { replaced, failed };
  });

  const plan: SkillSync["Service"]["plan"] = Effect.fn("SkillSync.plan")(function* ({
    name,
    keep,
    from,
    projectRoots,
  }) {
    const { kept, keptDir, copies, aside } = yield* versionsOf(name, keep, projectRoots);
    // From a draft, the kept version's folder is replaced as well.
    const replaced =
      from === undefined
        ? copies
        : [{ path: kept.path, dir: keptDir, origin: kept.origin }, ...copies];
    return {
      keep,
      copies: yield* Effect.forEach(replaced, (copy) =>
        Effect.map(tracked(copy.path), (gitTracked) => ({
          path: copy.path,
          origin: copy.origin,
          gitTracked,
        })),
      ),
      leftAside: aside,
    };
  });

  const apply: SkillSync["Service"]["apply"] = Effect.fn("SkillSync.apply")(function* ({
    name,
    keep,
    skip,
    from,
    projectRoots,
  }) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const { keptDir, copies } = yield* versionsOf(name, keep, projectRoots);
        const chosen = copies.filter((copy) => !skip.includes(copy.path));
        // A draft that is gone or has no SKILL.md would empty the kept folder: refused first.
        const draft =
          from === undefined
            ? undefined
            : yield* bots.skillDraft(from).pipe(Effect.andThen(bots.skillDraftFile(from)));
        if (
          draft !== undefined &&
          !(yield* fs.exists(draft).pipe(Effect.orElseSucceed(() => false)))
        ) {
          return yield* new BotSkillRejectedError({ reason: "unknown-skill" });
        }
        const previous = yield* readState(name);
        const id = yield* backup(name, [keptDir, ...chosen.map((copy) => copy.dir)]).pipe(
          Effect.mapError((cause): SyncError =>
            cause._tag === "PlatformError" ? storage("write")(cause) : cause,
          ),
        );
        // A bot's draft becomes the kept version, written over it once everything is backed up.
        if (draft !== undefined) {
          yield* mirror(path.dirname(draft), keptDir).pipe(
            Effect.mapError((cause): SyncError =>
              cause._tag === "PlatformError" ? storage("write")(cause) : cause,
            ),
          );
        }
        // The kept version as chosen: copies and later restores come from it.
        yield* fs.remove(keptSnapshot(name), { recursive: true }).pipe(Effect.ignore);
        yield* backupFolder(keptDir, keptSnapshot(name)).pipe(
          Effect.mapError((cause): SyncError =>
            cause._tag === "PlatformError" ? storage("write")(cause) : cause,
          ),
        );
        const { replaced, failed } = yield* writeCopies(keptSnapshot(name), chosen);
        const keptFingerprint = yield* fingerprint(keptDir).pipe(Effect.mapError(storage("read")));
        const state: SyncFile = {
          kept: keep,
          keptDir,
          keptFingerprint,
          copies: yield* Effect.forEach(
            chosen.filter((copy) => replaced.includes(copy.path)),
            (copy) =>
              Effect.map(fingerprint(copy.dir), (print) => ({
                path: copy.path,
                dir: copy.dir,
                fingerprint: print,
              })),
          ).pipe(Effect.mapError(storage("read"))),
          syncedAt: DateTime.formatIso(yield* DateTime.now),
          original: Option.match(previous, { onNone: () => id, onSome: (found) => found.original }),
          backups: [
            ...Option.match(previous, { onNone: () => [], onSome: (found) => found.backups }),
            id,
          ],
        };
        yield* writeState(name, yield* pruneBackups(name, state));
        yield* bots.notifyLibraryChanged;
        return { replaced, failed };
      }),
    );
  });

  const state: SkillSync["Service"]["state"] = Effect.fn("SkillSync.state")(function* ({ name }) {
    const found = yield* readState(name);
    if (Option.isNone(found)) return null;
    const sync = found.value;
    /** The last write among a folder's visible files, to date a change made elsewhere. */
    const changedAt = Effect.fnUntraced(function* (dir: string) {
      let last = 0;
      for (const file of yield* visibleFiles(dir)) {
        const info = yield* fs.stat(path.join(dir, ...file.split("/"))).pipe(Effect.option);
        if (Option.isSome(info) && Option.isSome(info.value.mtime)) {
          last = Math.max(last, info.value.mtime.value.getTime());
        }
      }
      return last === 0 ? null : DateTime.formatIso(DateTime.makeUnsafe(last));
    });
    const statusOf = Effect.fnUntraced(function* (dir: string, print: string) {
      const exists = yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false));
      if (!exists) return { status: "missing" as const, changedAt: null };
      if ((yield* fingerprint(dir)) === print)
        return { status: "synced" as const, changedAt: null };
      return { status: "modified" as const, changedAt: yield* changedAt(dir) };
    });
    const kept = yield* statusOf(sync.keptDir, sync.keptFingerprint);
    return {
      kept: sync.kept,
      keptStatus: kept.status,
      keptChangedAt: kept.changedAt,
      copies: yield* Effect.forEach(sync.copies, (copy) =>
        Effect.map(statusOf(copy.dir, copy.fingerprint), (found) => ({
          path: copy.path,
          ...found,
        })),
      ),
      syncedAt: sync.syncedAt,
    };
  });

  const restore: SkillSync["Service"]["restore"] = Effect.fn("SkillSync.restore")(function* ({
    name,
  }) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const found = yield* readState(name);
        if (Option.isNone(found)) return { replaced: [], failed: [] };
        const sync = found.value;
        const all = [
          { path: sync.kept, dir: sync.keptDir, fingerprint: sync.keptFingerprint },
          ...sync.copies,
        ];
        const changed: Array<(typeof all)[number]> = [];
        for (const copy of all) {
          const now = yield* fingerprint(copy.dir).pipe(Effect.orElseSucceed(() => ""));
          if (now !== copy.fingerprint) changed.push(copy);
        }
        if (changed.length === 0) return { replaced: [], failed: [] };
        const id = yield* backup(
          name,
          yield* Effect.filter(
            changed.map((copy) => copy.dir),
            (dir) => fs.exists(dir).pipe(Effect.orElseSucceed(() => false)),
          ),
        ).pipe(
          Effect.mapError((cause): SyncError =>
            cause._tag === "PlatformError" ? storage("write")(cause) : cause,
          ),
        );
        const result = yield* writeCopies(keptSnapshot(name), changed);
        const prints = new Map<string, string>();
        for (const copy of all) {
          prints.set(copy.dir, yield* fingerprint(copy.dir).pipe(Effect.orElseSucceed(() => "")));
        }
        yield* writeState(
          name,
          yield* pruneBackups(name, {
            ...sync,
            keptFingerprint: prints.get(sync.keptDir) ?? sync.keptFingerprint,
            copies: sync.copies.map((copy) => ({
              ...copy,
              fingerprint: prints.get(copy.dir) ?? copy.fingerprint,
            })),
            backups: [...sync.backups, id],
          }),
        );
        yield* bots.notifyLibraryChanged;
        return result;
      }),
    );
  });

  const revert: SkillSync["Service"]["revert"] = Effect.fn("SkillSync.revert")(function* ({
    name,
  }) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const found = yield* readState(name);
        if (Option.isNone(found)) return { replaced: [], failed: [] };
        const sync = found.value;
        const originalDir = path.join(backupsDir(name), sync.original);
        const manifest = yield* fs.readFileString(path.join(originalDir, "manifest.json")).pipe(
          Effect.map(decodeManifest),
          Effect.orElseSucceed(() => Option.none<typeof BackupManifest.Type>()),
        );
        if (Option.isNone(manifest)) {
          return yield* new BotSkillRejectedError({ reason: "unknown-skill" });
        }
        // A folder changed since the last sync is kept too, before it is put back.
        const all = [{ dir: sync.keptDir, fingerprint: sync.keptFingerprint }, ...sync.copies];
        const changed: Array<string> = [];
        for (const copy of all) {
          const now = yield* fingerprint(copy.dir).pipe(Effect.orElseSucceed(() => ""));
          if (now !== "" && now !== copy.fingerprint) changed.push(copy.dir);
        }
        if (changed.length > 0) {
          yield* backup(name, changed).pipe(
            Effect.mapError((cause): SyncError =>
              cause._tag === "PlatformError" ? storage("write")(cause) : cause,
            ),
          );
        }
        const replaced: Array<string> = [];
        const failed: Array<{ readonly path: string; readonly reason: string }> = [];
        for (const folder of manifest.value.folders) {
          const from = path.join(originalDir, String(folder.index));
          const outcome = yield* Effect.gen(function* () {
            yield* fs.remove(folder.dir, { recursive: true });
            yield* fs.copy(from, folder.dir, { overwrite: true, preserveTimestamps: true });
          }).pipe(Effect.exit);
          const file = path.join(folder.dir, SKILL_FILE);
          if (outcome._tag === "Success") replaced.push(file);
          else failed.push({ path: file, reason: "cannot-write" });
        }
        if (failed.length === 0) {
          yield* fs.remove(stateFile(name)).pipe(Effect.ignore);
          yield* fs.remove(path.join(root, name), { recursive: true }).pipe(Effect.ignore);
        }
        yield* bots.notifyLibraryChanged;
        return { replaced, failed };
      }),
    );
  });

  const afterEdit: SkillSync["Service"]["afterEdit"] = Effect.fn("SkillSync.afterEdit")(
    function* (file) {
      const dir = yield* real(path.dirname(file));
      const entries = yield* fs
        .readDirectory(root)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const entry of entries.filter((name) => name.endsWith(".json"))) {
        const name = entry.slice(0, -".json".length);
        const found = yield* readState(name);
        if (Option.isNone(found)) continue;
        const sync = found.value;
        const dirs = [sync.keptDir, ...sync.copies.map((copy) => copy.dir)];
        if (!dirs.includes(dir)) continue;
        yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const others = [
              { path: sync.kept, dir: sync.keptDir },
              ...sync.copies.map(({ path: copyPath, dir: copyDir }) => ({
                path: copyPath,
                dir: copyDir,
              })),
            ].filter((copy) => copy.dir !== dir);
            const id = yield* backup(
              name,
              others.map((copy) => copy.dir),
            );
            yield* fs.remove(keptSnapshot(name), { recursive: true }).pipe(Effect.ignore);
            yield* backupFolder(dir, keptSnapshot(name));
            yield* writeCopies(keptSnapshot(name), others);
            const printOf = (copyDir: string) =>
              fingerprint(copyDir).pipe(Effect.orElseSucceed(() => ""));
            yield* writeState(
              name,
              yield* pruneBackups(name, {
                ...sync,
                keptFingerprint: yield* printOf(sync.keptDir),
                copies: yield* Effect.forEach(sync.copies, (copy) =>
                  Effect.map(printOf(copy.dir), (print) => ({ ...copy, fingerprint: print })),
                ),
                backups: [...sync.backups, id],
              }),
            );
          }).pipe(
            Effect.mapError((cause): SyncError =>
              cause._tag === "PlatformError" ? storage("write")(cause) : cause,
            ),
          ),
        );
        yield* bots.notifyLibraryChanged;
      }
    },
  );

  return SkillSync.of({ plan, apply, state, restore, revert, afterEdit });
});

export const layer = Layer.effect(SkillSync, make);
