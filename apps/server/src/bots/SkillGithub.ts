import * as NodeZlib from "node:zlib";

import {
  BOT_SKILL_IMPORT_MAX_BYTES,
  BOT_SKILL_IMPORT_MAX_FILES,
  type BotFileInvalidError,
  type BotNotFoundError,
  type BotSettingsDecisionError,
  BotSkillName,
  BotSkillRejectedError,
  BotStorageError,
  type SkillGithubFile,
  SkillGithubError,
  type SkillGithubInstallInput,
  type SkillGithubPreview,
  type SkillGithubUpdate,
  type SkillSaveResult,
  type SkillSyncRecordsError,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as Bots from "./Bots.ts";
import { readSkillFrontmatter } from "./botSkills.ts";
import { readTar } from "./githubTar.ts";
import { skillFileParts } from "./skillFolder.ts";
import * as SkillSync from "./SkillSync.ts";

type GithubError =
  | SkillGithubError
  | BotNotFoundError
  | BotFileInvalidError
  | BotSettingsDecisionError
  | BotSkillRejectedError
  | BotStorageError
  | SkillSyncRecordsError;

/**
 * Skills read from public GitHub repositories. A reading resolves one commit, downloads its
 * tarball once and keeps it in memory: what was reviewed is what installs, to the byte. Nothing
 * is run or written before the user agrees, and a change on GitHub never touches an installed
 * skill: it is only said, then reviewed like the first time.
 */
export class SkillGithub extends Context.Service<
  SkillGithub,
  {
    readonly preview: (address: string) => Effect.Effect<SkillGithubPreview, GithubError>;
    readonly install: (
      input: SkillGithubInstallInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillSaveResult, GithubError>;
    /** Where an installed skill came from, and whether its folder moved on: asked once a day. */
    readonly update: (name: string) => Effect.Effect<SkillGithubUpdate | null, GithubError>;
    /** The newer commit of an installed skill, read for review, each file marked against it. */
    readonly updatePreview: (name: string) => Effect.Effect<SkillGithubPreview, GithubError>;
  }
>()("yunoo/bots/SkillGithub") {}

const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;
const MAX_TEXT_BYTES = 256 * 1024;
const PREVIEW_LIFETIME = Duration.minutes(30);
const CHECK_EVERY = Duration.days(1);
const API = "https://api.github.com";
const CODELOAD = "https://codeload.github.com";
const SKILL_FILE = "SKILL.md";
// GitHub's own rules for owner and repository names.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;

const SCRIPT_EXTENSION =
  /\.(?:sh|bash|zsh|fish|py|js|mjs|cjs|ts|mts|rb|pl|php|lua|ps1|psm1|bat|cmd|exe|jar)$/i;
const SHELL_BLOCK =
  /```[ \t]*(?:bash|sh|shell|zsh|fish|console|shellsession|powershell|pwsh|ps1|cmd|bat)\b/i;
const PROMPT_LINE = /^[ \t]*\$ \S/m;
const URL = /\b(?:https?|wss?|ftp):\/\/([^\s/?#"'<>)\]`]+)/gi;

const isSkillName = Schema.is(BotSkillName);
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
const utf8 = (bytes: Uint8Array) => {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return undefined;
  }
};

/** `owner/repo`, its URL, `.git` or not, or a folder of it: `/tree/<ref>/<path>`. */
export const parseGithubAddress = (address: string) => {
  const trimmed = address
    .trim()
    .replace(/^git@github\.com:/i, "")
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
    .replace(/\/+$/, "");
  const [owner, rawRepo, kind, ref, ...rest] = trimmed.split("/");
  const repo = rawRepo?.replace(/\.git$/i, "");
  if (owner === undefined || repo === undefined || !OWNER.test(owner) || !REPO.test(repo)) {
    return Option.none();
  }
  if (kind === undefined) return Option.some({ owner, repo, ref: "HEAD", path: "" });
  if ((kind !== "tree" && kind !== "blob") || ref === undefined || ref === "") return Option.none();
  const path = rest.join("/").replace(/\/?SKILL\.md$/i, "");
  return Option.some({ owner, repo, ref, path });
};

/** Each character outside printable ASCII shown by its code: a look-alike name cannot pass. */
export const visibleAscii = (text: string) =>
  [...text]
    .map((char) => {
      const code = char.codePointAt(0)!;
      return code >= 0x20 && code <= 0x7e ? char : `\\u{${code.toString(16).toUpperCase()}}`;
    })
    .join("");

/** What a bot could do with a file, said plainly. */
const flagsOf = (path: string, mode: number, bytes: Uint8Array) => {
  const body = utf8(bytes);
  const hosts = new Set<string>();
  for (const match of (body ?? "").matchAll(URL)) {
    const host = match[1]
      ?.toLowerCase()
      .replace(/:\d+$/, "")
      .replace(/^[^@]*@/, "");
    if (host !== undefined && host !== "") hosts.add(visibleAscii(host));
  }
  return {
    text: body !== undefined && bytes.length <= MAX_TEXT_BYTES ? body : null,
    script:
      (mode & 0o111) !== 0 || SCRIPT_EXTENSION.test(path) || (body?.startsWith("#!") ?? false),
    commands:
      body !== undefined && /\.(?:md|markdown|txt)$/i.test(path)
        ? SHELL_BLOCK.test(body) || PROMPT_LINE.test(body)
        : false,
    addresses: [...hosts].toSorted().slice(0, 20),
  };
};

// Decoding: this service's own record of an installed skill.
const Installed = Schema.Struct({
  owner: Schema.String,
  repo: Schema.String,
  path: Schema.String,
  commit: Schema.String,
  /** The installed SKILL.md. */
  file: Schema.String,
  /** The installed files' content, to tell a skill edited here from one left as installed. */
  print: Schema.String,
  checkedAt: Schema.NullOr(Schema.String),
  newer: Schema.NullOr(Schema.String),
});
type Installed = typeof Installed.Type;
const decodeInstalled = Schema.decodeUnknownOption(Schema.fromJsonString(Installed));
const encodeInstalled = Schema.encodeEffect(Schema.fromJsonString(Installed));
const CommitAnswer = Schema.Struct({ sha: Schema.String });
const decodeCommit = Schema.decodeUnknownOption(Schema.fromJsonString(CommitAnswer));
const decodeCommits = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(CommitAnswer)));

interface Reading {
  readonly preview: SkillGithubPreview;
  readonly files: ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }>;
  readonly expiresAt: number;
  /** For an update: the installed skill it replaces. */
  readonly update?: {
    readonly name: string;
    readonly file: string;
    readonly removed: ReadonlyArray<string>;
  };
}

const make = Effect.gen(function* () {
  const bots = yield* Bots.Bots;
  const sync = yield* SkillSync.SkillSync;
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const root = path.join(config.baseDir, "skill-github");
  const recordFile = (name: string) => path.join(root, `${name}.json`);
  // ponytail: readings live in memory for half an hour; a restart reads the repository again.
  const readings = new Map<string, Reading>();
  const fail = (
    reason: SkillGithubError["reason"],
    extra: { retryAt?: string; file?: string } = {},
  ) => new SkillGithubError({ reason, ...extra });

  /** One GitHub request, its limits said plainly. */
  const get = Effect.fn("SkillGithub.get")(function* (url: string, accept: string) {
    const response = yield* http
      .execute(
        HttpClientRequest.get(url).pipe(
          HttpClientRequest.setHeaders({
            accept,
            "user-agent": "Yunoo",
            "x-github-api-version": "2022-11-28",
          }),
        ),
      )
      .pipe(
        Effect.timeout(Duration.seconds(30)),
        Effect.mapError(() => fail("network")),
      );
    if (response.status === 404 || response.status === 401) return yield* fail("not-found");
    if (
      (response.status === 403 || response.status === 429) &&
      response.headers["x-ratelimit-remaining"] === "0"
    ) {
      const reset = Number(response.headers["x-ratelimit-reset"]);
      return yield* fail(
        "rate-limited",
        Number.isFinite(reset) && reset > 0
          ? { retryAt: DateTime.formatIso(DateTime.makeUnsafe(reset * 1000)) }
          : {},
      );
    }
    if (response.status < 200 || response.status >= 300) return yield* fail("network");
    return response;
  });

  const commitOf = Effect.fn("SkillGithub.commitOf")(function* (
    owner: string,
    repo: string,
    ref: string,
  ) {
    const response = yield* get(
      `${API}/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`,
      "application/vnd.github+json",
    );
    const text = yield* response.text.pipe(Effect.mapError(() => fail("network")));
    const sha = Option.map(decodeCommit(text), (found) => found.sha);
    if (Option.isNone(sha) || !SHA.test(sha.value)) return yield* fail("not-found");
    return sha.value;
  });

  /** The commit's tarball, downloaded once, capped, unpacked in memory; nothing written. */
  const archiveOf = Effect.fn("SkillGithub.archiveOf")(function* (
    owner: string,
    repo: string,
    commit: string,
  ) {
    const response = yield* get(
      `${CODELOAD}/${owner}/${repo}/tar.gz/${commit}`,
      "application/x-gzip",
    );
    let size = 0;
    const chunks: Array<Uint8Array> = [];
    yield* response.stream.pipe(
      Stream.mapError(() => fail("network")),
      Stream.runForEach((chunk) =>
        Effect.suspend(() => {
          size += chunk.byteLength;
          if (size > MAX_DOWNLOAD_BYTES) return Effect.fail(fail("too-large"));
          chunks.push(chunk);
          return Effect.void;
        }),
      ),
      Effect.timeout(Duration.minutes(2)),
      Effect.mapError((cause) => (cause._tag === "SkillGithubError" ? cause : fail("network"))),
    );
    const unpacked = yield* Effect.try({
      try: () =>
        NodeZlib.gunzipSync(Buffer.concat(chunks), { maxOutputLength: MAX_UNPACKED_BYTES }),
      catch: () => fail("too-large"),
    });
    // Every path sits under one `<repo>-<commit>/` folder: taken off.
    return readTar(new Uint8Array(unpacked)).map((entry) => ({
      ...entry,
      path: entry.path.split("/").slice(1).join("/"),
    }));
  });

  /** A reading of `folder` in the archive: its files, refused whole if one leaves the folder. */
  const readingOf = Effect.fn("SkillGithub.readingOf")(function* (
    source: { readonly owner: string; readonly repo: string; readonly commit: string },
    entries: ReadonlyArray<{
      readonly path: string;
      readonly kind: string;
      readonly mode: number;
      readonly data: Uint8Array;
    }>,
    folder: string,
  ) {
    const prefix = folder === "" ? "" : `${folder}/`;
    const inside = entries.filter(
      (entry) => entry.path.startsWith(prefix) && entry.path !== folder,
    );
    const files: Array<{
      readonly path: string;
      readonly bytes: Uint8Array;
      readonly mode: number;
    }> = [];
    let total = 0;
    for (const entry of inside) {
      const relative = entry.path.slice(prefix.length).replace(/\/$/, "");
      if (relative === "" || entry.kind === "directory") continue;
      // A link, an odd entry, or a path that leaves the folder is refused, never followed.
      if (entry.kind !== "file" || Option.isNone(skillFileParts(relative))) {
        return yield* fail("unsafe-path", { file: visibleAscii(entry.path) });
      }
      total += entry.data.length;
      files.push({ path: relative, bytes: entry.data, mode: entry.mode });
    }
    if (files.length > BOT_SKILL_IMPORT_MAX_FILES || total > BOT_SKILL_IMPORT_MAX_BYTES) {
      return yield* fail("too-large");
    }
    const skill = files.find((file) => file.path === SKILL_FILE);
    const skillText = skill === undefined ? undefined : utf8(skill.bytes);
    if (skillText === undefined) return yield* fail("no-skill");
    const header = readSkillFrontmatter(skillText);
    const name = header.name?.trim() ?? "";
    const id = yield* random.uuidV4().pipe(Effect.orDie);
    const preview: SkillGithubPreview = {
      id,
      owner: source.owner,
      repo: source.repo,
      commit: source.commit,
      path: visibleAscii(folder),
      name: visibleAscii(name),
      description: header.description?.trim() ?? "",
      files: files
        .toSorted((left, right) =>
          left.path === SKILL_FILE
            ? -1
            : right.path === SKILL_FILE
              ? 1
              : left.path.localeCompare(right.path),
        )
        .map((file) => ({
          path: visibleAscii(file.path),
          size: file.bytes.length,
          ...flagsOf(file.path, file.mode, file.bytes),
        })),
      candidates: [],
    };
    // A name no skill can have is said as such.
    if (!isSkillName(name)) return yield* new BotSkillRejectedError({ reason: "invalid-name" });
    return { preview, files: files.map(({ path: file, bytes }) => ({ path: file, bytes })) };
  });

  const remember = Effect.fn("SkillGithub.remember")(function* (reading: Reading) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    for (const [id, old] of readings) if (old.expiresAt < now) readings.delete(id);
    readings.set(reading.preview.id, reading);
  });

  const preview: SkillGithub["Service"]["preview"] = Effect.fn("SkillGithub.preview")(
    function* (address) {
      const parsed = parseGithubAddress(address);
      if (Option.isNone(parsed)) return yield* fail("invalid-address");
      const { owner, repo, ref, path: folder } = parsed.value;
      const commit = yield* commitOf(owner, repo, ref);
      const entries = yield* archiveOf(owner, repo, commit);
      const skills = entries
        .filter((entry) => entry.kind === "file" && entry.path.split("/").at(-1) === SKILL_FILE)
        .map((entry) => entry.path.split("/").slice(0, -1).join("/"));
      const chosen = folder !== "" ? folder : skills.length === 1 ? skills[0]! : undefined;
      if (chosen === undefined) {
        if (skills.length === 0) return yield* fail("no-skill");
        // Several skills: their folders, to pick one; nothing is kept.
        return {
          id: "",
          owner,
          repo,
          commit,
          path: "",
          name: "",
          description: "",
          files: [],
          candidates: skills.toSorted().map(visibleAscii),
        };
      }
      const reading = yield* readingOf({ owner, repo, commit }, entries, chosen);
      const expiresAt =
        DateTime.toEpochMillis(yield* DateTime.now) + Duration.toMillis(PREVIEW_LIFETIME);
      yield* remember({ ...reading, expiresAt });
      return reading.preview;
    },
  );

  const printOf = Effect.fn("SkillGithub.printOf")(function* (
    files: ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }>,
  ) {
    const parts = files
      .toSorted((left, right) => left.path.localeCompare(right.path))
      .flatMap((file) => [Buffer.from(`${file.path}\0${file.bytes.length}\0`), file.bytes]);
    return Buffer.from(yield* digest.digest(Digest.sha256, Buffer.concat(parts))).toString("hex");
  });

  /** The installed folder's visible files, as they are now. */
  const installedFiles = Effect.fn("SkillGithub.installedFiles")(function* (file: string) {
    const dir = path.dirname(file);
    const found: Array<{ readonly path: string; readonly bytes: Uint8Array }> = [];
    for (const entry of (yield* fs.readDirectory(dir, { recursive: true })).toSorted()) {
      const relative = entry.split(path.sep).join("/");
      if (relative.split("/").some((part) => part.startsWith("."))) continue;
      const info = yield* fs.lstat(path.join(dir, entry));
      if (info.type === "File")
        found.push({ path: relative, bytes: yield* fs.readFile(path.join(dir, entry)) });
    }
    return found;
  });

  const readRecord = (name: string) =>
    fs.readFileString(recordFile(name)).pipe(
      Effect.map(decodeInstalled),
      Effect.orElseSucceed(() => Option.none<Installed>()),
    );
  const writeRecord = Effect.fn("SkillGithub.writeRecord")(
    function* (name: string, record: Installed) {
      yield* fs.makeDirectory(root, { recursive: true });
      yield* fs.writeFileString(
        recordFile(name),
        yield* encodeInstalled(record).pipe(Effect.orDie),
      );
    },
    Effect.mapError((cause) => new BotStorageError({ operation: "write", cause })),
  );

  const install: SkillGithub["Service"]["install"] = Effect.fn("SkillGithub.install")(function* ({
    id,
    botIds,
    projectRoots,
  }) {
    const reading = readings.get(id);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (reading === undefined || reading.expiresAt < now) return yield* fail("expired");
    const { preview: read, files } = reading;
    const name = read.name;
    if (!isSkillName(name)) return yield* fail("no-skill");
    // What was reviewed, to the byte, through the one way skills are written.
    const asFiles = files.map((file) => ({
      path: file.path,
      content: Buffer.from(file.bytes).toString("base64"),
      base64: true,
    }));
    const saved = yield* bots.saveSkill({
      name,
      description: read.description.slice(0, 1024),
      files: asFiles,
      target:
        reading.update === undefined
          ? { kind: "new", botIds }
          : {
              kind: "edit",
              path: reading.update.file,
              token: null,
              removed: reading.update.removed,
            },
      projectRoots,
      verbatim: true,
    });
    readings.delete(id);
    // A skill kept in one version (YB-470) gets the update everywhere, each copy backed up first.
    if (reading.update !== undefined) yield* sync.afterEdit(saved.path);
    yield* writeRecord(name, {
      owner: read.owner,
      repo: read.repo,
      path: read.path,
      commit: read.commit,
      file: saved.path,
      print: yield* printOf(files),
      checkedAt: DateTime.formatIso(yield* DateTime.now),
      newer: null,
    });
    return saved;
  });

  const update: SkillGithub["Service"]["update"] = Effect.fn("SkillGithub.update")(
    function* (name) {
      const found = yield* readRecord(name);
      if (Option.isNone(found)) return null;
      const record = found.value;
      const answer = (newer: string | null) => ({
        owner: record.owner,
        repo: record.repo,
        path: record.path,
        commit: record.commit,
        newer,
      });
      // Edited here: GitHub's version would replace the edit, so no update is offered.
      const now = yield* installedFiles(record.file).pipe(Effect.orElseSucceed(() => []));
      if ((yield* printOf(now)) !== record.print) return answer(null);
      const checkedAt =
        record.checkedAt === null
          ? 0
          : Option.match(DateTime.make(record.checkedAt), {
              onNone: () => 0,
              onSome: DateTime.toEpochMillis,
            });
      const current = DateTime.toEpochMillis(yield* DateTime.now);
      if (current - checkedAt < Duration.toMillis(CHECK_EVERY)) return answer(record.newer);
      const query = record.path === "" ? "" : `&path=${encodeURIComponent(record.path)}`;
      const response = yield* get(
        `${API}/repos/${record.owner}/${record.repo}/commits?per_page=1${query}`,
        "application/vnd.github+json",
      ).pipe(Effect.option);
      // GitHub unreachable or limited: asked again tomorrow, quietly.
      const latest = Option.isNone(response)
        ? Option.none()
        : Option.flatMap(
            decodeCommits(yield* response.value.text.pipe(Effect.orElseSucceed(() => ""))),
            (list) => Option.fromUndefinedOr(list[0]?.sha),
          );
      const newer = Option.isSome(latest) && latest.value !== record.commit ? latest.value : null;
      yield* writeRecord(name, {
        ...record,
        checkedAt: DateTime.formatIso(yield* DateTime.now),
        newer,
      }).pipe(Effect.ignore);
      return answer(newer);
    },
  );

  const updatePreview: SkillGithub["Service"]["updatePreview"] = Effect.fn(
    "SkillGithub.updatePreview",
  )(function* (name) {
    const found = yield* readRecord(name);
    if (Option.isNone(found)) return yield* fail("no-skill");
    const record = found.value;
    const state = yield* update(name);
    if (state?.newer === null || state === null) return yield* fail("expired");
    const entries = yield* archiveOf(record.owner, record.repo, state.newer);
    const reading = yield* readingOf(
      { owner: record.owner, repo: record.repo, commit: state.newer },
      entries,
      record.path,
    );
    const installed = yield* installedFiles(record.file).pipe(Effect.orElseSucceed(() => []));
    const byPath = new Map(installed.map((file) => [file.path, file.bytes]));
    const kept = new Set(reading.files.map((file) => file.path));
    const removed = installed.filter((file) => !kept.has(file.path));
    const preview: SkillGithubPreview = {
      ...reading.preview,
      files: [
        ...reading.preview.files.map((file) => {
          const before = byPath.get(file.path);
          const now = reading.files.find((entry) => visibleAscii(entry.path) === file.path)?.bytes;
          const change: SkillGithubFile["change"] =
            before === undefined
              ? "added"
              : now !== undefined && Buffer.from(before).equals(Buffer.from(now))
                ? "same"
                : "changed";
          return { ...file, change };
        }),
        ...removed.map((file) => ({
          path: visibleAscii(file.path),
          size: file.bytes.length,
          text: null,
          script: false,
          commands: false,
          addresses: [],
          change: "removed" as const,
        })),
      ],
    };
    const expiresAt =
      DateTime.toEpochMillis(yield* DateTime.now) + Duration.toMillis(PREVIEW_LIFETIME);
    yield* remember({
      preview,
      files: reading.files,
      expiresAt,
      update: { name, file: record.file, removed: removed.map((file) => file.path) },
    });
    return preview;
  });

  return SkillGithub.of({ preview, install, update, updatePreview });
});

export const layer = Layer.effect(SkillGithub, make);
