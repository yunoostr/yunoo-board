import * as NodeUtil from "node:util";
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
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import * as HostProcess from "@yunoo/shared/HostProcess";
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
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";
import { parse as parseYaml } from "yaml";

import * as ServerConfig from "../config.ts";
import * as Bots from "./Bots.ts";
import { readSkillFrontmatter } from "./botSkills.ts";
import { readTar } from "./githubTar.ts";
import {
  MARKDOWN_CODE_MAX_CHARS,
  type MarkdownCode,
  markdownCode,
} from "@yunoo/shared/markdownCode";
import { skillPathProblem } from "./skillFolder.ts";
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
    /** `ref` names the branch or tag of an address that reads more than one way. */
    readonly preview: (
      address: string,
      ref?: string,
    ) => Effect.Effect<SkillGithubPreview, GithubError>;
    readonly install: (
      input: SkillGithubInstallInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillSaveResult, GithubError>;
    /** Where an installed skill came from, and whether its folder moved on: asked once a day. */
    readonly update: (name: string) => Effect.Effect<SkillGithubUpdate | null, GithubError>;
    /** The newer commit of an installed skill, read for review, each file marked against it. */
    readonly updatePreview: (name: string) => Effect.Effect<SkillGithubPreview, GithubError>;
    /** Brings back the version before the last update, from its backup. */
    readonly goBack: (name: string) => Effect.Effect<void, GithubError>;
  }
>()("yunoo/bots/SkillGithub") {}

const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;
const PREVIEW_LIFETIME = Duration.minutes(30);
const CHECK_EVERY = Duration.days(1);
const API = "https://api.github.com";
const CODELOAD = "https://codeload.github.com";
const SKILL_FILE = "SKILL.md";
// GitHub's own rules for owner and repository names.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;

const SCRIPT_EXTENSION =
  /\.(?:sh|bash|zsh|fish|py|js|mjs|cjs|ts|mts|rb|pl|php|lua|ps1|psm1|bat|cmd|exe|jar)$/i;
// A fenced block whose info string names a shell.
const SHELL_LANG =
  /^(?:bash|sh|shell|zsh|fish|console|shellsession|powershell|pwsh|ps1|cmd|bat)\b/i;
// The first words of a line or of inline code that read as a command.
export const COMMAND_WORDS = [
  "sudo",
  "curl",
  "wget",
  "bash",
  "sh",
  "zsh",
  "python",
  "python3",
  "node",
  "npx",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "pip",
  "pip3",
  "uv",
  "uvx",
  "git",
  "rm",
  "chmod",
  "chown",
  "mv",
  "cp",
  "brew",
  "apt",
  "apt-get",
  "docker",
  "make",
  "cargo",
  "go",
  "ruby",
  "perl",
  "php",
  "powershell",
  "pwsh",
  "iex",
  "iwr",
  "eval",
  "exec",
  "ssh",
  "scp",
  "kill",
];
const COMMAND_WORD = `(?:${[...COMMAND_WORDS]
  .sort((left, right) => right.length - left.length)
  .map((word) => word.replace("-", "\\-"))
  .join("|")})`;
const IS_COMMAND = new RegExp(`^${COMMAND_WORD}$`, "i");
// Read by the Markdown reader for one preview at most; past it, files are code as a whole.
const MARKDOWN_READ_MAX = 64_000;
// Claude Code runs !`command`, and a block opened with ```!, as a skill is read. Searched in the
// raw text: where an agent stops reading code is not known, so a comment or a block counts too.
const READ_COMMAND = /!`+[^`\n]+`/;
const READ_BLOCK = /^[ \t>]*(?:`{3,}|~{3,})[ \t]*!/m;
// A header longer than this is refused before it is read: a reader can take minutes on one.
const HEADER_MAX = 32 * 1024;
const URL = /\b(?:https?|wss?|ftp):\/\/([^\s/?#"'<>)\]`]+)/gi;
// Settings files an agent reads inside a skill folder, besides the SKILL.md header.
const AGENT_SETTINGS = /^agents\/[^/]+\.ya?ml$/i;
/**
 * The keys Yunoo knows, without dashes, underscores or capitals. Any other key is said, by name:
 * what Yunoo does not recognize as ordinary is shown.
 */
const ORDINARY_KEYS = new Set([
  "name",
  "description",
  "license",
  "version",
  "metadata",
  "author",
  "authors",
  "tags",
  "keywords",
  "homepage",
  "repository",
  "compatibility",
  "argumenthint",
  "whentouse",
  "interface",
]);
const GRANT_KEYS = new Set([
  "allowedtools",
  "tools",
  "permissions",
  "permissionmode",
  "mcpservers",
  "sandbox",
  "approvalpolicy",
  "dependencies",
  "policy",
]);
const RUN_KEYS = new Set(["hooks", "command", "commands"]);
// Names of documents that are never run, unless executable or starting with `#!`.
const DOCUMENT_NAME =
  /^(?:licen[cs]e|readme|notice|copying|authors|changelog|changes|contributors|contributing|patents|version|history|codeowners|security|maintainers)$/i;
/**
 * Characters that do not show: default ignorable ones (zero width, joiners, writing direction,
 * variation selectors, tags, fillers), controls (tab and line ends aside), private use, every
 * space but the plain one, and blanks drawn as letters or symbols.
 */
const UNSEEN =
  /(?![\t\n\r ])[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}\p{Zs}\u2800\u3164\uFFA0\u115F\u1160]/u;
// Scripts whose letters need a joiner between two of their own letters.
const JOINING_SCRIPTS = [
  /\p{Script=Arabic}/u,
  /\p{Script=Syriac}/u,
  /\p{Script=Devanagari}/u,
  /\p{Script=Bengali}/u,
  /\p{Script=Gurmukhi}/u,
  /\p{Script=Gujarati}/u,
  /\p{Script=Oriya}/u,
  /\p{Script=Tamil}/u,
  /\p{Script=Telugu}/u,
  /\p{Script=Kannada}/u,
  /\p{Script=Malayalam}/u,
  /\p{Script=Sinhala}/u,
  /\p{Script=Khmer}/u,
  /\p{Script=Myanmar}/u,
  /\p{Script=Tibetan}/u,
];
// Alphabets whose letters look alike: a word mixing two of them is not ordinary.
const LOOKALIKE_SCRIPTS = [
  /\p{Script=Latin}/u,
  /\p{Script=Cyrillic}/u,
  /\p{Script=Greek}/u,
  /\p{Script=Armenian}/u,
  /\p{Script=Cherokee}/u,
  /\p{Script=Coptic}/u,
];
// Full-width and mathematical letters and digits, drawn like ASCII.
const ASCII_LOOKALIKE = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\u{1D400}-\u{1D7FF}]/u;
const WORD = /[\p{L}\p{M}\p{N}_]+/gu;
const SIGNALS = [
  "grants",
  "runs-alone",
  "unknown-setting",
  "odd-header",
  "hidden",
  "lookalike",
  "code-letters",
  "script",
  "commands",
] as const;
type Signal = (typeof SIGNALS)[number];
const codeOf = (char: string) => `\\u{${char.codePointAt(0)!.toString(16).toUpperCase()}}`;

/** Each character that does not show written as its code; an emoji, and a joiner a script needs, stay. */
const revealHidden = (text: string) => {
  const chars = [...text];
  let hidden = false;
  const shown = chars.map((char, index) => {
    if (!UNSEEN.test(char)) return char;
    const before = chars[index - 1] ?? "";
    const after = chars[index + 1] ?? "";
    const code = char.codePointAt(0)!;
    // After a real emoji only: a digit, `#` or `*` is an emoji too, for a keycap.
    const emojiSelector =
      (code === 0xfe0e || code === 0xfe0f) && /\p{Extended_Pictographic}/u.test(before);
    const emojiJoiner =
      code === 0x200d &&
      /\p{Extended_Pictographic}|\uFE0F|[\u{1F3FB}-\u{1F3FF}]/u.test(before) &&
      /\p{Extended_Pictographic}/u.test(after);
    const scriptJoiner =
      (code === 0x200c || code === 0x200d) &&
      /[\p{L}\p{M}]/u.test(before) &&
      /\p{L}/u.test(after) &&
      JOINING_SCRIPTS.some((script) => script.test(before) && script.test(after));
    if (emojiSelector || emojiJoiner || scriptJoiner) return char;
    hidden = true;
    return codeOf(char);
  });
  return { shown: shown.join(""), hidden };
};

/** How a file is read: Markdown by its reader, a .txt as prose, anything else as code. */
type FileReading = "markdown" | "prose" | "code";
const readingFor = (path: string): FileReading =>
  /\.(?:md|markdown|mdx)$/i.test(path) ? "markdown" : /\.txt$/i.test(path) ? "prose" : "code";

/**
 * In code, a sign that is not ordinary: any letter but ASCII and an accented ASCII letter, and
 * any sign that simplifies (NFKC) into ASCII letters, digits or punctuation, as Roman numerals,
 * circled or full-width forms. Box drawing and emoji simplify to themselves and stay.
 */
const unusualInCode = (char: string) => {
  if (char <= "\u007f") return false;
  if (/\p{L}/u.test(char) && !/^[A-Za-z]\p{M}+$/u.test(char.normalize("NFD"))) return true;
  const simple = char.normalize("NFKC");
  return simple !== char && /^[\x21-\x7e]+$/.test(simple);
};

/**
 * What a Markdown reader calls code (blocks, inline code, raw HTML) follows the code rule; what
 * it calls prose is prose. In code every unusual sign is written as its code, and a line's first
 * word, read simplified too, is checked against the known commands. In prose, a word mixing
 * look-alike alphabets, or full-width or mathematical letters, is written as its code.
 */
const revealLookalikes = (text: string, reading: FileReading, markdown: { left: number }) => {
  let found = false;
  let codeLetters = false;
  let command = false;
  const whole = [{ start: 0, end: text.length, kind: "block" as const, lang: null }];
  const read = () => {
    if (text.length > MARKDOWN_CODE_MAX_CHARS || text.length > markdown.left) return null;
    markdown.left -= text.length;
    return markdownCode(text);
  };
  // A file its reader refuses, too long to read, or past what a preview reads is code whole.
  const code: ReadonlyArray<MarkdownCode> =
    reading === "code" ? whole : reading === "prose" ? [] : (read() ?? whole);
  const markCode = (part: string) =>
    [...part]
      .map((char) => {
        if (!unusualInCode(char)) return char;
        codeLetters = true;
        return codeOf(char);
      })
      .join("");
  const markProse = (part: string) =>
    part.replace(WORD, (word) => {
      const letters = [...word].filter((char) => /\p{L}/u.test(char));
      const scripts = LOOKALIKE_SCRIPTS.filter((script) =>
        letters.some((char) => script.test(char)),
      );
      if (scripts.length < 2 && !ASCII_LOOKALIKE.test(word)) return word;
      found = true;
      return [...word].map((char) => (char > "\u007f" ? codeOf(char) : char)).join("");
    });
  let shown = "";
  let last = 0;
  for (const span of code) {
    const part = text.slice(span.start, span.end);
    if (span.kind === "block" && span.lang !== null && SHELL_LANG.test(span.lang)) command = true;
    const lines = (span.kind === "html" ? part.replaceAll(/<[^>]*>/g, " ") : part)
      .split("\n")
      .filter((line) => !/^\s*(?:`{3,}|~{3,})/.test(line));
    for (const line of lines) {
      const first = /^[\s`>]*(?:\$\s+)?([^\s`<>]+)/.exec(line)?.[1] ?? "";
      if (IS_COMMAND.test(first.normalize("NFKC"))) command = true;
    }
    shown += markProse(text.slice(last, span.start)) + markCode(part);
    last = span.end;
  }
  shown += markProse(text.slice(last));
  return { shown, found, codeLetters, command };
};

/**
 * A header's top-level keys read by the YAML reader, merges applied, against those Yunoo knows.
 * One the reader refuses, or whose name it reads otherwise than the skill list does, is odd.
 */
const settingsOf = (yaml: string, listedName: string | undefined) => {
  let parsed: unknown;
  try {
    parsed = parseYaml(yaml, { merge: true });
  } catch {
    return { odd: true, grants: false, runs: false, unknown: [] };
  }
  const fields = decodeFields(parsed);
  if (Option.isNone(fields)) return { odd: true, grants: false, runs: false, unknown: [] };
  const keys = Object.keys(fields.value);
  const plain = (key: string) => key.toLowerCase().replace(/[-_]/g, "");
  const name = fields.value["name"];
  return {
    odd: listedName !== undefined && (typeof name === "string" ? name.trim() : "") !== listedName,
    grants: keys.some((key) => GRANT_KEYS.has(plain(key))),
    runs: keys.some((key) => RUN_KEYS.has(plain(key))),
    unknown: keys
      .filter((key) => {
        const known = plain(key);
        return !ORDINARY_KEYS.has(known) && !GRANT_KEYS.has(known) && !RUN_KEYS.has(known);
      })
      .map(visibleAscii)
      .toSorted(),
  };
};

const isSkillName = Schema.is(BotSkillName);
// Decoding: a header or a settings file is any YAML mapping.
const decodeFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
const utf8 = (bytes: Uint8Array) => {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return undefined;
  }
};

/**
 * `owner/repo`, its URL, `.git` or not, or a folder of it: `/tree/<ref>/<path>`. `tree` keeps
 * every part after `tree/`: a branch name may hold a `/`, which GitHub then tells apart.
 */
export const parseGithubAddress = (
  address: string,
): Option.Option<{
  readonly owner: string;
  readonly repo: string;
  readonly ref: string;
  readonly path: string;
  readonly tree: ReadonlyArray<string> | null;
}> => {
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
  if (kind === undefined) return Option.some({ owner, repo, ref: "HEAD", path: "", tree: null });
  if ((kind !== "tree" && kind !== "blob") || ref === undefined || ref === "") return Option.none();
  const path = rest.join("/").replace(/\/?SKILL\.md$/i, "");
  const tree = [ref, ...rest]
    .join("/")
    .replace(/\/?SKILL\.md$/i, "")
    .split("/");
  return Option.some({ owner, repo, ref, path, tree });
};

/** Each character outside printable ASCII shown by its code: a look-alike name cannot pass. */
export const visibleAscii = (text: string) =>
  [...text]
    .map((char) => {
      const code = char.codePointAt(0)!;
      return code >= 0x20 && code <= 0x7e ? char : `\\u{${code.toString(16).toUpperCase()}}`;
    })
    .join("");

/** What a bot could do with a file, said plainly; the text whole, nothing hidden in it. */
const flagsOf = (
  path: string,
  mode: number,
  bytes: Uint8Array,
  /** What is left to read with the Markdown reader for this preview. */
  markdown: { left: number },
  /** For SKILL.md: the name the skill list reads in its header. */
  listedName?: string,
) => {
  const body = utf8(bytes);
  const hosts = new Set<string>();
  for (const match of (body ?? "").matchAll(URL)) {
    const host = match[1]
      ?.toLowerCase()
      .replace(/:\d+$/, "")
      .replace(/^[^@]*@/, "");
    if (host !== undefined && host !== "") hosts.add(visibleAscii(host));
  }
  const name = path.split("/").at(-1) ?? path;
  const reading = readingFor(path);
  const found = new Set<Signal>();
  let settings: ReadonlyArray<string> = [];
  if (body !== undefined && (path === SKILL_FILE || AGENT_SETTINGS.test(path))) {
    const lines = body.split("\n");
    // A header ends on a line that is `---` alone; one that only starts so reads differently
    // from one agent to the next.
    const end = lines.findIndex((line, index) => index > 0 && line.startsWith("---"));
    const unusualEnd =
      path === SKILL_FILE &&
      lines[0]?.replace(/\r$/, "") === "---" &&
      end > 0 &&
      lines[end]!.replace(/\r$/, "").trimEnd() !== "---";
    if (unusualEnd) found.add("odd-header");
    const header =
      path === SKILL_FILE
        ? lines[0]?.replace(/\r$/, "") === "---" && end > 0
          ? lines.slice(1, end).join("\n")
          : undefined
        : body;
    if (header !== undefined && header.length > HEADER_MAX) found.add("odd-header");
    else if (header !== undefined) {
      const read = settingsOf(header, path === SKILL_FILE ? (listedName ?? "") : undefined);
      if (read.grants) found.add("grants");
      if (read.runs) found.add("runs-alone");
      if (read.unknown.length > 0) found.add("unknown-setting");
      if (read.odd) found.add("odd-header");
      settings = read.unknown;
    }
  }
  const revealed = body === undefined ? undefined : revealHidden(body);
  if (revealed?.hidden === true) found.add("hidden");
  const lookalikes =
    revealed === undefined ? undefined : revealLookalikes(revealed.shown, reading, markdown);
  if (
    body !== undefined &&
    (path === SKILL_FILE || reading === "markdown") &&
    (READ_COMMAND.test(body) || READ_BLOCK.test(body))
  ) {
    found.add("runs-alone");
  }
  if (lookalikes?.found === true) found.add("lookalike");
  if (lookalikes?.codeLetters === true) found.add("code-letters");
  if (lookalikes?.command === true) found.add("commands");
  const extension = name.includes(".");
  if (
    (mode & 0o111) !== 0 ||
    SCRIPT_EXTENSION.test(name) ||
    (!extension && !DOCUMENT_NAME.test(name)) ||
    (body?.startsWith("#!") ?? false)
  ) {
    found.add("script");
  }
  return {
    text: lookalikes?.shown ?? null,
    type: body === undefined ? (/\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toUpperCase() ?? "") : "",
    signals: SIGNALS.filter((signal) => found.has(signal)),
    settings,
    addresses: [...hosts].toSorted().slice(0, 20),
  };
};

// Decoding: this service's own record of an installed skill.
const Installed = Schema.Struct({
  owner: Schema.String,
  repo: Schema.String,
  /** The repository's id at GitHub: another one at the same address is not the same source. */
  repoId: Schema.Number,
  path: Schema.String,
  commit: Schema.String,
  /** The branch it follows; null when installed from a tag or a commit. */
  follows: Schema.NullOr(Schema.String),
  /** The installed SKILL.md. */
  file: Schema.String,
  /** Everything the installed folder holds, hidden files and links too, as Yunoo left it. */
  print: Schema.String,
  checkedAt: Schema.NullOr(Schema.String),
  newer: Schema.NullOr(Schema.String),
  replaced: Schema.Boolean,
  /** The version before the last update: its commit, its backup and its print. */
  previous: Schema.NullOr(
    Schema.Struct({ commit: Schema.String, backup: Schema.String, print: Schema.String }),
  ),
});
type Installed = typeof Installed.Type;
const decodeInstalled = Schema.decodeUnknownOption(Schema.fromJsonString(Installed));
const encodeInstalled = Schema.encodeEffect(Schema.fromJsonString(Installed));
const CommitAnswer = Schema.Struct({ sha: Schema.String });
const decodeCommit = Schema.decodeUnknownOption(Schema.fromJsonString(CommitAnswer));
const decodeCommits = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(CommitAnswer)));
const RepoAnswer = Schema.Struct({ id: Schema.Number, default_branch: Schema.String });
const decodeRepo = Schema.decodeUnknownOption(Schema.fromJsonString(RepoAnswer));
const decodeRefs = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ ref: Schema.String }))),
);
const gunzip = NodeUtil.promisify(NodeZlib.gunzip);

interface Source {
  readonly owner: string;
  readonly repo: string;
  readonly repoId: number;
  readonly commit: string;
  readonly follows: string | null;
}

interface Reading {
  readonly preview: SkillGithubPreview;
  readonly source: Source;
  readonly files: ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }>;
  readonly expiresAt: number;
  /** For an update: the installed skill it replaces, as it was when reviewed. */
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
  const platform = yield* HostProcess.Platform;
  const config = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const root = path.join(config.baseDir, "skill-github");
  const recordFile = (name: string) => path.join(root, `${name}.json`);
  // ponytail: readings live in memory for half an hour; a restart reads the repository again.
  const readings = new Map<string, Reading>();
  // One reading at a time: each holds a whole archive in memory.
  const reading = yield* Semaphore.make(1);
  const fail = (
    reason: SkillGithubError["reason"],
    extra: { retryAt?: string; file?: string; why?: SkillGithubError["why"] } = {},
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
  const getText = (url: string) =>
    Effect.flatMap(get(url, "application/vnd.github+json"), (response) =>
      response.text.pipe(Effect.mapError(() => fail("network"))),
    );

  const repoOf = Effect.fn("SkillGithub.repoOf")(function* (owner: string, repo: string) {
    const found = decodeRepo(yield* getText(`${API}/repos/${owner}/${repo}`));
    if (Option.isNone(found)) return yield* fail("not-found");
    return found.value;
  });

  /** The branches or tags whose name starts with `first`. */
  const refsStarting = Effect.fn("SkillGithub.refsStarting")(function* (
    owner: string,
    repo: string,
    kind: "heads" | "tags",
    first: string,
  ) {
    const text = yield* getText(
      `${API}/repos/${owner}/${repo}/git/matching-refs/${kind}/${encodeURIComponent(first)}`,
    );
    return Option.getOrElse(decodeRefs(text), () => []).map((entry) =>
      entry.ref.replace(`refs/${kind}/`, ""),
    );
  });

  /**
   * What an address names: the ref and the folder, and the branch to follow. A branch or a tag
   * whose name holds a `/` is told apart by GitHub; when more than one fits, they are all said.
   */
  const resolve = Effect.fn("SkillGithub.resolve")(function* (
    owner: string,
    repo: string,
    tree: ReadonlyArray<string> | null,
    chosen: string | undefined,
  ) {
    const info = yield* repoOf(owner, repo);
    if (tree === null) {
      return {
        repoId: info.id,
        ref: info.default_branch,
        follows: info.default_branch,
        folder: "",
        refs: [],
      };
    }
    const joined = tree.join("/");
    const fits = (name: string) => joined === name || joined.startsWith(`${name}/`);
    const branches = (yield* refsStarting(owner, repo, "heads", tree[0]!)).filter(fits);
    const tags = (yield* refsStarting(owner, repo, "tags", tree[0]!)).filter(fits);
    const named = [...new Set([...branches, ...tags])].toSorted();
    if (chosen !== undefined && !fits(chosen)) return yield* fail("invalid-address");
    if (chosen === undefined && named.length > 1) {
      return { repoId: info.id, ref: "", follows: null, folder: "", refs: named };
    }
    // None fits: the address names a commit.
    const ref = chosen ?? named[0] ?? tree[0]!;
    return {
      repoId: info.id,
      ref,
      follows: branches.includes(ref) ? ref : null,
      folder: joined.slice(ref.length).replace(/^\//, ""),
      refs: [],
    };
  });

  const commitOf = Effect.fn("SkillGithub.commitOf")(function* (
    owner: string,
    repo: string,
    ref: string,
  ) {
    const text = yield* getText(`${API}/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`);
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
    // Unpacked off the server's thread, capped.
    const unpacked = yield* Effect.tryPromise({
      try: () => gunzip(Buffer.concat(chunks), { maxOutputLength: MAX_UNPACKED_BYTES }),
      catch: () => fail("too-large"),
    });
    // Every path sits under one `<repo>-<commit>/` folder: taken off.
    return readTar(new Uint8Array(unpacked)).map((entry) => ({
      ...entry,
      path: entry.path.split("/").slice(1).join("/"),
    }));
  });

  /** A reading of `folder` in the archive: its files, refused whole if one cannot be written. */
  const readingOf = Effect.fn("SkillGithub.readingOf")(function* (
    source: Source,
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
    const seen = new Set<string>();
    const sameOnceNormal = new Set<string>();
    const skipped: Array<string> = [];
    let total = 0;
    for (const entry of inside) {
      const relative = entry.path.slice(prefix.length).replace(/\/$/, "");
      if (relative === "" || entry.kind === "directory") continue;
      const refuse = (why: NonNullable<SkillGithubError["why"]>) =>
        fail("unsafe-path", { file: visibleAscii(entry.path), why });
      // A link or an odd entry is refused, never followed; so is any path a folder cannot hold.
      if (entry.kind !== "file") return yield* refuse("link");
      if (relative.includes("\uFFFD")) return yield* refuse("encoding");
      const problem = skillPathProblem(relative);
      // A hidden file (`.github`, `.gitignore`) is left out, and named.
      if (problem === "hidden") {
        skipped.push(visibleAscii(relative));
        continue;
      }
      if (problem !== null) return yield* refuse(problem);
      // Two names that differ by case, or only in how their letters are encoded, are one file
      // on macOS and Windows.
      if (seen.has(relative.toLowerCase())) return yield* refuse("case");
      if (sameOnceNormal.has(relative.normalize("NFC").toLowerCase())) {
        return yield* refuse("normalized");
      }
      seen.add(relative.toLowerCase());
      sameOnceNormal.add(relative.normalize("NFC").toLowerCase());
      total += entry.data.length;
      files.push({ path: relative, bytes: entry.data, mode: entry.mode });
    }
    if (files.length > BOT_SKILL_IMPORT_MAX_FILES || total > BOT_SKILL_IMPORT_MAX_BYTES) {
      return yield* fail("too-large");
    }
    const skill = files.find((file) => file.path === SKILL_FILE);
    const skillText = skill === undefined ? undefined : utf8(skill.bytes);
    if (skillText === undefined) return yield* fail("no-skill");
    // Refused before any reader sees it: a huge header can hold a reader for minutes.
    const closing = skillText.startsWith("---") ? skillText.indexOf("\n---", 3) : 0;
    if ((closing === -1 ? skillText.length : closing) > HEADER_MAX) {
      return yield* fail("header-too-large");
    }
    const header = readSkillFrontmatter(skillText);
    const name = header.name?.trim() ?? "";
    const id = yield* random.uuidV4().pipe(Effect.orDie);
    const markdown = { left: MARKDOWN_READ_MAX };
    const flagged = yield* Effect.forEach(
      files.toSorted((left, right) =>
        left.path === SKILL_FILE
          ? -1
          : right.path === SKILL_FILE
            ? 1
            : left.path.localeCompare(right.path),
      ),
      // The server gets its turn between two files.
      (file) =>
        Effect.as(Effect.yieldNow, {
          path: visibleAscii(file.path),
          size: file.bytes.length,
          ...flagsOf(file.path, file.mode, file.bytes, markdown, name),
        }),
    );
    const preview: SkillGithubPreview = {
      id,
      owner: source.owner,
      repo: source.repo,
      commit: source.commit,
      path: visibleAscii(folder),
      name: visibleAscii(name),
      description: revealHidden(header.description?.trim() ?? "").shown,
      files: flagged,
      candidates: [],
      refs: [],
      follows: source.follows,
      skipped: skipped.toSorted(),
      renamed: null,
    };
    // A name no skill can have is said as such.
    if (!isSkillName(name)) return yield* new BotSkillRejectedError({ reason: "invalid-name" });
    return { preview, files: files.map(({ path: file, bytes }) => ({ path: file, bytes })) };
  });

  const remember = Effect.fn("SkillGithub.remember")(function* (kept: Omit<Reading, "expiresAt">) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    for (const [id, old] of readings) if (old.expiresAt < now) readings.delete(id);
    readings.set(kept.preview.id, {
      ...kept,
      expiresAt: now + Duration.toMillis(PREVIEW_LIFETIME),
    });
  });

  const empty = (owner: string, repo: string, commit: string) => ({
    id: "",
    owner,
    repo,
    commit,
    path: "",
    name: "",
    description: "",
    files: [],
    candidates: [],
    refs: [],
    follows: null,
    skipped: [],
    renamed: null,
  });

  const preview: SkillGithub["Service"]["preview"] = (address, ref) =>
    reading
      .withPermits(1)(
        Effect.gen(function* () {
          const parsed = parseGithubAddress(address);
          if (Option.isNone(parsed)) return yield* fail("invalid-address");
          const { owner, repo, tree } = parsed.value;
          const named = yield* resolve(owner, repo, tree, ref);
          // More than one branch or tag fits: their names, to pick one; nothing is kept.
          if (named.refs.length > 0) return { ...empty(owner, repo, ""), refs: named.refs };
          const commit = yield* commitOf(owner, repo, named.ref);
          const entries = yield* archiveOf(owner, repo, commit);
          const skills = entries
            .filter((entry) => entry.kind === "file" && entry.path.split("/").at(-1) === SKILL_FILE)
            .map((entry) => entry.path.split("/").slice(0, -1).join("/"));
          const folder =
            named.folder !== "" ? named.folder : skills.length === 1 ? skills[0]! : undefined;
          if (folder === undefined) {
            if (skills.length === 0) return yield* fail("no-skill");
            // Several skills: their folders, to pick one; nothing is kept.
            return {
              ...empty(owner, repo, commit),
              candidates: skills.toSorted().map(visibleAscii),
            };
          }
          const source = { owner, repo, repoId: named.repoId, commit, follows: named.follows };
          const read = yield* readingOf(source, entries, folder);
          yield* remember({ ...read, source });
          return read.preview;
        }),
      )
      .pipe(Effect.withSpan("SkillGithub.preview"));

  const printOf = Effect.fn("SkillGithub.printOf")(function* (
    files: ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }>,
  ) {
    const parts = files
      .toSorted((left, right) => left.path.localeCompare(right.path))
      .flatMap((file) => [Buffer.from(`${file.path}\0${file.bytes.length}\0`), file.bytes]);
    return Buffer.from(yield* digest.digest(Digest.sha256, Buffer.concat(parts))).toString("hex");
  });

  /** Everything the installed folder holds now: files, hidden ones too, and links as links. */
  const installedFiles = Effect.fn("SkillGithub.installedFiles")(function* (file: string) {
    const dir = path.dirname(file);
    const found: Array<{ readonly path: string; readonly bytes: Uint8Array }> = [];
    for (const entry of (yield* fs.readDirectory(dir, { recursive: true })).toSorted()) {
      const relative = entry.split(path.sep).join("/");
      const full = path.join(dir, entry);
      const info = yield* fs.lstat(full);
      if (info.type === "File") found.push({ path: relative, bytes: yield* fs.readFile(full) });
      else if (info.type === "SymbolicLink") {
        found.push({ path: `${relative}\0link`, bytes: Buffer.from(yield* fs.readLink(full)) });
      }
    }
    return found;
  });
  const printNow = (file: string) =>
    Effect.flatMap(installedFiles(file).pipe(Effect.orElseSucceed(() => [])), (files) =>
      printOf(files),
    );

  const readRecord = (name: string) =>
    fs.readFileString(recordFile(name)).pipe(
      Effect.map(decodeInstalled),
      Effect.orElseSucceed(() => Option.none<Installed>()),
    );
  /** Written whole, through a temporary file: a stop never leaves half a record. */
  const writeRecord = Effect.fn("SkillGithub.writeRecord")(
    function* (name: string, record: Installed) {
      yield* fs.makeDirectory(root, { recursive: true });
      yield* writeFileStringAtomically({
        filePath: recordFile(name),
        contents: yield* encodeInstalled(record).pipe(Effect.orDie),
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(HostProcess.Platform, platform),
      );
    },
    Effect.mapError((cause) => new BotStorageError({ operation: "write", cause })),
  );

  const install: SkillGithub["Service"]["install"] = Effect.fn("SkillGithub.install")(function* ({
    id,
    botIds,
    projectRoots,
  }) {
    const kept = readings.get(id);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (kept === undefined || kept.expiresAt < now) return yield* fail("expired");
    const { preview: read, files, source } = kept;
    const name = read.name;
    if (!isSkillName(name)) return yield* fail("no-skill");
    // Another name in the new version: never installed over the old one.
    if (kept.update !== undefined && name !== kept.update.name) return yield* fail("renamed");
    const before = kept.update === undefined ? Option.none() : yield* readRecord(name);
    let backup: string | null = null;
    if (kept.update !== undefined) {
      const file = kept.update.file;
      // Changed here since it was installed, hidden files and links counted: nothing replaced.
      const unchanged = Effect.map(printNow(file), (now) =>
        Option.exists(before, (found) => found.print === now),
      );
      if (!(yield* unchanged)) return yield* fail("changed-here");
      // Backed up as a keep is, so "go back" brings this version back; then checked again.
      backup = yield* sync.beforeWrite(name, file);
      if (!(yield* unchanged)) return yield* fail("changed-here");
    }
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
        kept.update === undefined
          ? { kind: "new", botIds }
          : {
              kind: "edit",
              path: kept.update.file,
              token: null,
              removed: kept.update.removed,
            },
      projectRoots,
      verbatim: true,
    });
    readings.delete(id);
    if (kept.update !== undefined) {
      yield* sync.afterWrite(name, saved.path);
      // A skill kept in one version (YB-470) gets the update everywhere, each copy backed up.
      yield* sync.afterEdit(saved.path);
    }
    yield* writeRecord(name, {
      owner: source.owner,
      repo: source.repo,
      repoId: source.repoId,
      path: read.path,
      commit: source.commit,
      follows: source.follows,
      file: saved.path,
      print: yield* printNow(saved.path),
      checkedAt: DateTime.formatIso(yield* DateTime.now),
      newer: null,
      replaced: false,
      previous: Option.match(before, {
        onNone: () => null,
        onSome: (found) =>
          backup === null ? null : { commit: found.commit, backup, print: found.print },
      }),
    });
    return saved;
  });

  /** Brings back the version before the last update, from its backup. */
  const goBack: SkillGithub["Service"]["goBack"] = Effect.fn("SkillGithub.goBack")(
    function* (name) {
      const found = yield* readRecord(name);
      if (Option.isNone(found) || found.value.previous === null) return yield* fail("no-backup");
      const record = found.value;
      const previous = found.value.previous;
      if (!isSkillName(name)) return yield* fail("no-skill");
      if (!(yield* sync.restoreBackup(name, previous.backup, record.file))) {
        return yield* fail("no-backup");
      }
      // A skill kept in one version gets it back everywhere, each copy backed up.
      yield* sync.afterEdit(record.file);
      yield* writeRecord(name, {
        ...record,
        commit: previous.commit,
        print: yield* printNow(record.file),
        previous: null,
        newer: null,
        checkedAt: null,
      });
    },
  );

  const update: SkillGithub["Service"]["update"] = Effect.fn("SkillGithub.update")(
    function* (name) {
      const found = yield* readRecord(name);
      if (Option.isNone(found)) return null;
      const record = found.value;
      const answer = (newer: string | null, replaced = record.replaced) => ({
        owner: record.owner,
        repo: record.repo,
        path: record.path,
        commit: record.commit,
        newer,
        follows: record.follows,
        replaced,
        updatedFrom: record.previous?.commit ?? null,
      });
      // From a tag or a commit, or a repository that is no longer the same: nothing to follow.
      if (record.follows === null || record.replaced) return answer(null);
      // Edited here: GitHub's version would replace the edit, so no update is offered.
      // Edited since: neither an update nor a way back from it is offered.
      if ((yield* printNow(record.file)) !== record.print) {
        return { ...answer(null), updatedFrom: null };
      }
      const checkedAt =
        record.checkedAt === null
          ? 0
          : Option.match(DateTime.make(record.checkedAt), {
              onNone: () => 0,
              onSome: DateTime.toEpochMillis,
            });
      const current = DateTime.toEpochMillis(yield* DateTime.now);
      if (current - checkedAt < Duration.toMillis(CHECK_EVERY)) return answer(record.newer);
      // GitHub unreachable or limited: asked again tomorrow, quietly.
      const info = yield* repoOf(record.owner, record.repo).pipe(Effect.option);
      const replaced = Option.isSome(info) && info.value.id !== record.repoId;
      const query = record.path === "" ? "" : `&path=${encodeURIComponent(record.path)}`;
      const listed =
        Option.isNone(info) || replaced
          ? Option.none()
          : yield* getText(
              `${API}/repos/${record.owner}/${record.repo}/commits?per_page=1&sha=${encodeURIComponent(record.follows)}${query}`,
            ).pipe(Effect.option);
      const latest = Option.flatMap(Option.flatMap(listed, decodeCommits), (list) =>
        Option.fromUndefinedOr(list[0]?.sha),
      );
      const newer =
        !replaced && Option.isSome(latest) && latest.value !== record.commit ? latest.value : null;
      yield* writeRecord(name, {
        ...record,
        checkedAt: DateTime.formatIso(yield* DateTime.now),
        newer,
        replaced,
      }).pipe(Effect.ignore);
      return answer(newer, replaced);
    },
  );

  const updatePreview: SkillGithub["Service"]["updatePreview"] = (name) =>
    reading
      .withPermits(1)(
        Effect.gen(function* () {
          const found = yield* readRecord(name);
          if (Option.isNone(found)) return yield* fail("no-skill");
          const record = found.value;
          const state = yield* update(name);
          if (state?.newer === null || state === null) return yield* fail("expired");
          const source = {
            owner: record.owner,
            repo: record.repo,
            repoId: record.repoId,
            commit: state.newer,
            follows: record.follows,
          };
          const entries = yield* archiveOf(record.owner, record.repo, state.newer);
          const read = yield* readingOf(source, entries, record.path);
          // The files Yunoo installed; a hidden file or a link there means it changed here.
          const installed = (yield* installedFiles(record.file).pipe(
            Effect.orElseSucceed(() => []),
          )).filter((file) => skillPathProblem(file.path) === null);
          const byPath = new Map(installed.map((file) => [file.path, file.bytes]));
          const kept = new Set(read.files.map((file) => file.path));
          const removed = installed.filter((file) => !kept.has(file.path));
          const preview: SkillGithubPreview = {
            ...read.preview,
            renamed: read.preview.name === name ? null : name,
            files: [
              ...read.preview.files.map((file) => {
                const before = byPath.get(file.path);
                const now = read.files.find(
                  (entry) => visibleAscii(entry.path) === file.path,
                )?.bytes;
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
                type: "",
                signals: [],
                settings: [],
                addresses: [],
                change: "removed" as const,
              })),
            ],
          };
          yield* remember({
            preview,
            source,
            files: read.files,
            update: { name, file: record.file, removed: removed.map((file) => file.path) },
          });
          return preview;
        }),
      )
      .pipe(Effect.withSpan("SkillGithub.updatePreview"));

  return SkillGithub.of({ preview, install, update, updatePreview, goBack });
});

export const layer = Layer.effect(SkillGithub, make);
