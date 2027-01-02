import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import {
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";

/** The colors every version knows. Never add one here: 0.7 cannot read a bot with another. */
export const YUNOO_COLORS = [
  "#38a8f5",
  "#3fb8a1",
  "#f08a3c",
  "#e05a9c",
  "#8b5cf6",
  "#6cbf5c",
  "#e5534b",
  "#e9e4da",
] as const;

/** The blue bots used before the sky blue: still read from old `bot.json` files, shown as sky blue. */
const LEGACY_BLUE = "#5b7cf6";

/** The accessories every version knows. Never add one here, for the same reason. */
export const YUNOO_ACCESSORIES = [
  "glasses",
  "headphones",
  "hardhat",
  "magnifier",
  "beret",
] as const;
export type YunooAccessory = (typeof YUNOO_ACCESSORIES)[number];

export const BOT_SHAPES = [
  "round",
  "drop",
  "ears",
  "hand",
  "pigtails",
  "flower",
  "cushion",
  "thumb",
] as const;

export const BOT_COLORS = [
  ...YUNOO_COLORS,
  "#f3cb3e",
  "#b9d94a",
  "#a4e6d2",
  "#c9b5f8",
  "#ffb19c",
  "#b67a56",
  "#5a78ea",
  "#8c9ab0",
] as const;

export const BOT_ACCESSORIES = [
  ...YUNOO_ACCESSORIES,
  "flask",
  "tag",
  "pencil",
  "cap",
  "none",
] as const;

/** What a version without the newer colors shows instead: a color of the same family. */
const NEAREST_COLORS: Record<
  Exclude<(typeof BOT_COLORS)[number], (typeof YUNOO_COLORS)[number]> | typeof LEGACY_BLUE,
  (typeof YUNOO_COLORS)[number]
> = {
  [LEGACY_BLUE]: "#38a8f5",
  "#f3cb3e": "#f08a3c",
  "#b9d94a": "#6cbf5c",
  "#a4e6d2": "#3fb8a1",
  "#c9b5f8": "#8b5cf6",
  "#ffb19c": "#f08a3c",
  "#b67a56": "#f08a3c",
  "#5a78ea": "#38a8f5",
  "#8c9ab0": "#38a8f5",
};

/** The same for accessories. No accessory shows as glasses, the most discreet. */
const NEAREST_ACCESSORIES: Record<
  Exclude<(typeof BOT_ACCESSORIES)[number], YunooAccessory>,
  YunooAccessory
> = {
  flask: "magnifier",
  tag: "headphones",
  pencil: "beret",
  cap: "hardhat",
  none: "glasses",
};

/** The value every version knows for this one, or undefined when this version does not know it. */
const nearestOf = <Known extends string>(
  known: ReadonlyArray<Known>,
  nearest: Readonly<Record<string, Known>>,
  value: Schema.Json | undefined,
): Known | undefined =>
  known.find((entry) => entry === value) ??
  Object.entries(nearest).find(([entry]) => entry === value)?.[1];

export const BOT_AVATAR_FILES = ["avatar.png", "avatar.jpg", "avatar.webp"] as const;

export const BOT_PICTURE_MAX_BYTES = 2 * 1024 * 1024;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// The id names the bot's folder, so it must stay a plain slug: no separators, dots or spaces.
export const BotId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(SLUG_PATTERN),
).pipe(Schema.brand("BotId"));
export type BotId = typeof BotId.Type;

/** A space of the owner's: see `spaces.ts`. Here, as what bots, threads and automations hold names one. */
export const SpaceId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("SpaceId"),
);
export type SpaceId = typeof SpaceId.Type;

/** Names the folder `skills/<name>` of a bot, so it follows the same rule as a bot id. */
export const BotSkillName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(SLUG_PATTERN),
).pipe(Schema.brand("BotSkillName"));
export type BotSkillName = typeof BotSkillName.Type;

const BOT_SKILL_SOURCES = ["bot", "claude", "project"] as const;
export type BotSkillSource = (typeof BOT_SKILL_SOURCES)[number];

/**
 * Where a skill was found, for the sections of the skill list. `BotSkill.origin` is a plain string
 * so an older client still decodes an origin it does not know; it falls back to `source`.
 */
const BOT_SKILL_ORIGINS = ["bot", "agents", "claude", "plugin", "codex", "omp", "project"] as const;
export type BotSkillOrigin = (typeof BOT_SKILL_ORIGINS)[number];

/** An imported skill folder may hold at most this many bytes in at most this many files. */
export const BOT_SKILL_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const BOT_SKILL_IMPORT_MAX_FILES = 500;
export const BOT_SKILL_IMPORT_MAX_DIRECTORIES = 100;
export const BOT_SKILL_IMPORT_MAX_DEPTH = 8;

const BotName = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
const BotRole = TrimmedString.check(Schema.isMaxLength(120));

/**
 * What a bot really looks like, beside the nearest `color` and `accessory` every version knows:
 * `shape`, `color` and `accessory`, each optional. A value may come from a newer version or a
 * hand-edited `bot.json`: it is kept as written, and `botLookOf` reads around it.
 */
const BotLook = Schema.Record(Schema.String, Schema.Json);
const isBotLook = Schema.is(BotLook);

export const BotYunooPicture = Schema.Struct({
  kind: Schema.Literal("yunoo"),
  color: Schema.Json,
  accessory: Schema.Json,
  look: Schema.optionalKey(Schema.Json),
}).pipe(
  Schema.decodeTo(
    Schema.Struct({
      kind: Schema.Literal("yunoo"),
      color: Schema.Literals(YUNOO_COLORS),
      accessory: Schema.Literals(YUNOO_ACCESSORIES),
      look: Schema.optionalKey(BotLook),
    }),
    SchemaTransformation.transform({
      decode: ({ kind, color, accessory, look: written }) => {
        const look: typeof BotLook.Type = {
          ...(isBotLook(written) ? written : {}),
          // Yunoo only writes here what every version knows: another value was written by hand.
          ...(color === LEGACY_BLUE || YUNOO_COLORS.some((known) => known === color)
            ? {}
            : { color }),
          ...(YUNOO_ACCESSORIES.some((known) => known === accessory) ? {} : { accessory }),
        };
        const nearestColor = (value: Schema.Json | undefined) =>
          nearestOf(YUNOO_COLORS, NEAREST_COLORS, value);
        const nearestAccessory = (value: Schema.Json | undefined) =>
          nearestOf(YUNOO_ACCESSORIES, NEAREST_ACCESSORIES, value);
        return {
          kind,
          color: nearestColor(look.color) ?? nearestColor(color) ?? YUNOO_COLORS[0],
          accessory:
            nearestAccessory(look.accessory) ??
            nearestAccessory(accessory) ??
            NEAREST_ACCESSORIES.none,
          ...(Object.keys(look).length === 0 ? {} : { look }),
        };
      },
      encode: (picture) => picture,
    }),
  ),
);
export type BotYunooPicture = typeof BotYunooPicture.Type;

export const BotPicture = Schema.Union([
  BotYunooPicture,
  Schema.Struct({
    kind: Schema.Literal("image"),
    file: Schema.Literals(BOT_AVATAR_FILES),
  }),
]);
export type BotPicture = typeof BotPicture.Type;

/**
 * A Claude or Codex model for now: those are the providers that take a bot's prompt, skills and
 * memory folder, and a task with another one is refused. `effort` must be one of its effort levels.
 */
export const BotModel = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
});

/**
 * Why a bot runs on the most cautious settings until the person sets it up: its settings file was
 * not found, or does not read, or its old settings in `bot.json` changed since Yunoo last tried
 * to take them, so the person decides whether to take them.
 */
export const BotSettingsNotice = Schema.Literals(["missing", "damaged", "changed"]);
export type BotSettingsNotice = typeof BotSettingsNotice.Type;

export const BOT_THREADS_AT_ONCE_DEFAULT = 3;
export const BOT_THREADS_AT_ONCE_MAX = 20;
export const BotThreadsAtOnce = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: BOT_THREADS_AT_ONCE_MAX }),
);

/** What a bot's old settings in `bot.json` would give it, shown before the person takes them. */
export const BotOldSettings = Schema.Struct({
  permissions: RuntimeMode,
  mergesAlone: Schema.Boolean,
  projects: Schema.Array(ProjectId),
  skills: Schema.Array(TrimmedNonEmptyString),
  model: Schema.NullOr(BotModel),
  effort: Schema.NullOr(TrimmedNonEmptyString),
  /** Of every setting taking them gives, creation date included: sent back to take them. */
  hash: Schema.String,
});
export type BotOldSettings = typeof BotOldSettings.Type;

/**
 * A bot as the server knows it. `bot.json` in the bot's folder holds its profile; what limits it
 * (permissions, merging alone, projects, skills, model, effort) and its creation date come from a
 * settings file the server keeps outside that folder. `bot.json` keeps a copy of them for older
 * versions, read by none.
 */
export const Bot = Schema.Struct({
  id: BotId,
  name: BotName,
  role: BotRole,
  picture: BotPicture,
  projects: Schema.Array(ProjectId),
  model: Schema.NullOr(BotModel),
  effort: Schema.NullOr(TrimmedNonEmptyString),
  permissions: RuntimeMode,
  skills: Schema.Array(TrimmedNonEmptyString),
  /**
   * Whether the bot may merge its ready pull request alone when the ticket's issue is labelled
   * `risk:low` or `risk:medium`; such a pull request then leaves the owner's inbox. Absent from
   * older `bot.json` files, which read as false.
   */
  mergesAlone: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * How many of the threads it opened with `create_threads` may be at work at once; the others
   * wait in the queue. Absent: `BOT_THREADS_AT_ONCE_DEFAULT`.
   */
  threadsAtOnce: Schema.optionalKey(BotThreadsAtOnce),
  /** Whether the bot may create other bots when its owner asks it to. Absent: it may not. */
  createsBots: Schema.optionalKey(Schema.Boolean),
  /**
   * The bot's main chat: a No project thread that runs in the bot's folder. Set by the server
   * when the chat is first opened (`bots.openMainThread`); absent until then.
   */
  mainThreadId: Schema.optionalKey(ThreadId),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  settingsNotice: Schema.optionalKey(BotSettingsNotice),
  /** With the `changed` notice: the old settings `bot.json` holds now, for the person to judge. */
  oldSettings: Schema.optionalKey(BotOldSettings),
});
export type Bot = typeof Bot.Type;

/** A bot with its instructions from `SOUL.md` and the absolute path of its folder. */
export const BotDetails = Schema.Struct({
  ...Bot.fields,
  instructions: Schema.String,
  folder: Schema.String,
});
export type BotDetails = typeof BotDetails.Type;

/** A bot folder whose `bot.json` is missing or does not decode. */
export const BrokenBot = Schema.Struct({ id: Schema.String });
export type BrokenBot = typeof BrokenBot.Type;

export const BotList = Schema.Struct({
  bots: Schema.Array(Bot),
  broken: Schema.Array(BrokenBot),
});
export type BotList = typeof BotList.Type;

export const BotCreateInput = Schema.Struct({
  name: BotName,
  role: Schema.optionalKey(BotRole),
  picture: Schema.optionalKey(BotYunooPicture),
  instructions: Schema.optionalKey(Schema.String),
  projects: Schema.optionalKey(Schema.Array(ProjectId)),
  model: Schema.optionalKey(Schema.NullOr(BotModel)),
  effort: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  permissions: Schema.optionalKey(RuntimeMode),
  skills: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  /** The space it is made in; the default one when absent, or deleted meanwhile. */
  spaceId: Schema.optionalKey(SpaceId),
});
export type BotCreateInput = typeof BotCreateInput.Type;

export const BotUpdateInput = Schema.Struct({
  id: BotId,
  name: Schema.optionalKey(BotName),
  role: Schema.optionalKey(BotRole),
  instructions: Schema.optionalKey(Schema.String),
  projects: Schema.optionalKey(Schema.Array(ProjectId)),
  model: Schema.optionalKey(Schema.NullOr(BotModel)),
  effort: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  permissions: Schema.optionalKey(RuntimeMode),
  skills: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  /** Only through `bots.update`, which takes `settings:write`: no agent token carries it. */
  mergesAlone: Schema.optionalKey(Schema.Boolean),
  /** As `mergesAlone`: the owner's to give, never an agent's. */
  createsBots: Schema.optionalKey(Schema.Boolean),
  threadsAtOnce: Schema.optionalKey(BotThreadsAtOnce),
  // Applied to the list as the server holds it, so two quick clicks never overwrite each other.
  addProjects: Schema.optionalKey(Schema.Array(ProjectId)),
  removeProjects: Schema.optionalKey(Schema.Array(ProjectId)),
  addSkills: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  removeSkills: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  /**
   * The person takes the old settings of a bot's `bot.json` that changed since Yunoo tried, by
   * the hash they were shown with: refused if they changed again since.
   */
  takeOldSettings: Schema.optionalKey(Schema.String),
  /** The person sets up a bot whose old settings changed without them, from scratch. */
  startOver: Schema.optionalKey(Schema.Literal(true)),
});
export type BotUpdateInput = typeof BotUpdateInput.Type;

export const BotSetPictureInput = Schema.Struct({
  id: BotId,
  picture: Schema.Union([
    BotYunooPicture,
    // A base64 data URL; the server checks the bytes, not the declared type.
    Schema.Struct({
      kind: Schema.Literal("image"),
      dataUrl: Schema.String.check(Schema.isMaxLength(3_000_000)),
    }),
  ]),
});
export type BotSetPictureInput = typeof BotSetPictureInput.Type;

/** A skill found in one of the three places a bot can take skills from; `path` is its `SKILL.md`. */
export const BotSkill = Schema.Struct({
  name: TrimmedNonEmptyString,
  description: Schema.String,
  path: Schema.String,
  /** Never gains a value: an older client cannot decode one. The folders of other tools read as "claude" or "project". */
  source: Schema.Literals(BOT_SKILL_SOURCES),
  origin: Schema.optional(Schema.String),
});
export type BotSkill = typeof BotSkill.Type;

export const BotSkillList = Schema.Array(BotSkill);
export type BotSkillList = typeof BotSkillList.Type;

/** The categories of the Atelier, in the order of its grid; `other` takes what fits none. */
export const SKILL_CATEGORIES = [
  "code",
  "projects",
  "writing",
  "design",
  "data",
  "security",
  "research",
  "mobile",
  "other",
] as const;
export const SkillCategory = Schema.Literals(SKILL_CATEGORIES);
export type SkillCategory = typeof SkillCategory.Type;

/**
 * One SKILL.md of a name; `botId` names the bot whose `skills/` folder holds it, which always has it.
 * `description` is left out when it is the entry's.
 */
export const SkillVersion = Schema.Struct({
  path: Schema.String,
  /**
   * The file `path` leads to through links. Two versions with one real path are one file found
   * twice; each keeps its own path, as where it is found decides who gets it.
   */
  realPath: Schema.optional(Schema.String),
  source: Schema.Literals(BOT_SKILL_SOURCES),
  origin: Schema.String,
  description: Schema.optional(Schema.String),
  botId: Schema.optional(BotId),
  /**
   * Why the folder name stands for the name: `unreadable` (not a regular file, or no access),
   * `header` (does not parse) or `too-large` (the header runs past what the list reads). A plain
   * string, so an older client decodes a reason it does not know.
   */
  broken: Schema.optional(Schema.String),
});
export type SkillVersion = typeof SkillVersion.Type;

/**
 * Every skill of one name on the machine. `category` is a plain string so an older client decodes
 * a category it does not know; `botIds` are the bots that have it, its own bots included.
 */
export const SkillLibraryEntry = Schema.Struct({
  name: TrimmedNonEmptyString,
  description: Schema.String,
  category: Schema.String,
  versions: Schema.Array(SkillVersion),
  botIds: Schema.Array(BotId),
});
export type SkillLibraryEntry = typeof SkillLibraryEntry.Type;

export const SkillLibrary = Schema.Array(SkillLibraryEntry);
export type SkillLibrary = typeof SkillLibrary.Type;

/** `path` is a version's SKILL.md, as the library lists it. */
export const SkillReadInput = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
});
export type SkillReadInput = typeof SkillReadInput.Type;

/** A saved skill, and the bots it could not go to yet: they wait for a choice about old settings. */
export const SkillSaveResult = Schema.Struct({
  ...SkillReadInput.fields,
  waiting: Schema.Array(Schema.Struct({ id: BotId, name: BotName })),
});
export type SkillSaveResult = typeof SkillSaveResult.Type;

/** The SKILL.md text, cut past a limit; `files` are paths inside the skill folder, `/`-separated. */
export const SkillContent = Schema.Struct({
  text: Schema.String,
  truncated: Schema.Boolean,
  files: Schema.Array(Schema.String),
  addedAt: Schema.NullOr(Schema.String),
});
export type SkillContent = typeof SkillContent.Type;

/** Moves a skill out of the bot's `skills/` folder into the shared skills; the bot keeps it on. */
export const BotShareSkillInput = Schema.Struct({ id: BotId, name: BotSkillName });
export type BotShareSkillInput = typeof BotShareSkillInput.Type;

/** A file of a skill folder: a `/`-separated path inside it, as text or as base64 bytes. */
export const SkillFile = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  content: Schema.String,
  base64: Schema.optional(Schema.Boolean),
});
export type SkillFile = typeof SkillFile.Type;

/**
 * A skill folder to edit: `SKILL.md` holds its body only, the header is `name` and `description`.
 * `token` names the state of the folder when read, so a save can tell it changed meanwhile.
 */
export const SkillFiles = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  files: Schema.Array(SkillFile),
  token: Schema.String,
});
export type SkillFiles = typeof SkillFiles.Type;

export const SkillDraftId = Schema.String.check(Schema.isPattern(/^[0-9a-f-]{36}$/));
export type SkillDraftId = typeof SkillDraftId.Type;

/**
 * A skill a bot writes in a chat: a folder in the bot's own, which no agent loads, until it is
 * saved. Its writing thread runs in that folder; a trial runs it in a project, supervised.
 */
/** A draft that brings a skill's versions together: each version's files, the bot reads them all. */
export const SkillDraftMerge = Schema.Struct({
  name: BotSkillName,
  versions: Schema.optional(
    Schema.Array(Schema.Struct({ path: Schema.String, files: Schema.Array(Schema.String) })),
  ),
});
export type SkillDraftMerge = typeof SkillDraftMerge.Type;

export const SkillDraft = Schema.Struct({
  botId: BotId,
  id: SkillDraftId,
  /** The sentence it started from. */
  request: Schema.String,
  threadId: ThreadId,
  /** As its `SKILL.md` names it; empty until the bot writes one. */
  name: Schema.String,
  trial: Schema.optional(Schema.Struct({ threadId: ThreadId, projectId: ProjectId })),
  /** A draft that brings a skill's versions together into one, kept through a sync. */
  merge: Schema.optional(SkillDraftMerge),
  updatedAt: Schema.String,
});
export type SkillDraft = typeof SkillDraft.Type;

export const SkillDraftStartInput = Schema.Struct({
  botId: BotId,
  request: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000)),
});
export type SkillDraftStartInput = typeof SkillDraftStartInput.Type;

/** A public GitHub address: `owner/repo`, its URL, or a folder of it (`/tree/<ref>/<path>`). */
export const SkillGithubPreviewInput = Schema.Struct({
  address: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  /** The branch or tag the address names, when its name holds a `/` and could be read two ways. */
  ref: Schema.optional(Schema.String.check(Schema.isMaxLength(255))),
});
export type SkillGithubPreviewInput = typeof SkillGithubPreviewInput.Type;

/** One file of a skill read from GitHub, with what a bot could do with it, said plainly. */
export const SkillGithubFile = Schema.Struct({
  path: Schema.String,
  size: Schema.Number,
  /**
   * The whole text when it is UTF-8, each hidden character (control, format, writing direction,
   * tag, private use, odd space) written as its code; null for a file that is not text.
   */
  text: Schema.NullOr(Schema.String),
  /** For a file that is not text: its extension, upper case, or empty. */
  type: Schema.String,
  /**
   * What a bot could do with it, or what Yunoo does not recognize as ordinary: rights, commands
   * run by themselves, unknown settings, an odd header, hidden characters, look-alike letters, a
   * script, commands to run.
   */
  signals: Schema.Array(
    Schema.Literals([
      "grants",
      "runs-alone",
      "unknown-setting",
      "odd-header",
      "hidden",
      "lookalike",
      "code-letters",
      "script",
      "commands",
    ]),
  ),
  /** For `unknown-setting`: the settings' names. */
  settings: Schema.Array(Schema.String),
  /** The hosts the file names: said, not an alert. */
  addresses: Schema.Array(Schema.String),
  /** For an update: how the file differs from the installed one. */
  change: Schema.optional(Schema.Literals(["added", "changed", "removed", "same"])),
});
export type SkillGithubFile = typeof SkillGithubFile.Type;

/**
 * What a public repository holds at one commit, read in memory: nothing is run or written. The
 * id names that exact read, which is what installs, to the byte.
 */
export const SkillGithubPreview = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  repo: Schema.String,
  commit: Schema.String,
  /** The skill's folder in the repository; empty at its root. */
  path: Schema.String,
  name: Schema.String,
  description: Schema.String,
  files: Schema.Array(SkillGithubFile),
  /** Several skills in the repository and none named: their folders, to pick one. */
  candidates: Schema.Array(Schema.String),
  /** The address can be read with more than one branch or tag: their names, to pick one. */
  refs: Schema.Array(Schema.String),
  /** The branch updates follow; null when read at a tag or a commit, which never update. */
  follows: Schema.NullOr(Schema.String),
  /** Hidden files of the folder (`.github`, `.gitignore`), not copied. */
  skipped: Schema.Array(Schema.String),
  /** For an update whose skill has another name: the installed name, which it never replaces. */
  renamed: Schema.NullOr(Schema.String),
});
export type SkillGithubPreview = typeof SkillGithubPreview.Type;

export const SkillGithubInstallInput = Schema.Struct({
  id: Schema.String,
  /** None by default: the skill is given to no bot unless picked. */
  botIds: Schema.Array(BotId),
});
export type SkillGithubInstallInput = typeof SkillGithubInstallInput.Type;

/** A skill installed from GitHub, and whether its folder there moved on since. */
export const SkillGithubUpdate = Schema.Struct({
  owner: Schema.String,
  repo: Schema.String,
  path: Schema.String,
  commit: Schema.String,
  /** A newer commit changed the folder; null when none, or when the skill was edited here. */
  newer: Schema.NullOr(Schema.String),
  /** The branch it follows; null when installed from a tag or a commit. */
  follows: Schema.NullOr(Schema.String),
  /** The repository now belongs to someone else or was replaced: no update is offered. */
  replaced: Schema.Boolean,
  /** The commit it was at before its last update, which "go back" brings back. */
  updatedFrom: Schema.NullOr(Schema.String),
});
export type SkillGithubUpdate = typeof SkillGithubUpdate.Type;

/** Reading or installing from GitHub did not go through; each reason says what to do. */
export class SkillGithubError extends Schema.TaggedError<SkillGithubError>()("SkillGithubError", {
  reason: Schema.Literals([
    "invalid-address",
    "not-found",
    "rate-limited",
    "too-large",
    "no-skill",
    "unsafe-path",
    "network",
    "expired",
    "exists",
    "changed-here",
    "renamed",
    "no-backup",
    "header-too-large",
  ]),
  /** For `rate-limited`: when GitHub takes questions again. */
  retryAt: Schema.optional(Schema.String),
  /** For `unsafe-path`: the file refused. */
  file: Schema.optional(Schema.String),
  /** For `unsafe-path`: why. */
  why: Schema.optional(
    Schema.Literals([
      "link",
      "outside",
      "hidden",
      "windows-name",
      "case",
      "normalized",
      "encoding",
    ]),
  ),
}) {
  override get message(): string {
    switch (this.reason) {
      case "invalid-address":
        return "Paste the address of a GitHub repository, like owner/repo or its link.";
      case "not-found":
        return "This repository is private or does not exist. Yunoo only reads public repositories.";
      case "rate-limited":
        return this.retryAt === undefined
          ? "GitHub limits reading without an account. Try again in an hour."
          : `GitHub limits reading without an account. Try again after ${this.retryAt}.`;
      case "too-large":
        return "This repository or skill is too large to read here.";
      case "no-skill":
        return "There is no SKILL.md in this repository or folder.";
      case "unsafe-path":
        return `This file cannot be installed: ${this.file ?? ""} (${this.why ?? "outside"}). Nothing was installed.`;
      case "network":
        return "GitHub could not be reached. Check the connection and try again.";
      case "expired":
        return "This reading is too old. Read the repository again.";
      case "exists":
        return "A skill with this name is already in the library.";
      case "changed-here":
        return "This skill changed here since it was installed. Nothing was replaced.";
      case "renamed":
        return "The new version has another name. Nothing was replaced.";
      case "no-backup":
        return "The copy of the version before is gone. Nothing was changed.";
      case "header-too-large":
        return "This SKILL.md's header is too long to read. Nothing was installed.";
    }
  }
}

/** A bot reads every version of `name` and proposes one; `request` is what the user expects. */
export const SkillMergeStartInput = Schema.Struct({
  botId: BotId,
  name: BotSkillName,
  request: Schema.String.check(Schema.isMaxLength(4000)),
});
export type SkillMergeStartInput = typeof SkillMergeStartInput.Type;

export const SkillDraftRef = Schema.Struct({ botId: BotId, id: SkillDraftId });
export type SkillDraftRef = typeof SkillDraftRef.Type;

/**
 * Hand edits to a draft, written as an edit of a skill is: only the files that changed, the ones
 * taken out in `removed`, and none when the folder changed since `token` (a null token writes
 * over it).
 */
export const SkillDraftWriteInput = Schema.Struct({
  botId: BotId,
  id: SkillDraftId,
  name: Schema.String.check(Schema.isMaxLength(64)),
  description: Schema.String.check(Schema.isMaxLength(1024)),
  files: Schema.Array(SkillFile).check(Schema.isMaxLength(BOT_SKILL_IMPORT_MAX_FILES)),
  token: Schema.NullOr(Schema.String),
  removed: Schema.Array(Schema.String).check(Schema.isMaxLength(BOT_SKILL_IMPORT_MAX_FILES)),
});
export type SkillDraftWriteInput = typeof SkillDraftWriteInput.Type;

/** The draft folder's state after a write, for the next one. */
export const SkillDraftWritten = Schema.Struct({ token: Schema.String });
export type SkillDraftWritten = typeof SkillDraftWritten.Type;

export const SkillDraftTryInput = Schema.Struct({
  botId: BotId,
  id: SkillDraftId,
  projectId: ProjectId,
});
export type SkillDraftTryInput = typeof SkillDraftTryInput.Type;

/** Keeping one version of a skill everywhere: which version, and what it replaces. */
export const SkillSyncPlanInput = Schema.Struct({
  name: BotSkillName,
  keep: Schema.String,
  /** A bot's draft that becomes the kept version, which is then replaced too. */
  from: Schema.optional(SkillDraftRef),
  /** The draft's token when it was read: a draft written since is refused. */
  draftToken: Schema.optional(Schema.String),
});
export type SkillSyncPlanInput = typeof SkillSyncPlanInput.Type;

export const SkillSyncPlan = Schema.Struct({
  keep: Schema.String,
  /** The versions replaced, one per real folder; a project file git tracks says so. */
  copies: Schema.Array(
    Schema.Struct({ path: Schema.String, origin: Schema.String, gitTracked: Schema.Boolean }),
  ),
  /** Versions never written, as a plugin's. */
  leftAside: Schema.Array(Schema.Struct({ path: Schema.String, reason: Schema.String })),
  /** From a draft: every byte of it as read, which the apply asks for again. */
  draftPrint: Schema.optional(Schema.String),
});
export type SkillSyncPlan = typeof SkillSyncPlan.Type;

export const SkillSyncApplyInput = Schema.Struct({
  name: BotSkillName,
  keep: Schema.String,
  /** Copies left as they are, as a project file the user keeps out. */
  skip: Schema.Array(Schema.String),
  from: Schema.optional(SkillDraftRef),
  /** The plan's `draftPrint`: a draft that differs from it is not written. */
  draftPrint: Schema.optional(Schema.String),
});
export type SkillSyncApplyInput = typeof SkillSyncApplyInput.Type;

export const SkillSyncResult = Schema.Struct({
  replaced: Schema.Array(Schema.String),
  /** Copies that could not be written; the others are. */
  failed: Schema.Array(Schema.Struct({ path: Schema.String, reason: Schema.String })),
});
export type SkillSyncResult = typeof SkillSyncResult.Type;

export const SkillSyncStateInput = Schema.Struct({ name: BotSkillName });
export type SkillSyncStateInput = typeof SkillSyncStateInput.Type;

/** How much room a skill's backups take: all of them, and the old ones that can go. */
export const SkillSyncBackups = Schema.Struct({
  bytes: Schema.Number,
  count: Schema.Number,
  /** The old ones, which clearing removes. */
  oldCount: Schema.Number,
  /** The folder of a list of originals or a state that is there but does not read. */
  unreadable: Schema.NullOr(Schema.String),
  /** What clearing the old ones frees: never an original, nor the version every folder gets. */
  oldBytes: Schema.Number,
});
export type SkillSyncBackups = typeof SkillSyncBackups.Type;

/** What "go back" puts back: each folder's own original, from the first time Yunoo replaced it. */
export const SkillSyncRevertPlan = Schema.Struct({
  folders: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      /** When the original was taken. */
      originalAt: Schema.String,
      /**
       * Why it cannot be put back: the folder that held it is gone, a folder on the way is now a
       * link, or the original's backup is missing. Null when it can.
       */
      problem: Schema.NullOr(Schema.Literals(["missing-parent", "link", "no-backup"])),
    }),
  ),
});
export type SkillSyncRevertPlan = typeof SkillSyncRevertPlan.Type;

const SkillSyncStatus = Schema.Literals(["synced", "modified", "missing"]);
export const SkillSyncState = Schema.Struct({
  kept: Schema.String,
  keptStatus: SkillSyncStatus,
  /** When a changed version was last written, outside Yunoo. */
  keptChangedAt: Schema.NullOr(Schema.String),
  copies: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      status: SkillSyncStatus,
      changedAt: Schema.NullOr(Schema.String),
    }),
  ),
  syncedAt: Schema.String,
  /** The bot whose proposal was kept. */
  by: Schema.optional(BotId),
});
export type SkillSyncState = typeof SkillSyncState.Type;

/** A draft's writing thread or trial could not start. */
export class SkillDraftThreadError extends Schema.TaggedError<SkillDraftThreadError>()(
  "SkillDraftThreadError",
  { reason: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `Could not start the bot's thread: ${this.reason}`;
  }
}

/**
 * Writes a skill folder and the header of its `SKILL.md`. A new skill goes to the shared skills and
 * is turned on for `botIds`, or to one bot's own folder. An edit names the `SKILL.md` it opened, the
 * token it read (a null one writes over changes made meanwhile) and the files taken out in the
 * editor, the only ones removed.
 */
export const SkillSaveInput = Schema.Struct({
  name: BotSkillName,
  description: Schema.String.check(Schema.isMaxLength(1024)),
  files: Schema.Array(SkillFile).check(Schema.isMaxLength(BOT_SKILL_IMPORT_MAX_FILES)),
  target: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("new"), botIds: Schema.Array(BotId) }),
    /** Written for one bot: in its own `skills/` folder, always on for it and for no other. */
    Schema.Struct({ kind: Schema.Literal("bot"), botId: BotId }),
    Schema.Struct({
      kind: Schema.Literal("edit"),
      path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
      token: Schema.NullOr(Schema.String),
      removed: Schema.Array(Schema.String).check(Schema.isMaxLength(BOT_SKILL_IMPORT_MAX_FILES)),
    }),
  ]),
});
export type SkillSaveInput = typeof SkillSaveInput.Type;

/** A category chosen by hand wins over the SKILL.md and the words; none goes back to them. */
export const SkillSetCategoryInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  category: Schema.NullOr(SkillCategory),
});
export type SkillSetCategoryInput = typeof SkillSetCategoryInput.Type;

export const BotCreateSkillInput = Schema.Struct({
  id: BotId,
  name: BotSkillName,
  description: Schema.String.check(Schema.isMaxLength(1024)),
});
export type BotCreateSkillInput = typeof BotCreateSkillInput.Type;

/** `folder` is an absolute path on the machine that runs the server. */
export const BotImportSkillInput = Schema.Struct({
  id: BotId,
  folder: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
});
export type BotImportSkillInput = typeof BotImportSkillInput.Type;

export const BotIdInput = Schema.Struct({ id: BotId });
export type BotIdInput = typeof BotIdInput.Type;

export const BOT_MEMORY_MAX_CHARS = 256_000;

/** The index or one note of the bot's memory: `memory/` is the only folder a read can reach. */
export const BotMemoryPath = Schema.String.check(
  Schema.isPattern(/^(?:MEMORY\.md|memory\/[A-Za-z0-9][A-Za-z0-9._-]*)$/),
).pipe(Schema.brand("BotMemoryPath"));
export type BotMemoryPath = typeof BotMemoryPath.Type;

export const BotReadMemoryInput = Schema.Struct({ id: BotId, path: BotMemoryPath });
export type BotReadMemoryInput = typeof BotReadMemoryInput.Type;

/** A layout names bots in lists this long at most. */
export const BOT_LAYOUT_MAX_BOTS = 1000;
export const BOT_LAYOUT_MAX_GROUPS = 200;
const BotIdList = Schema.Array(BotId).check(Schema.isMaxLength(BOT_LAYOUT_MAX_BOTS));

export const BotGroupId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("BotGroupId"),
);
export type BotGroupId = typeof BotGroupId.Type;

/** A group of bots (a "pole") in the owner's sidebar; a bot belongs to at most one. */
export const BotGroup = Schema.Struct({
  id: BotGroupId,
  name: BotName,
  /**
   * The space the group shows in. A save without it, as by an older app, keeps the one it had; a
   * bot of another space the group still names shows outside any group, in its own space.
   */
  spaceId: Schema.optionalKey(SpaceId),
  botIds: BotIdList,
});
export type BotGroup = typeof BotGroup.Type;

/**
 * How the owner ranked the bots of one environment: the bots outside any group, then each group,
 * every list in its own order. A bot the layout does not name is last among the ungrouped, and a
 * name of a bot that no longer exists is ignored.
 */
export const BotLayout = Schema.Struct({
  ungrouped: BotIdList,
  groups: Schema.Array(BotGroup).check(Schema.isMaxLength(BOT_LAYOUT_MAX_GROUPS)),
});
export type BotLayout = typeof BotLayout.Type;

/** The first event is the whole list; later ones are single changes. */
export const BotEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), list: BotList }),
  Schema.Struct({ type: Schema.Literal("upserted"), bot: Bot }),
  Schema.Struct({ type: Schema.Literal("removed"), id: BotId }),
]);
export type BotEvent = typeof BotEvent.Type;

export class BotNotFoundError extends Schema.TaggedError<BotNotFoundError>()("BotNotFoundError", {
  id: Schema.String,
}) {
  override get message(): string {
    return `Bot ${this.id} does not exist.`;
  }
}

export class BotFileInvalidError extends Schema.TaggedError<BotFileInvalidError>()(
  "BotFileInvalidError",
  { id: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `The bot.json of bot ${this.id} is not valid.`;
  }
}

/** A bot whose old settings changed without the person waits for their choice about them. */
export class BotSettingsDecisionError extends Schema.TaggedError<BotSettingsDecisionError>()(
  "BotSettingsDecisionError",
  {
    id: Schema.String,
    botName: Schema.String,
    reason: Schema.Literals(["undecided", "changed-again"]),
  },
) {
  override get message(): string {
    return this.reason === "undecided"
      ? `${this.botName} waits for your choice: take their old settings or start over.`
      : `${this.botName}'s old settings changed again since you saw them. Look at them again.`;
  }
}

export class BotPictureRejectedError extends Schema.TaggedError<BotPictureRejectedError>()(
  "BotPictureRejectedError",
  { reason: Schema.Literals(["too-large", "unsupported-format"]) },
) {
  override get message(): string {
    return this.reason === "too-large"
      ? "The picture is larger than 2 MB."
      : "The picture must be a PNG, JPEG or WebP image.";
  }
}

export class BotSkillRejectedError extends Schema.TaggedError<BotSkillRejectedError>()(
  "BotSkillRejectedError",
  {
    reason: Schema.Literals([
      "invalid-name",
      "exists",
      "not-a-skill",
      "too-large",
      "unsafe-link",
      "unknown-skill",
      "invalid-path",
      "changed",
      "read-only",
      "not-text",
      "partly-saved",
      "header-unsafe",
      "draft-changed",
      "draft-mismatch",
      "draft-busy",
    ]),
    /** The header key a `header-unsafe` refusal is about. */
    key: Schema.optional(Schema.String),
    /** For `too-large`: the files that take the most room, biggest first. */
    largest: Schema.optional(
      Schema.Array(Schema.Struct({ path: Schema.String, size: Schema.Number })),
    ),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "invalid-name":
        return "A skill name uses lowercase letters, digits and dashes.";
      case "exists":
        return "The bot already has a skill with this name.";
      case "not-a-skill":
        return "The folder must hold a SKILL.md.";
      case "too-large":
        return "The skill folder is too large to import.";
      case "unsafe-link":
        return "The skill folder contains a symbolic link.";
      case "unknown-skill":
        return "This skill is not in the library.";
      case "invalid-path":
        return "A file name is empty, leaves the skill folder, or is not allowed on Windows.";
      case "changed":
        return "The skill changed on disk since it was opened.";
      case "read-only":
        return "This skill belongs to a plugin and cannot be edited here.";
      case "partly-saved":
        return "Some files were saved and others were not. Reopen the skill to see where it stands.";
      case "header-unsafe":
        return this.key === undefined
          ? "The header of this SKILL.md could not be changed without touching its other keys. Nothing was written."
          : `The key "${this.key}" of this SKILL.md's header stands in the way: it is repeated, uses an anchor, or would change. Nothing was written.`;
      case "not-text":
        return "This SKILL.md is not UTF-8 text, so it cannot be edited here.";
      case "draft-changed":
        return "The bot changed its version since it was read. Read it again.";
      case "draft-mismatch":
        return "This draft is not a version of this skill.";
      case "draft-busy":
        return "The bot is still answering. Keep its version once it is done.";
    }
  }
}

export class BotStorageError extends Schema.TaggedError<BotStorageError>()("BotStorageError", {
  id: Schema.optional(Schema.String),
  operation: Schema.Literals(["list", "read", "write", "delete"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return this.id === undefined
      ? `Could not ${this.operation} the bots folder.`
      : `Could not ${this.operation} bot ${this.id}.`;
  }
}

/** The bot's main chat could not be opened: its thread could not be created or brought back. */
export class BotMainThreadError extends Schema.TaggedError<BotMainThreadError>()(
  "BotMainThreadError",
  { id: Schema.String, reason: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `Could not open the chat of bot ${this.id}: ${this.reason}`;
  }
}

export const BotOpenMainThreadResult = Schema.Struct({ threadId: ThreadId });
export type BotOpenMainThreadResult = typeof BotOpenMainThreadResult.Type;

/** A skill's list of originals, or its sync state, is there but does not read: nothing moves. */
export class SkillSyncRecordsError extends Schema.TaggedError<SkillSyncRecordsError>()(
  "SkillSyncRecordsError",
  { folder: Schema.String },
) {
  override get message(): string {
    return `Yunoo cannot read its list of backups for this skill. Nothing was changed. Its folder: ${this.folder}`;
  }
}

export const BotError = Schema.Union([
  SkillDraftThreadError,
  SkillGithubError,
  BotNotFoundError,
  BotFileInvalidError,
  BotSettingsDecisionError,
  BotPictureRejectedError,
  BotSkillRejectedError,
  BotStorageError,
  SkillSyncRecordsError,
]);
export type BotError = typeof BotError.Type;

export const BotMessageId = TrimmedNonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("BotMessageId"),
);
export type BotMessageId = typeof BotMessageId.Type;
const isBotMessageId = Schema.is(BotMessageId);

export const BotMessageType = Schema.Literals(["question", "handoff", "reply"]);
export type BotMessageType = typeof BotMessageType.Type;

/**
 * `dropped` was never delivered. `held` waits for the owner at an older server, which stopped bots
 * after a few messages; this one never sends it.
 */
export const BotMessageStatus = Schema.Literals([
  "sent",
  "delivered",
  "answered",
  "held",
  "dropped",
]);
export type BotMessageStatus = typeof BotMessageStatus.Type;

/**
 * Why a message was dropped: `loop` past the hourly limit of its chain, `recipient-gone` or
 * `sender-gone` when that bot or its thread no longer exists, `stopped` when the owner had stopped
 * the exchange, `other-space` when one of the two bots moved to another space before it left.
 */
export type BotMessageDropReason =
  | "loop"
  | "recipient-gone"
  | "sender-gone"
  | "stopped"
  | "other-space";

export const BotMessageLinks = Schema.Struct({
  pullRequestUrl: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(2048))),
  projectId: Schema.optionalKey(ProjectId),
  threadId: Schema.optionalKey(ThreadId),
});
export type BotMessageLinks = typeof BotMessageLinks.Type;

/** Mail between two bots. A question or handoff opens a task at the recipient; a reply goes back to the thread that sent what it answers. */
export const BotMessage = Schema.Struct({
  id: BotMessageId,
  type: BotMessageType,
  fromBotId: BotId,
  fromThreadId: ThreadId,
  toBotId: BotId,
  /** The task opened at the recipient, or the thread a reply goes back to; null until a task opens. */
  toThreadId: Schema.NullOr(ThreadId),
  subject: TrimmedNonEmptyString,
  body: Schema.String,
  links: BotMessageLinks,
  inReplyTo: Schema.NullOr(BotMessageId),
  /** The first message of its chain of replies: every message of one exchange shares it. */
  exchangeId: BotMessageId,
  createdAt: IsoDateTime,
  status: BotMessageStatus,
  /** A `BotMessageDropReason`; a plain string, so a client reads one it does not know. */
  dropReason: Schema.optionalKey(Schema.String),
  /** The last sign of life of the task it opened, once the server finds that task gone quiet. */
  silentSince: Schema.optionalKey(IsoDateTime),
  /** The owner told the bot that asked to go on without the answer. A late answer still arrives. */
  continuedWithout: Schema.optionalKey(Schema.Boolean),
  /** On a reply: the owner wrote it, in place of `fromBotId`. Only the server sets it. */
  fromOwner: Schema.optionalKey(Schema.Boolean),
});
export type BotMessage = typeof BotMessage.Type;

/** The first event is the recent messages and every one still waiting; later ones are single messages that were added or changed. */
export const BotMailEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), messages: Schema.Array(BotMessage) }),
  Schema.Struct({ type: Schema.Literal("upserted"), message: BotMessage }),
]);
export type BotMailEvent = typeof BotMailEvent.Type;

export const BOT_MAIL_THREAD_MESSAGE_PREFIX = "bot-mail:";

/** The id of the thread message that carries a bot message to its recipient. */
export const botMailThreadMessageId = (id: BotMessageId) =>
  `${BOT_MAIL_THREAD_MESSAGE_PREFIX}${id}`;

/** The bot message a thread message carries, or null when a person or an agent wrote it. */
export const botMailIdFromThreadMessage = (messageId: string): BotMessageId | null => {
  if (!messageId.startsWith(BOT_MAIL_THREAD_MESSAGE_PREFIX)) return null;
  const id = messageId.slice(BOT_MAIL_THREAD_MESSAGE_PREFIX.length);
  return isBotMessageId(id) ? id : null;
};

/** How the message that tells a bot its question was answered in its place starts its id. */
export const BOT_ANSWERED_IN_PLACE_PREFIX = "answered-in-place:";

/**
 * The line of the turn a bot starts when a person gives it a thread. The server writes it in
 * English; clients match it to show it translated.
 */
export const THREAD_GIVEN_SUMMARY = "Yunoo asked the bot where the work stands";

/** How the id of the message that starts that turn begins. Its text is for the bot alone. */
export const THREAD_GIVEN_MESSAGE_PREFIX = "message:thread-given:";

/** What opens the reply sent for a task that ended before its bot answered, by how it ended. */
export const BOT_TASK_ENDED_WITHOUT_REPLY = {
  completed: "(The task ended without a message.)",
  failed: "(The task failed before it could reply.)",
  cancelled: "(The task was cancelled before it could reply.)",
  interrupted: "(The task was interrupted before it could reply.)",
} as const;

const TASK_ENDED_NOTES: ReadonlyArray<string> = Object.values(BOT_TASK_ENDED_WITHOUT_REPLY);

/** The id of the reply the server sends itself when a task ends: one per message it was opened for. */
export const botMailEndReplyId = (id: BotMessageId) => `${id}-reply`;

/** Whether a reply only says that the task ended, so its bot never answered. */
export const isEndedWithoutReply = (
  reply: Pick<BotMessage, "id" | "inReplyTo" | "body">,
): boolean =>
  reply.inReplyTo !== null &&
  reply.id === botMailEndReplyId(reply.inReplyTo) &&
  TASK_ENDED_NOTES.some((note) => reply.body.startsWith(note));

/**
 * Messages one chain of tasks opened by mail may send in any hour, whatever the bots or threads:
 * past it, bots that loop are refused (owner decision). Nothing about it reaches the owner's inbox.
 */
export const BOT_CHAIN_HOURLY_MESSAGE_LIMIT = 40;

/** The owner's choice on an exchange an older server holds; see `held` in `BotMessageStatus`. */
export const BotExchangeDecisionInput = Schema.Union([
  Schema.Struct({ exchangeId: BotMessageId, decision: Schema.Literals(["continue", "stop"]) }),
  Schema.Struct({
    exchangeId: BotMessageId,
    decision: Schema.Literal("answer"),
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(20_000)),
  }),
]);
export type BotExchangeDecisionInput = typeof BotExchangeDecisionInput.Type;

export class BotExchangeDecisionError extends Schema.TaggedError<BotExchangeDecisionError>()(
  "BotExchangeDecisionError",
  { message: Schema.String },
) {}

/** The longest answer the owner gives in place of a bot, in characters. */
export const BOT_ANSWER_IN_PLACE_MAX_LENGTH = 20_000;

/** The owner's answer to a question between two bots, in place of the bot that was asked. */
export const BotAnswerInPlaceInput = Schema.Struct({
  /** The question. */
  messageId: BotMessageId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_ANSWER_IN_PLACE_MAX_LENGTH)),
});
export type BotAnswerInPlaceInput = typeof BotAnswerInPlaceInput.Type;

export class BotAnswerInPlaceError extends Schema.TaggedError<BotAnswerInPlaceError>()(
  "BotAnswerInPlaceError",
  {
    /**
     * `answered`: another answer came first, the bot's or the owner's own. `closed`: the bot that
     * asked, or its thread, is not there to read one.
     */
    reason: Schema.Literals(["answered", "closed", "failed"]),
    message: Schema.String,
  },
) {}

/** A task that shows no sign of life for this long, with nothing of its own at work, is silent. */
export const BOT_SILENT_AFTER_MINUTES = 10;

/**
 * What the owner does about a silent task. `silentSince` is the silence they saw: when the task has
 * moved since, nothing is done.
 */
export const BotSilentTaskInput = Schema.Union([
  /** Wakes the bot with what it already has; what was asked is not sent again. */
  Schema.Struct({
    action: Schema.Literal("relaunch"),
    messageId: BotMessageId,
    silentSince: IsoDateTime,
  }),
  /** Tells the bot that asked to go on. The silent one is not stopped. */
  Schema.Struct({
    action: Schema.Literal("continue-without"),
    messageId: BotMessageId,
    silentSince: IsoDateTime,
    /** The owner's message to the bot that asked, in their language. */
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  }),
]);
export type BotSilentTaskInput = typeof BotSilentTaskInput.Type;

export class BotSilentTaskError extends Schema.TaggedError<BotSilentTaskError>()(
  "BotSilentTaskError",
  {
    /** `answered`: nothing waits for it any more. `not-silent`: it gave news since. */
    reason: Schema.Literals(["answered", "not-silent", "failed"]),
    message: Schema.String,
  },
) {}
