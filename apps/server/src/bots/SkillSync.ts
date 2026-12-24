import {
  BotId,
  type BotFileInvalidError,
  type BotNotFoundError,
  BotSkillRejectedError,
  BotStorageError,
  type SkillSyncApplyInput,
  type SkillSyncBackups,
  type SkillSyncPlan,
  type SkillSyncPlanInput,
  type SkillSyncResult,
  type SkillSyncRevertPlan,
  type SkillSyncState,
  type SkillSyncStateInput,
  SkillSyncRecordsError,
} from "@yunoo/contracts";
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as Bots from "./Bots.ts";

type SyncError =
  | BotNotFoundError
  | BotFileInvalidError
  | BotSkillRejectedError
  | BotStorageError
  | SkillSyncRecordsError;

/**
 * One version of a skill kept everywhere: the other versions become copies of it. No file is ever
 * lost: every folder is backed up before Yunoo writes in it, backups are never removed, and each
 * folder keeps its own original, as it was the first time Yunoo replaced it. Nothing is copied
 * from the disk by itself: only a choice made in Yunoo, or an edit made in the Atelier.
 */
export class SkillSync extends Context.Service<
  SkillSync,
  {
    /** What keeping `keep` replaces, which a project tracks with git, and what stays aside. */
    readonly plan: (
      input: SkillSyncPlanInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillSyncPlan, SyncError>;
    /**
     * Backs every folder up, records the originals, then makes each copy the kept version's
     * visible files. A copy that cannot be written is named; the others are written.
     */
    readonly apply: (
      input: SkillSyncApplyInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillSyncResult, SyncError>;
    /** The kept version and each copy: in step, modified elsewhere, or gone. Null when none. */
    readonly state: (input: SkillSyncStateInput) => Effect.Effect<SkillSyncState | null, SyncError>;
    /** Writes the kept version again over the folders changed elsewhere, backed up first. */
    readonly restore: (input: SkillSyncStateInput) => Effect.Effect<SkillSyncResult, SyncError>;
    /** What "go back" will put back, before it does. */
    readonly revertPlan: (
      input: SkillSyncStateInput,
    ) => Effect.Effect<SkillSyncRevertPlan, SyncError>;
    /**
     * Puts each folder's own original back, to the byte, after backing up what is there now. A
     * folder that is gone is made again where its parent still is; the others go on. The sync ends.
     */
    readonly revert: (input: SkillSyncStateInput) => Effect.Effect<SkillSyncResult, SyncError>;
    /** How much room the backups take, and how much the old ones do. */
    readonly backups: (input: SkillSyncStateInput) => Effect.Effect<SkillSyncBackups, SyncError>;
    /**
     * Removes the old backups, asked by the user: never a folder's original, nor the version every
     * folder gets. Yunoo never does it by itself.
     */
    readonly prune: (input: SkillSyncStateInput) => Effect.Effect<SkillSyncBackups, SyncError>;
    /** After an edit in the Atelier of one folder of a sync: the others get it, backed up first. */
    readonly afterEdit: (file: string) => Effect.Effect<void, SyncError>;
    /**
     * Before Yunoo writes a skill's folder for another reason (an update from GitHub): its backup
     * and its original, as a keep takes them, so "go back" brings it back. Refused through a link.
     */
    readonly beforeWrite: (name: string, file: string) => Effect.Effect<string | null, SyncError>;
    /** Once that folder is written, its original stands. */
    readonly afterWrite: (name: string, file: string) => Effect.Effect<void, SyncError>;
    /**
     * Puts one backup back over a skill's folder, to the byte, after backing up what is there.
     * False when that backup is gone. Refused through a link.
     */
    readonly restoreBackup: (
      name: string,
      id: string,
      file: string,
    ) => Effect.Effect<boolean, SyncError>;
  }
>()("yunoo/bots/SkillSync") {}

const SKILL_FILE = "SKILL.md";
const PARTIAL = ".partial";

// Decoding: this service's own files.
const SyncFolder = Schema.Struct({
  path: Schema.String,
  /** The real folder. */
  dir: Schema.String,
  /** What Yunoo last left there, exactly; null while it is being written. */
  print: Schema.NullOr(Schema.String),
  /** The same, line ends aside: what the page compares. */
  view: Schema.NullOr(Schema.String),
});
const SyncFile = Schema.Struct({
  kept: Schema.String,
  keptDir: Schema.String,
  /** The backup holding the version every folder gets. */
  source: Schema.String,
  /** The kept version's folder first. */
  folders: Schema.Array(SyncFolder),
  syncedAt: Schema.String,
  /** The bot whose proposal every folder got. */
  by: Schema.optional(BotId),
});
type SyncFile = typeof SyncFile.Type;
const decodeSyncFile = Schema.decodeUnknownOption(Schema.fromJsonString(SyncFile));
/**
 * Each folder's original backup, by real folder: never removed. It is written before the first
 * file changes, then confirmed; one a stop left unconfirmed over an untouched folder is dropped at
 * the next start, as nothing was replaced.
 */
const Originals = Schema.Record(
  Schema.String,
  Schema.Struct({ id: Schema.String, confirmed: Schema.Boolean }),
);
type Originals = typeof Originals.Type;
const decodeOriginals = Schema.decodeUnknownOption(Schema.fromJsonString(Originals));
const BackupMeta = Schema.Struct({
  dir: Schema.String,
  print: Schema.String,
  createdAt: Schema.String,
});
type BackupMeta = typeof BackupMeta.Type;
const decodeBackupMeta = Schema.decodeUnknownOption(Schema.fromJsonString(BackupMeta));
const encodeBackupMeta = Schema.encodeEffect(Schema.fromJsonString(BackupMeta));
const isRejected = Schema.is(BotSkillRejectedError);
const isRecordsError = Schema.is(SkillSyncRecordsError);
const encodeOriginals = Schema.encodeEffect(Schema.fromJsonString(Originals));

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
  const home = (name: string) => path.join(root, name);
  const stateFile = (name: string) => path.join(home(name), "state.json");
  const originalsFile = (name: string) => path.join(home(name), "originals.json");
  const backupsDir = (name: string) => path.join(home(name), "backups");
  const backupFiles = (name: string, id: string) => path.join(backupsDir(name), id, "files");
  const storage =
    (operation: "read" | "write" | "delete") => (cause: PlatformError.PlatformError) =>
      new BotStorageError({ operation, cause });
  const writing = <A, E, R>(effect: Effect.Effect<A, E | PlatformError.PlatformError, R>) =>
    effect.pipe(
      Effect.catchIf(PlatformError.isPlatformError, (cause) =>
        Effect.fail(storage("write")(cause)),
      ),
    );
  const real = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => file));
  const lstat = (file: string) => fs.lstat(file).pipe(Effect.option);
  const writeJson = (file: string, value: string) =>
    writeFileStringAtomically({ filePath: file, contents: value }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(storage("write")),
    );

  /** Every entry under `dir`, hidden ones and links included, `/`-separated and sorted. */
  const entriesOf = Effect.fn("SkillSync.entriesOf")(function* (dir: string) {
    const found: Array<{ readonly path: string; readonly info: FileSystem.File.Info }> = [];
    const queue: Array<string> = [""];
    while (queue.length > 0) {
      const relative = queue.shift()!;
      const names = yield* fs
        .readDirectory(path.join(dir, ...relative.split("/").filter(Boolean)))
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of names.toSorted()) {
        const entry = relative === "" ? name : `${relative}/${name}`;
        const info = yield* lstat(path.join(dir, ...entry.split("/")));
        if (Option.isNone(info)) continue;
        found.push({ path: entry, info: info.value });
        if (info.value.type === "Directory") queue.push(entry);
      }
    }
    return found.toSorted((left, right) => left.path.localeCompare(right.path));
  });

  const hash = (parts: ReadonlyArray<Uint8Array>) =>
    Effect.map(digest.digest(Digest.sha256, Buffer.concat(parts)), (sum) =>
      Buffer.from(sum).toString("hex"),
    );

  /**
   * Everything a folder holds: every entry, hidden ones included, each file's exact bytes and
   * mode (not on Windows), each link's target. What a backup must match, and what tells a folder
   * changed. A folder that is gone reads as "missing".
   */
  const exactPrint = Effect.fn("SkillSync.exactPrint")(function* (dir: string) {
    if (Option.isNone(yield* lstat(dir))) return "missing";
    const parts: Array<Uint8Array> = [];
    for (const entry of yield* entriesOf(dir)) {
      const full = path.join(dir, ...entry.path.split("/"));
      const mode = platform === "win32" ? "" : String(entry.info.mode & 0o777);
      if (entry.info.type === "File") {
        const bytes = yield* fs.readFile(full);
        parts.push(Buffer.from(`f\0${entry.path}\0${mode}\0${bytes.length}\0`), bytes);
      } else if (entry.info.type === "SymbolicLink") {
        parts.push(Buffer.from(`l\0${entry.path}\0${yield* fs.readLink(full)}\0`));
      } else {
        parts.push(Buffer.from(`d\0${entry.path}\0`));
      }
    }
    return yield* hash(parts);
  });

  /** The visible files as the page sees them: a change of line ends alone is no change. */
  const viewPrint = Effect.fn("SkillSync.viewPrint")(function* (dir: string) {
    if (Option.isNone(yield* lstat(dir))) return "missing";
    const parts: Array<Uint8Array> = [];
    for (const entry of yield* entriesOf(dir)) {
      if (
        entry.info.type !== "File" ||
        entry.path.split("/").some((part) => part.startsWith("."))
      ) {
        continue;
      }
      const bytes = yield* fs.readFile(path.join(dir, ...entry.path.split("/")));
      const text = Buffer.from(bytes).toString("latin1").replaceAll("\r\n", "\n");
      const mode = platform === "win32" ? "" : String(entry.info.mode & 0o777);
      parts.push(
        Buffer.from(`${entry.path}\0${mode}\0${text.length}\0`),
        Buffer.from(text, "latin1"),
      );
    }
    return yield* hash(parts);
  });

  /** Whether any entry of the folder is a link: Yunoo writes through none of them. */
  const hasLink = (dir: string) =>
    Effect.map(entriesOf(dir), (entries) =>
      entries.some((entry) => entry.info.type === "SymbolicLink"),
    );

  /**
   * Whether a noted real folder now leads somewhere else: it, or the nearest folder above it that
   * is there, became a link or sits under one. Nothing is written there, at any level.
   */
  const leadsElsewhere = Effect.fn("SkillSync.leadsElsewhere")(function* (dir: string) {
    let at = dir;
    while (Option.isNone(yield* lstat(at))) {
      const up = path.dirname(at);
      if (up === at) return false;
      at = up;
    }
    return (yield* fs.realPath(at).pipe(Effect.orElseSucceed(() => null))) !== at;
  });

  /**
   * Copies a folder exactly into `to`, which must not exist: files with their bytes, modes and
   * dates, links as links with their own target, never followed.
   */
  const copyExact = Effect.fn("SkillSync.copyExact")(function* (from: string, to: string) {
    yield* fs.makeDirectory(to, { recursive: true });
    for (const entry of yield* entriesOf(from)) {
      const source = path.join(from, ...entry.path.split("/"));
      const target = path.join(to, ...entry.path.split("/"));
      if (entry.info.type === "Directory") {
        yield* fs.makeDirectory(target, { recursive: true });
      } else if (entry.info.type === "SymbolicLink") {
        yield* fs.symlink(yield* fs.readLink(source), target);
      } else if (entry.info.type === "File") {
        yield* fs.writeFile(target, yield* fs.readFile(source));
        if (platform !== "win32") yield* fs.chmod(target, entry.info.mode & 0o777);
        const date = Option.getOrUndefined(entry.info.mtime);
        if (date !== undefined) yield* fs.utimes(target, date, date);
      }
    }
  });

  // Beside a folder while another takes its place: hidden, so no skill list reads them.
  const beside = (dir: string, role: "new" | "old") =>
    path.join(path.dirname(dir), `.yunoo-${path.basename(dir)}.${role}`);
  /**
   * A swap a stop or a failure cut short: the folder left aside comes back when its place is
   * empty; otherwise what is beside is a leftover, and goes.
   */
  const settleSwap = Effect.fn("SkillSync.settleSwap")(function* (dir: string) {
    const fresh = beside(dir, "new");
    const old = beside(dir, "old");
    if (Option.isNone(yield* lstat(dir)) && Option.isSome(yield* lstat(old))) {
      yield* fs.rename(old, dir);
    }
    yield* fs.remove(fresh, { recursive: true, force: true });
    if (Option.isSome(yield* lstat(dir))) yield* fs.remove(old, { recursive: true, force: true });
  });
  /**
   * Puts an exact copy of `from` in place of `dir`: written beside it first, then the folders
   * swapped, so a stop never leaves `dir` empty or half written. A second rename that fails
   * puts the folder back at once.
   */
  const swapIn = Effect.fn("SkillSync.swapIn")(function* (from: string, dir: string) {
    yield* settleSwap(dir);
    const fresh = beside(dir, "new");
    const old = beside(dir, "old");
    yield* copyExact(from, fresh);
    const there = Option.isSome(yield* lstat(dir));
    if (there) yield* fs.rename(dir, old);
    yield* fs
      .rename(fresh, dir)
      .pipe(Effect.tapError(() => (there ? fs.rename(old, dir).pipe(Effect.ignore) : Effect.void)));
    // The swap is done: a leftover that will not go is settled by the next one, or at start.
    if (there) yield* fs.remove(old, { recursive: true }).pipe(Effect.ignore);
  });

  const readMeta = (name: string, id: string) =>
    fs.readFileString(path.join(backupsDir(name), id, "meta.json")).pipe(
      Effect.map(decodeBackupMeta),
      Effect.orElseSucceed(() => Option.none<BackupMeta>()),
    );
  const backupIds = (name: string) =>
    fs.readDirectory(backupsDir(name)).pipe(
      Effect.map((names) => names.filter((id) => !id.endsWith(PARTIAL)).toSorted()),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );

  let backupCount = 0;
  const newBackupId = Effect.map(
    DateTime.now,
    (now) =>
      `${DateTime.formatIso(now).replace(/[:.]/g, "-")}-${String(++backupCount).padStart(4, "0")}`,
  );

  /**
   * A whole backup of `dir`, read back before it counts: written beside, then renamed into place,
   * so a stop halfway leaves a `.partial` folder the next start removes. A folder already backed up
   * with the same content is not backed up again. Null when the folder is gone.
   */
  const backupOf = Effect.fn("SkillSync.backupOf")(function* (name: string, dir: string) {
    const print = yield* exactPrint(dir);
    if (print === "missing") return null;
    for (const id of yield* backupIds(name)) {
      const meta = yield* readMeta(name, id);
      if (Option.isSome(meta) && meta.value.dir === dir && meta.value.print === print) return id;
    }
    // A start again within the same millisecond counts from one again: a taken id is skipped.
    let id = yield* newBackupId;
    while (
      (yield* fs.exists(path.join(backupsDir(name), id))) ||
      (yield* fs.exists(path.join(backupsDir(name), `${id}${PARTIAL}`)))
    ) {
      id = yield* newBackupId;
    }
    const partial = path.join(backupsDir(name), `${id}${PARTIAL}`);
    yield* copyExact(dir, path.join(partial, "files"));
    if ((yield* exactPrint(path.join(partial, "files"))) !== print) {
      return yield* new BotSkillRejectedError({ reason: "partly-saved" });
    }
    const meta: BackupMeta = { dir, print, createdAt: DateTime.formatIso(yield* DateTime.now) };
    yield* fs.writeFileString(
      path.join(partial, "meta.json"),
      yield* encodeBackupMeta(meta).pipe(Effect.orDie),
    );
    yield* fs.rename(partial, path.join(backupsDir(name), id));
    return id;
  });

  /**
   * A record of this service: none only when the file is absent. One that is there but does not
   * read stops the action before anything is written, and is never written over.
   */
  const readRecord = Effect.fn("SkillSync.readRecord")(function* <A>(
    file: string,
    decode: (text: string) => Option.Option<A>,
  ) {
    const broken = () => new SkillSyncRecordsError({ folder: path.dirname(file) });
    if (Option.isNone(yield* lstat(file))) return Option.none<A>();
    const text = yield* fs.readFileString(file).pipe(Effect.mapError(broken));
    const decoded = decode(text);
    if (Option.isNone(decoded)) return yield* broken();
    return decoded;
  });
  const readState = (name: string) => readRecord(stateFile(name), decodeSyncFile);
  const writeState = (name: string, state: SyncFile) =>
    writeJson(stateFile(name), `${JSON.stringify(state, null, 2)}\n`);
  const readOriginals = (name: string) =>
    Effect.map(readRecord(originalsFile(name), decodeOriginals), (found) =>
      Option.getOrElse(found, (): Originals => ({})),
    );

  /**
   * Before Yunoo replaces a folder: its backup, and its original if it has none yet, written down
   * before the first file changes.
   */
  const writeOriginals = (name: string, originals: Originals) =>
    Effect.flatMap(encodeOriginals(originals).pipe(Effect.orDie), (text) =>
      writeJson(originalsFile(name), text),
    );
  const beforeReplace = Effect.fn("SkillSync.beforeReplace")(function* (name: string, dir: string) {
    const id = yield* backupOf(name, dir);
    if (id === null) return;
    const originals = yield* readOriginals(name);
    if (originals[dir] !== undefined) return;
    yield* writeOriginals(name, { ...originals, [dir]: { id, confirmed: false } });
  });
  /** Once a folder is written, its original stands. */
  const confirmOriginal = Effect.fn("SkillSync.confirmOriginal")(function* (
    name: string,
    dir: string,
  ) {
    const originals = yield* readOriginals(name);
    const entry = originals[dir];
    if (entry === undefined || entry.confirmed) return;
    yield* writeOriginals(name, { ...originals, [dir]: { ...entry, confirmed: true } });
  });

  /**
   * Makes `to` hold the visible files of `from`: a file that differs is replaced through a
   * temporary file, a visible file `from` lacks is removed. Hidden files stay. A folder with a link
   * anywhere in it is refused before anything is written.
   */
  const mirror = Effect.fn("SkillSync.mirror")(function* (from: string, to: string) {
    if (yield* hasLink(to)) return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
    const visible = (
      entries: ReadonlyArray<{ readonly path: string; readonly info: FileSystem.File.Info }>,
    ) =>
      entries
        .filter(
          (entry) =>
            entry.info.type === "File" &&
            !entry.path.split("/").some((part) => part.startsWith(".")),
        )
        .map((entry) => entry.path);
    const wanted = visible(yield* entriesOf(from));
    const present = visible(yield* entriesOf(to));
    yield* fs.makeDirectory(to, { recursive: true });
    for (const file of wanted) {
      const source = path.join(from, ...file.split("/"));
      const target = path.join(to, ...file.split("/"));
      const bytes = yield* fs.readFile(source);
      const old = yield* fs.readFile(target).pipe(Effect.option);
      if (Option.isNone(old) || !Buffer.from(old.value).equals(Buffer.from(bytes))) {
        yield* fs.makeDirectory(path.dirname(target), { recursive: true });
        yield* writeFileStringAtomically({ filePath: target, contents: bytes }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.provideService(HostProcess.Platform, platform),
        );
      }
      if (platform !== "win32") yield* fs.chmod(target, (yield* fs.stat(source)).mode & 0o777);
    }
    for (const file of present.filter((entry) => !wanted.includes(entry))) {
      yield* fs.remove(path.join(to, ...file.split("/")));
    }
  });

  /** Whether making `to` hold the visible files of `from` would change anything. */
  const wouldChange = Effect.fn("SkillSync.wouldChange")(function* (from: string, to: string) {
    const visible = Effect.fnUntraced(function* (dir: string) {
      const files = new Map<string, string>();
      for (const entry of yield* entriesOf(dir)) {
        if (
          entry.info.type !== "File" ||
          entry.path.split("/").some((part) => part.startsWith("."))
        ) {
          continue;
        }
        const mode = platform === "win32" ? "" : String(entry.info.mode & 0o777);
        const bytes = yield* fs.readFile(path.join(dir, ...entry.path.split("/")));
        files.set(entry.path, `${mode}\0${Buffer.from(bytes).toString("base64")}`);
      }
      return files;
    });
    const wanted = yield* visible(from);
    const present = yield* visible(to);
    return (
      wanted.size !== present.size ||
      [...wanted].some(([file, content]) => present.get(file) !== content)
    );
  });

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

  /**
   * The versions of `name`: the kept one, the copies (one per real folder), and the ones left
   * aside: a plugin's, which is never written, and one with a link in it, which nothing follows.
   */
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
    const aside: Array<{
      readonly path: string;
      readonly reason: "plugin" | "link" | "unreadable";
    }> = [];
    for (const version of entry.versions) {
      if (version.path === kept.path) continue;
      if (version.origin === "plugin") {
        aside.push({ path: version.path, reason: "plugin" });
        continue;
      }
      // Two paths to one real folder are written once; a skill folder that is a link is fine.
      const dir = yield* real(path.dirname(version.path));
      if (seen.has(dir)) continue;
      seen.add(dir);
      // A folder that cannot be read whole cannot be backed up: it stays as it is, named.
      const readable = yield* exactPrint(dir).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (!readable) aside.push({ path: version.path, reason: "unreadable" });
      else if (yield* hasLink(dir)) aside.push({ path: version.path, reason: "link" });
      else copies.push({ path: version.path, dir, origin: version.origin });
    }
    return { kept, keptDir, copies, aside };
  });

  /** Writes the source over each folder, backed up first; each one written is noted at once. */
  const replaceAll = Effect.fn("SkillSync.replaceAll")(function* (
    name: string,
    state: SyncFile,
    targets: ReadonlyArray<string>,
  ) {
    const replaced: Array<string> = [];
    const failed: Array<{ readonly path: string; readonly reason: string }> = [];
    const folders = [...state.folders];
    const current = () => ({ ...state, folders });
    for (const dir of targets) {
      const index = folders.findIndex((entry) => entry.dir === dir);
      const folder = folders[index];
      if (folder === undefined) continue;
      // A folder with a link in it, or reached through one, is left as it is, its original untouched.
      if ((yield* leadsElsewhere(dir)) || (yield* hasLink(dir))) {
        failed.push({ path: folder.path, reason: "link" });
        continue;
      }
      const outcome = yield* Effect.gen(function* () {
        // Already the source: nothing is replaced, so no original is taken.
        if (!(yield* wouldChange(backupFiles(name, state.source), dir))) return false;
        yield* beforeReplace(name, dir);
        // Checked again right before writing: a folder on the way may have become a link.
        if (yield* leadsElsewhere(dir)) {
          return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
        }
        yield* mirror(backupFiles(name, state.source), dir);
        yield* confirmOriginal(name, dir);
        return true;
      }).pipe(Effect.exit);
      if (outcome._tag === "Failure") {
        // The list read again right before the folder no longer reads: everything stops here.
        const records = Cause.findErrorOption(outcome.cause).pipe(Option.filter(isRecordsError));
        if (Option.isSome(records)) return yield* records.value;
        const throughLink = Cause.findErrorOption(outcome.cause).pipe(
          Option.exists((error) => isRejected(error) && error.reason === "unsafe-link"),
        );
        failed.push({ path: folder.path, reason: throughLink ? "link" : "cannot-write" });
        // Written to before it failed, its original stands for good; untouched, it is none: the
        // folder may change by hand before the next try, and that change is what goes back.
        // A list that no longer reads is left as it is.
        const originals = yield* readOriginals(name).pipe(Effect.orElseSucceed(() => null));
        const entry = originals?.[dir];
        if (originals !== null && entry !== undefined && !entry.confirmed) {
          const meta = yield* readMeta(name, entry.id);
          const now = yield* exactPrint(dir).pipe(Effect.orElseSucceed(() => ""));
          if (Option.isSome(meta) && now === meta.value.print) {
            const { [dir]: _dropped, ...others } = originals;
            yield* writeOriginals(name, others).pipe(Effect.ignore);
          } else {
            yield* confirmOriginal(name, dir).pipe(Effect.ignore);
          }
        }
        continue;
      }
      if (outcome.value) replaced.push(folder.path);
      const print = yield* exactPrint(dir);
      const view = yield* viewPrint(dir);
      folders[index] = { ...folder, print, view };
      yield* writeState(name, current());
    }
    return { replaced, failed, state: current() };
  });

  /**
   * A bot's draft that may become the one version: the merge of this skill, its header naming it,
   * plain files and folders only. Its token as the editor reads it, and every byte of it.
   */
  const draftOf = Effect.fn("SkillSync.draftOf")(function* (
    name: string,
    from: NonNullable<SkillSyncApplyInput["from"]>,
  ) {
    const draft = yield* bots.skillDraft(from);
    const dir = path.dirname(yield* bots.skillDraftFile(from));
    if (draft.merge?.name !== name) {
      return yield* new BotSkillRejectedError({ reason: "draft-mismatch" });
    }
    const entries = yield* entriesOf(dir);
    // A draft that is gone or has no SKILL.md would empty the kept folder.
    if (!entries.some((entry) => entry.path === SKILL_FILE && entry.info.type === "File")) {
      return yield* new BotSkillRejectedError({ reason: "unknown-skill" });
    }
    if (entries.some((entry) => entry.info.type !== "File" && entry.info.type !== "Directory")) {
      return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
    }
    const read = yield* bots.readSkillDraft(from);
    if (read.name !== name) return yield* new BotSkillRejectedError({ reason: "draft-mismatch" });
    return { dir, token: read.token, print: yield* exactPrint(dir) };
  });

  const plan: SkillSync["Service"]["plan"] = Effect.fn("SkillSync.plan")(function* ({
    name,
    keep,
    from,
    draftToken,
    projectRoots,
  }) {
    const draft =
      from === undefined
        ? undefined
        : yield* draftOf(name, from).pipe(
            Effect.catchIf(PlatformError.isPlatformError, (cause) =>
              Effect.fail(storage("read")(cause)),
            ),
          );
    if (draft !== undefined && draftToken !== undefined && draft.token !== draftToken) {
      return yield* new BotSkillRejectedError({ reason: "draft-changed" });
    }
    const { kept, keptDir, copies, aside } = yield* versionsOf(name, keep, projectRoots);
    // From a bot's draft, the kept version's folder is replaced as well.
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
      ...(draft === undefined ? {} : { draftPrint: draft.print }),
    };
  });

  const apply: SkillSync["Service"]["apply"] = Effect.fn("SkillSync.apply")(function* ({
    name,
    keep,
    skip,
    from,
    draftPrint,
    projectRoots,
  }) {
    return yield* lock.withPermits(1)(
      writing(
        Effect.gen(function* () {
          // Records that do not read stop it before anything is written.
          yield* readOriginals(name);
          yield* readState(name);
          const { kept, keptDir, copies } = yield* versionsOf(name, keep, projectRoots);
          const chosen = copies.filter((copy) => !skip.includes(copy.path));
          // 1. Backups: the source as it is, and every folder before anything changes.
          // A bot's draft is written only as it was read, to the byte.
          const draft = from === undefined ? undefined : yield* draftOf(name, from);
          if (draft !== undefined && draft.print !== draftPrint) {
            return yield* new BotSkillRejectedError({ reason: "draft-changed" });
          }
          // A bot's draft becomes the version every folder gets, the kept one's included.
          const source = yield* backupOf(name, draft === undefined ? keptDir : draft.dir);
          if (source === null) return yield* new BotSkillRejectedError({ reason: "unknown-skill" });
          if (draft !== undefined) {
            const meta = yield* readMeta(name, source);
            if (Option.isNone(meta) || meta.value.print !== draftPrint) {
              return yield* new BotSkillRejectedError({ reason: "draft-changed" });
            }
          }
          // A copy that cannot be backed up is left as it is, named; the others go on.
          const unread: Array<{ readonly path: string; readonly reason: string }> = [];
          const backedUp: Array<(typeof chosen)[number]> = [];
          for (const copy of chosen) {
            const outcome = yield* backupOf(name, copy.dir).pipe(Effect.exit);
            if (outcome._tag === "Success") backedUp.push(copy);
            else unread.push({ path: copy.path, reason: "unreadable" });
          }
          // 2. The state, with what each folder will be once written.
          const targets = [
            ...(draft === undefined ? [] : [keptDir]),
            ...backedUp.map((copy) => copy.dir),
          ];
          const keptPrint = draft === undefined ? yield* exactPrint(keptDir) : null;
          const keptView = draft === undefined ? yield* viewPrint(keptDir) : null;
          const state: SyncFile = {
            kept: kept.path,
            keptDir,
            source,
            folders: [
              { path: kept.path, dir: keptDir, print: keptPrint, view: keptView },
              ...backedUp.map((copy) => ({
                path: copy.path,
                dir: copy.dir,
                print: null,
                view: null,
              })),
            ],
            syncedAt: DateTime.formatIso(yield* DateTime.now),
            ...(from === undefined ? {} : { by: from.botId }),
          };
          yield* writeState(name, state);
          // 3. The replacements, each folder's original written down before its first change.
          const { replaced, failed } = yield* replaceAll(name, state, targets);
          yield* bots.notifyLibraryChanged;
          return { replaced, failed: [...unread, ...failed] };
        }),
      ),
    );
  });

  const state: SkillSync["Service"]["state"] = Effect.fn("SkillSync.state")(function* ({ name }) {
    const found = yield* readState(name);
    if (Option.isNone(found)) return null;
    const sync = found.value;
    /** The last write among a folder's files, to date a change made elsewhere. */
    const changedAt = Effect.fnUntraced(function* (dir: string) {
      let last = 0;
      for (const entry of yield* entriesOf(dir)) {
        if (entry.info.type === "File" && Option.isSome(entry.info.mtime)) {
          last = Math.max(last, entry.info.mtime.value.getTime());
        }
      }
      return last === 0 ? null : DateTime.formatIso(DateTime.makeUnsafe(last));
    });
    const statusOf = Effect.fnUntraced(function* (folder: SyncFile["folders"][number]) {
      const view = yield* viewPrint(folder.dir).pipe(Effect.orElseSucceed(() => "missing"));
      if (view === "missing") return { status: "missing" as const, changedAt: null };
      if (view === folder.view) return { status: "synced" as const, changedAt: null };
      return { status: "modified" as const, changedAt: yield* changedAt(folder.dir) };
    });
    const [first, ...rest] = sync.folders;
    const kept =
      first === undefined
        ? { status: "missing" as const, changedAt: null }
        : yield* statusOf(first);
    return {
      kept: sync.kept,
      keptStatus: kept.status,
      keptChangedAt: kept.changedAt,
      copies: yield* Effect.forEach(rest, (folder) =>
        Effect.map(statusOf(folder), (found) => ({ path: folder.path, ...found })),
      ),
      syncedAt: sync.syncedAt,
      ...(sync.by === undefined ? {} : { by: sync.by }),
    };
  });

  const restore: SkillSync["Service"]["restore"] = Effect.fn("SkillSync.restore")(function* ({
    name,
  }) {
    return yield* lock.withPermits(1)(
      writing(
        Effect.gen(function* () {
          const found = yield* readState(name);
          yield* readOriginals(name);
          if (Option.isNone(found)) return { replaced: [], failed: [] };
          const sync = found.value;
          const changed: Array<string> = [];
          for (const folder of sync.folders) {
            if ((yield* exactPrint(folder.dir)) !== folder.print) changed.push(folder.dir);
          }
          const { replaced, failed } = yield* replaceAll(name, sync, changed);
          yield* bots.notifyLibraryChanged;
          return { replaced, failed };
        }),
      ),
    );
  });

  /**
   * What must still be there for a gone skill folder to come back: the project or home folder of
   * `<root>/.claude/skills/<name>` and of Oh My Pi's `~/.omp/agent/skills/<name>`, and the bot's
   * own folder for `<bots>/<id>/skills/<name>`, so a deleted bot is never made again.
   */
  const holderOf = (dir: string) => {
    const above = path.dirname(path.dirname(dir));
    if (path.basename(above) === "agent" && path.basename(path.dirname(above)) === ".omp") {
      return path.dirname(path.dirname(above));
    }
    return path.basename(above).startsWith(".") ? path.dirname(above) : above;
  };

  /** Why a folder's original cannot go back, or null: the plan and "go back" ask the same. */
  const revertProblem = Effect.fn("SkillSync.revertProblem")(function* (
    name: string,
    dir: string,
    id: string,
  ) {
    const meta = yield* readMeta(name, id);
    const backup = yield* exactPrint(backupFiles(name, id)).pipe(
      Effect.orElseSucceed(() => "missing"),
    );
    if (Option.isNone(meta) || backup !== meta.value.print) return "no-backup" as const;
    if (yield* leadsElsewhere(dir)) return "link" as const;
    const holder = holderOf(dir);
    if (Option.isNone(yield* lstat(dir)) && Option.isNone(yield* lstat(holder))) {
      return "missing-parent" as const;
    }
    return null;
  });

  const revertPlan: SkillSync["Service"]["revertPlan"] = Effect.fn("SkillSync.revertPlan")(
    function* ({ name }) {
      const originals = yield* readOriginals(name);
      const sync = yield* readState(name);
      const pathOf = (dir: string) =>
        Option.match(sync, {
          onNone: () => path.join(dir, SKILL_FILE),
          onSome: (found) =>
            found.folders.find((folder) => folder.dir === dir)?.path ?? path.join(dir, SKILL_FILE),
        });
      const folders: Array<SkillSyncRevertPlan["folders"][number]> = [];
      for (const [dir, { id }] of Object.entries(originals).toSorted(([left], [right]) =>
        left.localeCompare(right),
      )) {
        const meta = yield* readMeta(name, id);
        folders.push({
          path: pathOf(dir),
          originalAt: Option.match(meta, { onNone: () => "", onSome: (found) => found.createdAt }),
          problem: yield* revertProblem(name, dir, id),
        });
      }
      return { folders };
    },
  );

  const revert: SkillSync["Service"]["revert"] = Effect.fn("SkillSync.revert")(function* ({
    name,
  }) {
    return yield* lock.withPermits(1)(
      writing(
        Effect.gen(function* () {
          const originals = yield* readOriginals(name);
          const sync = yield* readState(name);
          const pathOf = (dir: string) =>
            Option.match(sync, {
              onNone: () => path.join(dir, SKILL_FILE),
              onSome: (found) =>
                found.folders.find((folder) => folder.dir === dir)?.path ??
                path.join(dir, SKILL_FILE),
            });
          const replaced: Array<string> = [];
          const failed: Array<{ readonly path: string; readonly reason: string }> = [];
          for (const [dir, { id }] of Object.entries(originals)) {
            const outcome = yield* Effect.gen(function* () {
              const problem = yield* revertProblem(name, dir, id);
              if (problem !== null) return problem;
              const original = backupFiles(name, id);
              if ((yield* exactPrint(dir)) === (yield* exactPrint(original)))
                return "same" as const;
              // What is there now is kept as well, before the original goes back.
              yield* backupOf(name, dir);
              if (yield* leadsElsewhere(dir)) return "link" as const;
              const there = yield* lstat(dir);
              if (Option.isNone(there)) {
                yield* fs.makeDirectory(path.dirname(dir), { recursive: true });
              } else if (there.value.type !== "Directory") {
                return "cannot-write" as const;
              }
              yield* swapIn(original, dir);
              return "done" as const;
            }).pipe(Effect.exit);
            if (
              outcome._tag === "Success" &&
              (outcome.value === "done" || outcome.value === "same")
            ) {
              if (outcome.value === "done") replaced.push(pathOf(dir));
            } else {
              failed.push({
                path: pathOf(dir),
                reason: outcome._tag === "Success" ? outcome.value : "cannot-write",
              });
            }
          }
          // The sync ends; the backups and the originals stay.
          if (failed.length === 0) yield* fs.remove(stateFile(name)).pipe(Effect.ignore);
          yield* bots.notifyLibraryChanged;
          return { replaced, failed };
        }),
      ),
    );
  });

  const afterEdit: SkillSync["Service"]["afterEdit"] = Effect.fn("SkillSync.afterEdit")(
    function* (file) {
      const dir = yield* real(path.dirname(file));
      const names = yield* fs
        .readDirectory(root)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of names) {
        const changed = yield* lock
          .withPermits(1)(
            writing(
              Effect.gen(function* () {
                // Read under the lock: a sync running meanwhile is seen as it ends.
                const found = yield* readState(name);
                if (Option.isNone(found)) return false;
                const sync = found.value;
                if (!sync.folders.some((folder) => folder.dir === dir)) return false;
                yield* readOriginals(name);
                const source = yield* backupOf(name, dir);
                if (source === null) return false;
                const print = yield* exactPrint(dir);
                const view = yield* viewPrint(dir);
                const next: SyncFile = {
                  ...sync,
                  source,
                  folders: sync.folders.map((folder) =>
                    folder.dir === dir ? { ...folder, print, view } : folder,
                  ),
                };
                yield* writeState(name, next);
                yield* replaceAll(
                  name,
                  next,
                  next.folders.map((folder) => folder.dir).filter((other) => other !== dir),
                );
                return true;
              }),
            ),
          )
          .pipe(
            // The edit is saved; a skill whose records do not read gets nothing more, and says so
            // on its page.
            Effect.catchTags({
              SkillSyncRecordsError: (cause) =>
                Effect.logWarning("an edit was not copied: the skill's records do not read", {
                  cause,
                }).pipe(Effect.as(false)),
            }),
          );
        if (changed) yield* bots.notifyLibraryChanged;
      }
    },
  );

  // A backup a stop left halfway is not one, and an original over a folder nothing was written in
  // is not one either: both go at start.
  const tidy = Effect.fn("SkillSync.tidy")(function* (name: string) {
    const originals = yield* readOriginals(name);
    for (const dir of Object.keys(originals)) {
      yield* settleSwap(dir).pipe(Effect.ignore);
    }
    const kept: Record<string, Originals[string]> = {};
    let changed = false;
    for (const [dir, entry] of Object.entries(originals)) {
      if (entry.confirmed) {
        kept[dir] = entry;
        continue;
      }
      const meta = yield* readMeta(name, entry.id);
      const untouched =
        Option.isSome(meta) &&
        (yield* exactPrint(dir).pipe(Effect.orElseSucceed(() => ""))) === meta.value.print;
      changed = true;
      // Written to before the stop: the original stands for good, whatever comes next.
      if (!untouched) kept[dir] = { ...entry, confirmed: true };
    }
    if (changed) {
      yield* writeOriginals(name, kept).pipe(Effect.ignore);
    }
    for (const id of yield* fs
      .readDirectory(backupsDir(name))
      .pipe(Effect.orElseSucceed(() => []))) {
      if (id.endsWith(PARTIAL)) {
        yield* fs.remove(path.join(backupsDir(name), id), { recursive: true }).pipe(Effect.ignore);
      }
    }
  });
  // One skill whose records do not read is left as it is; the others and the server go on.
  for (const name of yield* fs.readDirectory(root).pipe(Effect.orElseSucceed(() => []))) {
    yield* tidy(name).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("a skill's sync records were left as they are", { name, cause }),
      ),
    );
  }

  /** The backups that must stay; the records not reading, it fails: nothing is then in doubt. */
  const stayingBackups = Effect.fn("SkillSync.stayingBackups")(function* (name: string) {
    const originals = yield* readRecord(originalsFile(name), decodeOriginals);
    const kept = new Set(
      Object.values(Option.getOrElse(originals, (): Originals => ({}))).map((entry) => entry.id),
    );
    const sync = yield* readRecord(stateFile(name), decodeSyncFile);
    if (Option.isSome(sync)) kept.add(sync.value.source);
    return kept;
  });
  /** Each backup's size, and whether it is one that must stay. */
  const backupSizes = Effect.fn("SkillSync.backupSizes")(function* (
    name: string,
    kept: ReadonlySet<string> | null,
  ) {
    const sizes: Array<{ readonly id: string; readonly bytes: number; readonly stays: boolean }> =
      [];
    for (const id of yield* backupIds(name)) {
      let bytes = 0;
      for (const entry of yield* entriesOf(path.join(backupsDir(name), id))) {
        if (entry.info.type === "File") bytes += Number(entry.info.size);
      }
      sizes.push({ id, bytes, stays: kept === null || kept.has(id) });
    }
    return sizes;
  });
  const summary = (sizes: ReadonlyArray<{ readonly bytes: number; readonly stays: boolean }>) => ({
    bytes: sizes.reduce((total, entry) => total + entry.bytes, 0),
    count: sizes.length,
    oldBytes: sizes
      .filter((entry) => !entry.stays)
      .reduce((total, entry) => total + entry.bytes, 0),
    oldCount: sizes.filter((entry) => !entry.stays).length,
    unreadable: null,
  });
  const backups: SkillSync["Service"]["backups"] = Effect.fn("SkillSync.backups")(function* ({
    name,
  }) {
    // Records that do not read: every backup counts as one to keep, and the page says so.
    const read = yield* Effect.exit(stayingBackups(name));
    const broken = read._tag === "Failure" ? Cause.findErrorOption(read.cause) : Option.none();
    return {
      ...summary(yield* backupSizes(name, read._tag === "Success" ? read.value : null)),
      unreadable: Option.isSome(broken) ? broken.value.folder : null,
    };
  });
  const prune: SkillSync["Service"]["prune"] = Effect.fn("SkillSync.prune")(function* ({ name }) {
    return yield* lock.withPermits(1)(
      writing(
        Effect.gen(function* () {
          const kept = yield* stayingBackups(name);
          for (const entry of yield* backupSizes(name, kept)) {
            if (!entry.stays) {
              yield* fs.remove(path.join(backupsDir(name), entry.id), { recursive: true });
            }
          }
          return summary(yield* backupSizes(name, kept));
        }),
      ),
    );
  });

  const beforeWrite: SkillSync["Service"]["beforeWrite"] = Effect.fn("SkillSync.beforeWrite")(
    function* (name, file) {
      return yield* lock.withPermits(1)(
        writing(
          Effect.gen(function* () {
            const dir = yield* real(path.dirname(file));
            if ((yield* leadsElsewhere(dir)) || (yield* hasLink(dir))) {
              return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
            }
            yield* beforeReplace(name, dir);
            return yield* backupOf(name, dir);
          }),
        ),
      );
    },
  );
  const restoreBackup: SkillSync["Service"]["restoreBackup"] = Effect.fn("SkillSync.restoreBackup")(
    function* (name, id, file) {
      return yield* lock.withPermits(1)(
        writing(
          Effect.gen(function* () {
            const meta = yield* readMeta(name, id);
            const backup = yield* exactPrint(backupFiles(name, id)).pipe(
              Effect.orElseSucceed(() => "missing"),
            );
            if (Option.isNone(meta) || backup !== meta.value.print) return false;
            const dir = yield* real(path.dirname(file));
            if ((yield* leadsElsewhere(dir)) || (yield* hasLink(dir))) {
              return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
            }
            yield* backupOf(name, dir);
            yield* swapIn(backupFiles(name, id), dir);
            yield* bots.notifyLibraryChanged;
            return true;
          }),
        ),
      );
    },
  );
  const afterWrite: SkillSync["Service"]["afterWrite"] = Effect.fn("SkillSync.afterWrite")(
    function* (name, file) {
      return yield* lock.withPermits(1)(
        writing(Effect.flatMap(real(path.dirname(file)), (dir) => confirmOriginal(name, dir))),
      );
    },
  );

  return SkillSync.of({
    beforeWrite,
    afterWrite,
    restoreBackup,
    plan,
    apply,
    state,
    restore,
    revertPlan,
    revert,
    backups,
    prune,
    afterEdit,
  });
});

export const layer = Layer.effect(SkillSync, make);
