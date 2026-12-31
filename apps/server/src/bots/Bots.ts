// @effect-diagnostics nodeBuiltinImport:off -- a bot.json's old settings are hashed synchronously.
import * as NodeCrypto from "node:crypto";

import {
  Bot,
  BOT_AVATAR_FILES,
  BOT_MEMORY_MAX_CHARS,
  BOT_PICTURE_MAX_BYTES,
  BOT_SKILL_IMPORT_MAX_BYTES,
  BOT_SKILL_IMPORT_MAX_DEPTH,
  BOT_SKILL_IMPORT_MAX_DIRECTORIES,
  BOT_SKILL_IMPORT_MAX_FILES,
  BotId,
  BotFileInvalidError,
  BotNotFoundError,
  BotPictureRejectedError,
  BotSkillName,
  type BotOldSettings,
  BotSettingsDecisionError,
  BotSettingsNotice,
  BotSkillRejectedError,
  BotStorageError,
  type BotCreateInput,
  type BotCreateSkillInput,
  type BotDetails,
  type BotEvent,
  type BotImportSkillInput,
  BotLayout,
  type BotList,
  type BotReadMemoryInput,
  type BotPicture,
  type BotSetPictureInput,
  type BotSkill,
  type BotSkillOrigin,
  type BotSkillSource,
  type BotUpdateInput,
  type BotShareSkillInput,
  type SkillContent,
  type SkillFile,
  type SkillFiles,
  type SkillSaveInput,
  type SkillSaveResult,
  type SkillDraft,
  type SkillDraftRef,
  type SkillDraftWriteInput,
  type SkillDraftWritten,
  SkillDraftId,
  SkillDraftMerge,
  ProjectId,
  ThreadId as ThreadIdSchema,
  type SkillLibrary,
  type SkillReadInput,
  type SkillLibraryEntry,
  type SkillSetCategoryInput,
  type SkillVersion,
  type BrokenBot,
  type OrchestrationV2AppThread,
  type ThreadId,
  DEFAULT_RUNTIME_MODE,
} from "@yunoo/contracts";
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import * as HostProcess from "@yunoo/shared/HostProcess";
import { splitSkillMarkdown } from "@yunoo/shared/skillMarkdown";
import { botPictureOf, keepBotLook, RANDOM_BOT_ACCESSORIES } from "@yunoo/shared/botLook";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as PubSub from "effect/PubSub";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { parseBase64DataUrl } from "../imageMime.ts";
import { discoverClaudeSkills } from "../provider/Drivers/ClaudeSkills.ts";
import { readSkillFrontmatter, skillCategory, skillMarkdown } from "./botSkills.ts";
import {
  type BotAgent,
  givenSkillFiles,
  planBotSkills,
  type SkillPlan,
} from "@yunoo/shared/skillPlan";
import {
  composeSkillMarkdown,
  editSkillMarkdown,
  skillFileParts,
  withLineEnds,
} from "./skillFolder.ts";
import { pictureFormat } from "./pictureFormat.ts";

const BOT_FILE = "bot.json";
const SOUL_FILE = "SOUL.md";
const MEMORY_FILE = "MEMORY.md";
const TRASH_DIR = ".trash";
// A dot file, so the list of bots skips it like `.trash`.
const LAYOUT_FILE = ".layout.json";
const SKILL_CATEGORIES_FILE = ".skill-categories.json";
const SKILLS_DIR = "skills";
/** Other tools' skill folders under `~`, and under a project, with the section each one gets. */
const HOME_SKILL_ROOTS: ReadonlyArray<readonly [string, BotSkillOrigin]> = [
  [".agents", "agents"],
  [".codex", "codex"],
  [".omp/agent", "omp"],
];
const PROJECT_SKILL_ROOTS: ReadonlyArray<readonly [string, BotSkillOrigin]> = [
  [".claude", "project"],
  [".agents", "project"],
  [".codex", "project"],
  [".omp", "project"],
];
const SKILL_FILE = "SKILL.md";
/** A SKILL.md header is read from this many first bytes; the list never reads a whole file. */
const SKILL_HEADER_BYTES = 16 * 1024;
const SKILL_DESCRIPTION_MAX = 300;
/** The skill page shows this much of a SKILL.md, and lists this many of its files. */
const SKILL_CONTENT_BYTES = 256 * 1024;
const SKILL_FILES_MAX = 200;
/** Folders a share or a save writes aside before renaming them in; left over by a crash only. */
const STAGING_PREFIX = ".yunoo-staging-";
/** In a bot's folder, apart from its `skills/`: no agent loads a draft. */
const DRAFTS_DIR = "skill-drafts";
// Decoding: a draft's own file, written by this service.
const DraftMeta = Schema.Struct({
  request: Schema.String,
  threadId: ThreadIdSchema,
  createdAt: Schema.String,
  trial: Schema.optional(Schema.Struct({ threadId: ThreadIdSchema, projectId: ProjectId })),
  merge: Schema.optional(SkillDraftMerge),
});
type DraftMeta = typeof DraftMeta.Type;
const decodeDraftMeta = Schema.decodeUnknownOption(Schema.fromJsonString(DraftMeta));
const isSkillDraftId = Schema.is(SkillDraftId);
/** What agents read from their working folder as settings, servers or hooks. */
const DRAFT_AGENT_SETTINGS = [
  ".claude",
  ".codex",
  ".agents",
  ".omp",
  ".cursor",
  ".gemini",
  ".mcp.json",
];

const decodeBotJson = Schema.decodeEffect(Schema.fromJsonString(Bot));
const encodeBot = Schema.encodeSync(Bot);

// What limits a bot, and its creation date, kept by the server in its own folder, out of the
// bot's: `bot.json` sits in the folder the bot works in.
const SETTINGS_DIR = "bot-settings";
// Notes how far taking settings from bot.json went: the bots still to take, until there are none.
const IMPORTED_FILE = ".imported-from-bot-json";
const BotSettings = Schema.Struct({
  permissions: Bot.fields.permissions,
  mergesAlone: Schema.Boolean,
  threadsAtOnce: Bot.fields.threadsAtOnce,
  createsBots: Bot.fields.createsBots,
  projects: Bot.fields.projects,
  skills: Bot.fields.skills,
  model: Bot.fields.model,
  effort: Bot.fields.effort,
  createdAt: Bot.fields.createdAt,
});
type BotSettings = typeof BotSettings.Type;
const decodeSettingsJson = Schema.decodeEffect(Schema.fromJsonString(BotSettings));
const encodeSettings = Schema.encodeSync(BotSettings);
const settingsJson = (settings: BotSettings) =>
  `${JSON.stringify(encodeSettings(settings), null, 2)}\n`;
// Each bot still to take, with a hash of the settings its bot.json held when taking them failed:
// one changed since is never taken without the person.
const ImportMarker = Schema.Struct({
  at: Schema.String,
  pending: Schema.Array(Schema.Struct({ id: Schema.String, hash: Schema.String })),
});
const decodeImportMarker = Schema.decodeEffect(Schema.fromJsonString(ImportMarker));
const hashText = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
const importMarkerJson = (marker: typeof ImportMarker.Type) =>
  `${JSON.stringify(marker, null, 2)}\n`;
const shownOf = (settings: BotSettings, hash: string): BotOldSettings => ({
  permissions: settings.permissions,
  mergesAlone: settings.mergesAlone,
  projects: settings.projects,
  skills: settings.skills,
  model: settings.model,
  effort: settings.effort,
  hash,
});
const settingsOf = (bot: Bot): BotSettings => ({
  permissions: bot.permissions,
  mergesAlone: bot.mergesAlone,
  ...(bot.threadsAtOnce === undefined ? {} : { threadsAtOnce: bot.threadsAtOnce }),
  ...(bot.createsBots === undefined ? {} : { createsBots: bot.createsBots }),
  projects: bot.projects,
  skills: bot.skills,
  model: bot.model,
  effort: bot.effort,
  createdAt: bot.createdAt,
});
const withoutNotice = ({ settingsNotice: _notice, oldSettings: _old, ...bot }: Bot): Bot => bot;
/** Newer than the settings files, so a bot.json holding one was never one to take it from. */
const withoutNewerSettings = ({
  threadsAtOnce: _threadsAtOnce,
  createsBots: _createsBots,
  ...bot
}: Bot): Bot => bot;
/** The bot with the server's settings, whatever its bot.json says of them. */
const withSettings = (bot: Bot, settings: BotSettings): Bot => ({
  ...withoutNewerSettings(withoutNotice(bot)),
  ...settings,
});
/**
 * A bot whose settings are missing or do not read, as shown and run until a person sets one:
 * Supervised, no merging alone, no creating bots, no project, no shared skill, the default model.
 * Nothing is saved.
 */
const cautious = (bot: Bot, notice: BotSettingsNotice): Bot => ({
  ...withoutNewerSettings(bot),
  permissions: "approval-required",
  mergesAlone: false,
  projects: [],
  skills: [],
  model: null,
  effort: null,
  settingsNotice: notice,
});
// Fields of an update that only the person sets: changing one shows they saw the notice.
const SETTINGS_FIELDS = [
  "projects",
  "model",
  "effort",
  "permissions",
  "skills",
  "mergesAlone",
  "threadsAtOnce",
  "createsBots",
  "removeProjects",
  "addSkills",
  "removeSkills",
] as const;
const decodeLayoutJson = Schema.decodeUnknownOption(Schema.fromJsonString(BotLayout));
const ChosenCategories = Schema.Record(Schema.String, Schema.String);
const decodeChosenCategories = Schema.decodeUnknownOption(Schema.fromJsonString(ChosenCategories));
const chosenCategoriesJson = (chosen: typeof ChosenCategories.Type) =>
  `${JSON.stringify(chosen, null, 2)}\n`;

const encodeLayout = Schema.encodeSync(BotLayout);
const layoutJson = (layout: BotLayout) => `${JSON.stringify(encodeLayout(layout), null, 2)}\n`;

const EMPTY_LAYOUT: BotLayout = { ungrouped: [], groups: [] };

/** A bot appears once and a group id once: the first place a layout names them wins. */
const normalizeLayout = (layout: BotLayout): BotLayout => {
  const seenBots = new Set<string>();
  const seenGroups = new Set<string>();
  const fresh = (ids: ReadonlyArray<BotId>) =>
    ids.filter((id) => !seenBots.has(id) && seenBots.add(id));
  return {
    ungrouped: fresh(layout.ungrouped),
    groups: layout.groups
      .filter((group) => !seenGroups.has(group.id) && seenGroups.add(group.id))
      .map((group) => ({ ...group, botIds: fresh(group.botIds) })),
  };
};
const isBotId = Schema.is(BotId);
const isSkillName = Schema.is(BotSkillName);

// Windows cannot create a folder with one of these names, whatever the extension. `new` is the
// "New bot" page's route, which would hide the profile at /bots/new.
const RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|new)$/;

const adjustList = <A>(
  list: ReadonlyArray<A>,
  add: ReadonlyArray<A> = [],
  remove: ReadonlyArray<A> = [],
) => [...new Set([...list.filter((item) => !remove.includes(item)), ...add])];

const botIdFromName = (name: string) => {
  const slug =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 48)
      .replace(/^-+|-+$/g, "") || "bot";
  return RESERVED_NAME.test(slug) ? `${slug}-bot` : slug;
};

const decodePicture = Effect.fn("Bots.decodePicture")(function* (dataUrl: string) {
  const parsed = parseBase64DataUrl(dataUrl);
  if (parsed === null) {
    return yield* new BotPictureRejectedError({ reason: "unsupported-format" });
  }
  const bytes = Buffer.from(parsed.base64, "base64");
  if (bytes.byteLength > BOT_PICTURE_MAX_BYTES) {
    return yield* new BotPictureRejectedError({ reason: "too-large" });
  }
  const format = pictureFormat(bytes);
  if (format === undefined) {
    return yield* new BotPictureRejectedError({ reason: "unsupported-format" });
  }
  const file: (typeof BOT_AVATAR_FILES)[number] = `avatar.${format}`;
  return { bytes, file };
});

export class BotMemoryRefusedError extends Schema.TaggedError<BotMemoryRefusedError>()(
  "BotMemoryRefusedError",
  { message: Schema.String },
) {}

/** What a bot may remember: a short topic, the note itself, and optionally the index line's summary. */
export interface BotMemoryNote {
  readonly topic: string;
  readonly content: string;
  readonly summary?: string | undefined;
}

const TOPIC_SLUG_MAX = 48;
const SUMMARY_MAX = 160;
export const BOT_MEMORY_MAX_NOTES = 500;

/** Whether a bot works in a project: only its own, the ones a person gave it. */
export const worksIn = (bot: { readonly projects: ReadonlyArray<string> }, projectId: string) =>
  bot.projects.includes(projectId);
const TRUNCATED_MARK = "\n[truncated]";

const topicSlug = (topic: string) =>
  topic
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, TOPIC_SLUG_MAX)
    .replace(/^-+|-+$/g, "") || "note";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
/** The bytes as text, or undefined when they are not UTF-8: such a file travels as base64. */
const utf8Text = (bytes: Uint8Array): string | undefined => {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return undefined;
  }
};

/** A SKILL.md as read from its folder, with what the library needs beyond `BotSkill`. */
interface FoundSkill extends SkillVersion {
  readonly name: string;
  readonly description: string;
  readonly declaredCategory?: string;
  /** The SKILL.md is there but is not a regular file, or cannot be read. */
  readonly unreadable?: true;
  /**
   * The name and description a bot's sheet shows: a header with a field that is not text reads
   * empty there, so a skill keeps the folder name bots turned it on by.
   */
  readonly sheet: { readonly name: string; readonly description: string };
}

/** What a thread's turns were given: the folders they ran in, and each skill's files by name. */
export interface SkillsGiven {
  readonly folders: ReadonlyArray<string>;
  readonly files: ReadonlyMap<string, ReadonlyArray<string>>;
}

/** What a bot's task needs from its folder. */
export interface BotTask {
  readonly bot: BotDetails;
  readonly soulPath: string;
  readonly skillsDir: string;
  readonly memoryDir: string;
  readonly memoryIndexPath: string;
  /** The contents of `MEMORY.md`, the index of the notes in `memory/`. */
  readonly memoryIndex: string;
  /** The skills in the bot's own `skills/` folder. */
  readonly skills: ReadonlyArray<{ readonly name: string; readonly path: string }>;
  /** Checked skills from `.agents`, `.codex` or `.omp` folders, home or project, that Claude Code does not read. */
  readonly sharedSkills: ReadonlyArray<{ readonly name: string; readonly path: string }>;
}

/** The draft a thread writes or tries; `unknown` when the drafts could not be read. */
export type SkillDraftThread =
  | { readonly role: "draft" | "trial"; readonly draft: SkillDraft }
  | { readonly role: "unknown" };

export class Bots extends Context.Service<
  Bots,
  {
    /** A folder whose `bot.json` does not load is listed in `broken`; the others still list. */
    readonly list: Effect.Effect<BotList, BotStorageError>;
    readonly get: (
      id: BotId,
    ) => Effect.Effect<BotDetails, BotNotFoundError | BotFileInvalidError | BotStorageError>;
    /** `MEMORY.md` reads empty when absent; a note must exist. Nothing outside `memory/` is readable. */
    readonly readMemory: (
      input: BotReadMemoryInput,
    ) => Effect.Effect<string, BotNotFoundError | BotStorageError>;
    /**
     * The skills of the bot's `skills/` folder, of Claude Code, and of the given project folders.
     * Reading is forgiving: a folder that cannot be read lists nothing.
     */
    readonly listSkills: (input: {
      readonly id: BotId;
      readonly projectRoots: ReadonlyArray<string>;
    }) => Effect.Effect<
      ReadonlyArray<BotSkill>,
      BotNotFoundError | BotFileInvalidError | BotStorageError
    >;
    /**
     * Every skill of the machine by name: the bots' own, Claude Code's and its plugins', the other
     * tools' and the given project folders'. A header that does not parse is listed, marked broken.
     */
    readonly skillLibrary: (input: {
      readonly projectRoots: ReadonlyArray<string>;
    }) => Effect.Effect<SkillLibrary, BotStorageError>;
    /** A SKILL.md the library lists, its first 256 KiB, and the files of its folder. */
    readonly readSkill: (
      input: SkillReadInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillContent, BotSkillRejectedError | BotStorageError>;
    /**
     * Moves `skills/<name>` of the bot to `~/.agents/skills/<name>`, where every bot can be given
     * it, and keeps it on for the bot.
     */
    readonly shareSkill: (
      input: BotShareSkillInput,
    ) => Effect.Effect<
      void,
      | BotNotFoundError
      | BotFileInvalidError
      | BotSettingsDecisionError
      | BotSkillRejectedError
      | BotStorageError
    >;
    /** The files of a skill folder the library lists, for the editor, with its SKILL.md split. */
    readonly readSkillFiles: (
      input: SkillReadInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillFiles, BotSkillRejectedError | BotStorageError>;
    /**
     * Writes a skill folder whole: a new one in `~/.agents/skills`, turned on for its bots, or an
     * edited one in place, refused when it changed since its token unless the token is null.
     */
    readonly saveSkill: (
      input: SkillSaveInput & {
        readonly projectRoots: ReadonlyArray<string>;
        /**
         * Every file written as given, SKILL.md and its header included, to the byte: a skill
         * installed from a reviewed commit. Never set from a client.
         */
        readonly verbatim?: boolean;
      },
    ) => Effect.Effect<
      SkillSaveResult,
      | BotNotFoundError
      | BotFileInvalidError
      | BotSettingsDecisionError
      | BotSkillRejectedError
      | BotStorageError
    >;
    readonly setSkillCategory: (
      input: SkillSetCategoryInput,
    ) => Effect.Effect<void, BotStorageError>;
    /** Tells the library's readers it may read differently: files changed under it. */
    readonly notifyLibraryChanged: Effect.Effect<void>;
    /** Every bot's skill drafts, newest first. */
    readonly skillDrafts: Effect.Effect<ReadonlyArray<SkillDraft>, BotStorageError>;
    readonly skillDraft: (
      ref: SkillDraftRef,
    ) => Effect.Effect<
      SkillDraft,
      BotNotFoundError | BotFileInvalidError | BotSkillRejectedError | BotStorageError
    >;
    /** An empty draft folder in the bot's, and what it was started from. */
    readonly createSkillDraft: (
      input: SkillDraftRef & {
        readonly request: string;
        readonly threadId: ThreadId;
        readonly merge?: SkillDraftMerge;
      },
    ) => Effect.Effect<
      { readonly draft: SkillDraft; readonly folder: string },
      BotNotFoundError | BotFileInvalidError | BotStorageError
    >;
    readonly setSkillDraftTrial: (
      ref: SkillDraftRef,
      trial: { readonly threadId: ThreadId; readonly projectId: ProjectId } | null,
    ) => Effect.Effect<
      SkillDraft,
      BotNotFoundError | BotFileInvalidError | BotSkillRejectedError | BotStorageError
    >;
    /** The draft's `SKILL.md`, as a trial reads it. */
    readonly skillDraftFile: (ref: SkillDraftRef) => Effect.Effect<string>;
    readonly readSkillDraft: (
      ref: SkillDraftRef,
    ) => Effect.Effect<
      SkillFiles,
      BotNotFoundError | BotFileInvalidError | BotSkillRejectedError | BotStorageError
    >;
    readonly writeSkillDraft: (
      input: SkillDraftWriteInput,
    ) => Effect.Effect<
      SkillDraftWritten,
      BotNotFoundError | BotFileInvalidError | BotSkillRejectedError | BotStorageError
    >;
    readonly removeSkillDraft: (ref: SkillDraftRef) => Effect.Effect<void, BotStorageError>;
    /**
     * Before each run of a draft's writing thread: takes away the agent settings a bot could leave
     * in the draft folder (`.claude`, `.codex`, `.mcp.json`…), which its agent would load there.
     */
    readonly clearDraftAgentSettings: (ref: SkillDraftRef) => Effect.Effect<void>;
    /**
     * The draft a thread writes or tries, read from the drafts themselves rather than from its id;
     * a thread opened under one (its root) counts as it.
     */
    readonly skillDraftThread: (thread: {
      readonly id: ThreadId;
      readonly rootThreadId: ThreadId;
      readonly botId: BotId | undefined;
    }) => Effect.Effect<SkillDraftThread | null>;
    /** Writes `skills/<name>/SKILL.md` and turns the skill on. */
    readonly createSkill: (
      input: BotCreateSkillInput,
    ) => Effect.Effect<
      BotSkill,
      | BotNotFoundError
      | BotFileInvalidError
      | BotSettingsDecisionError
      | BotSkillRejectedError
      | BotStorageError
    >;
    /** Copies a skill folder into `skills/` and turns it on. Symbolic links and big folders are refused. */
    readonly importSkill: (
      input: BotImportSkillInput,
    ) => Effect.Effect<
      BotSkill,
      | BotNotFoundError
      | BotFileInvalidError
      | BotSettingsDecisionError
      | BotSkillRejectedError
      | BotStorageError
    >;
    /**
     * Writes `memory/<date>-<topic>.md` and puts its line at the top of `MEMORY.md`. A topic
     * already noted today updates its file and line. Nothing outside `memory/` is touched.
     */
    readonly remember: (
      id: BotId,
      note: BotMemoryNote,
    ) => Effect.Effect<
      { readonly file: string },
      BotNotFoundError | BotFileInvalidError | BotMemoryRefusedError | BotStorageError
    >;
    /**
     * `place` puts the bot in its space, before anything sees the bot; when it fails, there is no
     * bot. No bot changes while it runs. Clients create one through `Spaces.createBot`, which gives
     * it. With `isUsed`, the bot gets an id no bot ever had: none in the trash, none it knows.
     */
    readonly create: <E = never>(
      input: BotCreateInput,
      place?: (bot: Bot) => Effect.Effect<void, BotStorageError | E>,
      isUsed?: (id: string) => Effect.Effect<boolean, BotStorageError>,
    ) => Effect.Effect<Bot, BotStorageError | E>;
    readonly update: (
      input: BotUpdateInput,
    ) => Effect.Effect<
      Bot,
      BotNotFoundError | BotFileInvalidError | BotSettingsDecisionError | BotStorageError
    >;
    /** Names the bot's main chat; only the server sets it, when it creates that thread. */
    readonly setMainThread: (
      id: BotId,
      threadId: ThreadId,
    ) => Effect.Effect<Bot, BotNotFoundError | BotFileInvalidError | BotStorageError>;
    readonly setPicture: (
      input: BotSetPictureInput,
    ) => Effect.Effect<
      Bot,
      BotNotFoundError | BotFileInvalidError | BotPictureRejectedError | BotStorageError
    >;
    /** `projectRoots` are the folders of the bot's projects, where checked shared skills are looked up too. */
    readonly task: (
      id: BotId,
      projectRoots?: ReadonlyArray<string>,
    ) => Effect.Effect<BotTask, BotNotFoundError | BotFileInvalidError | BotStorageError>;
    /**
     * Which version of each of its skills a bot's thread gets on `agent`, in a thread working in
     * `projectRoot`, and what that takes beyond what the agent loads itself.
     */
    readonly skillPlan: (input: {
      readonly id: BotId;
      readonly agent: BotAgent;
      readonly projectRoot: string | null;
      /** The bot's projects: a skill only one of them holds still reaches every thread. */
      readonly projectRoots: ReadonlyArray<string>;
      /** The thread runs under the bots' account, whose agent finds none of the home's skills. */
      readonly homeClosed?: boolean;
      /** The thread asking: a draft's trial gets the draft over every version of its name. */
      readonly threadId?: ThreadId;
      /** The thread that gets them for a turn: `skillsGiven` says it since. */
      readonly givenTo?: ThreadId;
    }) => Effect.Effect<SkillPlan, BotNotFoundError | BotFileInvalidError | BotStorageError>;
    /** Notes a turn of the thread that no plan chose versions for: any may be the bot's. */
    readonly noteUnplanned: (threadId: ThreadId) => Effect.Effect<void>;
    /**
     * What every turn of a thread was given; undefined when one is not known, such as those
     * before this server started.
     */
    readonly skillsGiven: (
      thread: Pick<OrchestrationV2AppThread, "id" | "createdAt">,
    ) => Effect.Effect<SkillsGiven | undefined>;
    readonly forgetSkillsGiven: (threadId: ThreadId) => Effect.Effect<void>;
    /**
     * The files of the versions `skillPlan` gives, by skill: each path one can be opened at, links
     * included, and from `~` for those of the home folder.
     */
    readonly givenSkillFiles: (input: {
      readonly id: BotId;
      readonly agent: BotAgent;
      readonly projectRoot: string | null;
      readonly projectRoots: ReadonlyArray<string>;
    }) => Effect.Effect<
      ReadonlyMap<string, ReadonlyArray<string>>,
      BotNotFoundError | BotFileInvalidError | BotStorageError
    >;
    /** Moves the folder to `.trash/<id>-<date>`; nothing is erased. */
    readonly remove: (id: BotId) => Effect.Effect<void, BotNotFoundError | BotStorageError>;
    /** The whole list first, then each change. */
    readonly events: Stream.Stream<BotEvent, BotStorageError>;
    /** The owner's order and groups; empty until they set one. */
    readonly layout: Effect.Effect<BotLayout, BotStorageError>;
    /** Replaces the layout. ponytail: last write wins, merge per change if two owners ever clash. */
    readonly setLayout: (layout: BotLayout) => Effect.Effect<BotLayout, BotStorageError>;
    /** The current layout first, then each one that replaces it. */
    readonly layoutEvents: Stream.Stream<BotLayout, BotStorageError>;
    /** A count that moves each time the skill library may read differently, from 0. */
    readonly skillLibraryChanges: Stream.Stream<number>;
  }
>()("yunoo/bots/Bots") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { botsDir, stateDir } = yield* ServerConfig.ServerConfig;
  const settingsDir = path.join(stateDir, SETTINGS_DIR);
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;
  // ponytail: one lock for every bot write; per-bot locks if writes ever contend.
  const writeLock = yield* Semaphore.make(1);
  const changes = yield* PubSub.unbounded<BotEvent>();
  const layoutChanges = yield* PubSub.unbounded<BotLayout>();
  // Any change a skill library would show: a bot changed, a category chosen, a skill shared.
  const libraryChanges = yield* PubSub.unbounded<void>();
  // Each change moves the version, so the next read of the library reads the disk again.
  let libraryVersion = 0;
  const libraryChanged = Effect.suspend(() => {
    libraryVersion += 1;
    return PubSub.publish(libraryChanges, undefined);
  }).pipe(Effect.asVoid);

  const botDir = (id: string) => path.join(botsDir, id);
  const storageError =
    (operation: BotStorageError["operation"], id?: string) =>
    (cause: PlatformError.PlatformError) =>
      new BotStorageError({ operation, cause, ...(id === undefined ? {} : { id }) });
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const writeAtomically = (id: BotId, file: string, contents: string) =>
    writeFileStringAtomically({ filePath: path.join(botDir(id), file), contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(storageError("write", id)),
    );

  const settingsPath = (id: string) => path.join(settingsDir, `${id}.json`);
  const writeSettingsFile = (id: string, settings: BotSettings) =>
    writeFileStringAtomically({
      filePath: settingsPath(id),
      contents: settingsJson(settings),
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
    );
  const writeSettings = (id: string, settings: BotSettings) =>
    writeSettingsFile(id, settings).pipe(Effect.mapError(storageError("write", id)));
  const markerPath = path.join(settingsDir, IMPORTED_FILE);
  const writeMarker = Effect.fn("Bots.writeMarker")(
    function* (pending: ReadonlyMap<string, string>) {
      return yield* writeFileStringAtomically({
        filePath: markerPath,
        contents: importMarkerJson({
          at: yield* nowIso,
          pending: [...pending].map(([id, hash]) => ({ id, hash })),
        }),
      });
    },
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.provideService(HostProcess.Platform, platform),
  );
  const writeSettingsRaw = (id: string, contents: string) =>
    writeFileStringAtomically({ filePath: settingsPath(id), contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
    );

  const stamp = (at: string) => at.replace(/[:.]/g, "-");
  // The bots whose settings are still to take from bot.json, as the marker says, with their hash.
  let pending = new Map<string, string>();
  /** The settings a bot.json holds, and a hash of them, or of the file when it does not read. */
  const oldSettingsOf = (raw: string) =>
    decodeBotJson(raw).pipe(
      Effect.map((bot) => {
        const settings = settingsOf(withoutNewerSettings(bot));
        return { settings: Option.some(settings), hash: hashText(settingsJson(settings)) };
      }),
      Effect.orElseSucceed(() => ({
        settings: Option.none<BotSettings>(),
        hash: hashText(`file:${raw}`),
      })),
    );
  const readOldSettings = (id: string) =>
    fs.readFileString(path.join(botDir(id), BOT_FILE)).pipe(
      Effect.flatMap(oldSettingsOf),
      Effect.orElseSucceed(() => ({ settings: Option.none<BotSettings>(), hash: "unreadable" })),
    );
  const savePending = (next: Map<string, string>) =>
    Effect.suspend(() => {
      pending = next;
      return writeMarker(next);
    }).pipe(Effect.ignoreCause({ log: true }));
  /**
   * A pending bot's old settings, when the person sets it up: taken when its bot.json holds the
   * same as when taking them failed, or when the person asks for them.
   */
  const takeOld = Effect.fn("Bots.takeOld")(function* (bot: Bot, asked: string | undefined) {
    const recorded = pending.get(bot.id);
    if (bot.settingsNotice === undefined || recorded === undefined) return Option.none<Bot>();
    const old = yield* readOldSettings(bot.id);
    if (Option.isNone(old.settings)) return Option.none<Bot>();
    // Taken unasked only as they were when taking them failed; asked, only as they were shown,
    // by the hash of every setting, creation date included.
    const allowed = old.hash === (asked ?? recorded);
    return allowed ? Option.some(withSettings(bot, old.settings.value)) : Option.none<Bot>();
  });
  const settled = (id: string) =>
    pending.has(id)
      ? savePending(new Map([...pending].filter(([pendingId]) => pendingId !== id)))
      : Effect.void;
  const loggedDamaged = new Set<string>();
  /** The bot's settings, or why there are none. Reading never writes. */
  const readSettings = Effect.fn("Bots.readSettings")(function* (id: BotId) {
    const raw = yield* fs.readFileString(settingsPath(id)).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeedNone
            : Effect.fail(storageError("read", id)(error)),
      }),
    );
    if (Option.isNone(raw)) return "missing" as const;
    const decoded = yield* decodeSettingsJson(raw.value).pipe(Effect.option);
    if (Option.isSome(decoded)) return decoded.value;
    if (!loggedDamaged.has(id)) {
      loggedDamaged.add(id);
      yield* Effect.logWarning("a bot's settings file does not read; it runs on cautious ones", {
        id,
        file: settingsPath(id),
      });
    }
    return "damaged" as const;
  });

  const readBot = Effect.fn("Bots.readBot")(function* (id: BotId) {
    const raw = yield* fs.readFileString(path.join(botDir(id), BOT_FILE)).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag !== "NotFound"
            ? Effect.fail(storageError("read", id)(error))
            : fs.exists(botDir(id)).pipe(
                Effect.mapError(storageError("read", id)),
                Effect.flatMap((exists) =>
                  Effect.fail(
                    exists
                      ? new BotFileInvalidError({ id, cause: error })
                      : new BotNotFoundError({ id }),
                  ),
                ),
              ),
      }),
    );
    const bot = yield* decodeBotJson(raw).pipe(
      Effect.catchTags({
        SchemaError: (cause) => Effect.fail(new BotFileInvalidError({ id, cause })),
      }),
    );
    // The folder name is the id, so a copied folder is a new bot rather than a twin.
    const settings = yield* readSettings(id);
    if (typeof settings !== "string") return withSettings({ ...bot, id }, settings);
    const recorded = pending.get(id);
    const old = yield* oldSettingsOf(raw);
    if (settings === "missing" && recorded !== undefined && old.hash !== recorded) {
      return {
        ...cautious({ ...bot, id }, "changed"),
        ...(Option.isSome(old.settings)
          ? { oldSettings: shownOf(old.settings.value, old.hash) }
          : {}),
      };
    }
    return cautious({ ...bot, id }, settings);
  });

  // bot.json keeps the settings too, for an older version of yunoo; this one never reads them.
  const botJson = ({ settingsNotice: _notice, oldSettings: _old, ...bot }: Bot) =>
    `${JSON.stringify(encodeBot(bot), null, 2)}\n`;
  /**
   * Writes the bot. With `settings`, its settings file first, then bot.json, and the settings go
   * back as they were when bot.json fails. Without, only bot.json: a bot without settings keeps
   * the ones its bot.json holds, which taking them may still need.
   */
  const writeBot = Effect.fn("Bots.writeBot")(function* (bot: Bot, settings: boolean) {
    if (!settings) {
      if (bot.settingsNotice === undefined) {
        return yield* writeAtomically(bot.id, BOT_FILE, botJson(bot));
      }
      const onDisk = yield* fs
        .readFileString(path.join(botDir(bot.id), BOT_FILE))
        .pipe(Effect.flatMap(decodeBotJson), Effect.option);
      const kept: Bot = Option.isNone(onDisk)
        ? bot
        : {
            ...onDisk.value,
            id: bot.id,
            name: bot.name,
            role: bot.role,
            picture: bot.picture,
            updatedAt: bot.updatedAt,
            ...(bot.mainThreadId === undefined ? {} : { mainThreadId: bot.mainThreadId }),
          };
      return yield* writeAtomically(bot.id, BOT_FILE, botJson(kept));
    }
    const file = settingsPath(bot.id);
    const previous = yield* fs.readFileString(file).pipe(Effect.option);
    // A damaged file is kept beside the new one.
    const damaged =
      Option.isSome(previous) &&
      Option.isNone(yield* decodeSettingsJson(previous.value).pipe(Effect.option));
    if (Option.isSome(previous) && damaged) {
      yield* fs
        .writeFileString(`${file}.damaged-${stamp(yield* nowIso)}`, previous.value)
        .pipe(Effect.mapError(storageError("write", bot.id)));
    }
    yield* writeSettings(bot.id, settingsOf(bot));
    yield* writeAtomically(bot.id, BOT_FILE, botJson(bot)).pipe(
      Effect.tapError(() =>
        (Option.isSome(previous)
          ? writeSettingsRaw(bot.id, previous.value)
          : fs.remove(file, { force: true })
        ).pipe(Effect.ignore),
      ),
    );
  });
  /** A bot a person sets up: its settings are saved, and one without starts a new life. */
  const asSaved = (bot: Bot, now: string): Bot =>
    bot.settingsNotice === undefined ? bot : { ...withoutNotice(bot), createdAt: now };

  const publish = (event: BotEvent) => PubSub.publish(changes, event).pipe(Effect.asVoid);
  const locked = writeLock.withPermits(1);

  const list: Bots["Service"]["list"] = Effect.gen(function* () {
    const entries = yield* fs.readDirectory(botsDir).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed<ReadonlyArray<string>>([])
            : Effect.fail(storageError("list")(error)),
      }),
    );
    const bots: Array<Bot> = [];
    const broken: Array<BrokenBot> = [];
    for (const entry of entries.toSorted()) {
      if (entry.startsWith(".")) continue;
      const info = yield* fs.stat(botDir(entry)).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "Directory") continue;
      if (!isBotId(entry)) {
        broken.push({ id: entry });
        continue;
      }
      yield* readBot(entry).pipe(
        Effect.match({
          onSuccess: (bot) => void bots.push(bot),
          onFailure: () => void broken.push({ id: entry }),
        }),
      );
    }
    return { bots, broken };
  }).pipe(Effect.withSpan("Bots.list"));

  const readOptional = (id: BotId, file: string) =>
    fs.readFileString(path.join(botDir(id), file)).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed("")
            : Effect.fail(storageError("read", id)(error)),
      }),
    );

  const get: Bots["Service"]["get"] = Effect.fn("Bots.get")(function* (id) {
    const bot = yield* readBot(id);
    const instructions = yield* readOptional(id, SOUL_FILE);
    return { ...bot, instructions, folder: botDir(id) };
  });

  const readMemory: Bots["Service"]["readMemory"] = Effect.fn("Bots.readMemory")(function* ({
    id,
    path: file,
  }) {
    const realDir = yield* fs.realPath(botDir(id)).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          Effect.fail(
            error.reason._tag === "NotFound"
              ? new BotNotFoundError({ id })
              : storageError("read", id)(error),
          ),
      }),
    );
    const isIndex = file === "MEMORY.md";
    const resolved = yield* fs.realPath(path.join(realDir, file)).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          isIndex && error.reason._tag === "NotFound"
            ? Effect.succeed(null)
            : Effect.fail(storageError("read", id)(error)),
      }),
    );
    if (resolved === null) return "";
    // A symlink must not lead out of the bot's own memory.
    const inside = isIndex
      ? resolved === path.join(realDir, file)
      : resolved.startsWith(path.join(realDir, "memory") + path.sep);
    if (!inside) return yield* new BotNotFoundError({ id });
    const info = yield* fs.stat(resolved).pipe(Effect.mapError(storageError("read", id)));
    if (info.type !== "File") return yield* new BotNotFoundError({ id });
    // Four bytes cover any character, and one more tells a file that goes on from one that ends here.
    const limit = BOT_MEMORY_MAX_CHARS * 4;
    const bytes = yield* Effect.scoped(
      Effect.flatMap(fs.open(resolved), (handle) => handle.readAlloc(limit + 1)),
    ).pipe(Effect.mapError(storageError("read", id)));
    const raw = Option.getOrElse(bytes, () => new Uint8Array());
    const text = new TextDecoder().decode(raw.subarray(0, limit));
    return raw.byteLength > limit || text.length > BOT_MEMORY_MAX_CHARS
      ? `${text.slice(0, BOT_MEMORY_MAX_CHARS)}${TRUNCATED_MARK}`
      : text;
  });

  const remember: Bots["Service"]["remember"] = Effect.fn("Bots.remember")(function* (id, note) {
    return yield* locked(
      Effect.gen(function* () {
        yield* readBot(id);
        const date = DateTime.formatIsoDate(
          yield* DateTime.nowInCurrentZone.pipe(Effect.provide(DateTime.layerCurrentZoneLocal)),
        );
        const name = `${date}-${topicSlug(note.topic)}.md`;
        const dir = botDir(id);
        const memoryDir = path.join(dir, "memory");
        yield* fs.makeDirectory(memoryDir, { recursive: true });
        // Both files are written through `writeFileStringAtomically`, which follows a symlink, so
        // each must already sit where it says before anything is written.
        const realDir = yield* fs.realPath(dir);
        const assertPlain = (file: string, expected: string) =>
          fs.realPath(file).pipe(
            Effect.flatMap((real) =>
              real === path.join(realDir, expected)
                ? Effect.void
                : Effect.fail(
                    new BotMemoryRefusedError({
                      message: `${expected} is outside the bot's memory.`,
                    }),
                  ),
            ),
            Effect.catchTags({
              PlatformError: (error) =>
                error.reason._tag === "NotFound" ? Effect.void : Effect.fail(error),
            }),
          );
        yield* assertPlain(memoryDir, "memory");
        yield* assertPlain(path.join(memoryDir, name), path.join("memory", name));
        yield* assertPlain(path.join(dir, MEMORY_FILE), MEMORY_FILE);
        const notes = yield* fs.readDirectory(memoryDir);
        if (notes.length >= BOT_MEMORY_MAX_NOTES && !notes.includes(name)) {
          return yield* new BotMemoryRefusedError({
            message: `The memory already holds ${BOT_MEMORY_MAX_NOTES} notes. Update an existing note instead of adding a new one.`,
          });
        }
        const title = oneLine(note.topic).replace(/[[\]]/g, "");
        const summary = oneLine(note.summary ?? note.content).slice(0, SUMMARY_MAX);
        const line = `- ${date} [${title}](memory/${name}) : ${summary}`;
        const index = yield* readOptional(id, MEMORY_FILE);
        const others = index
          .split("\n")
          .filter((existing) => existing !== "" && !existing.includes(`](memory/${name})`));
        yield* writeAtomically(id, path.join("memory", name), note.content);
        yield* writeAtomically(id, MEMORY_FILE, `${[line, ...others].join("\n")}\n`);
        return { file: `memory/${name}` };
      }).pipe(
        Effect.catchTags({
          PlatformError: (error) => Effect.fail(storageError("write", id)(error)),
        }),
      ),
    );
  });

  /**
   * Up to `bytes` first bytes of a regular file as text, read until there are enough or the file
   * ends: one read may return less, as on a network disk. `full` says the limit was reached.
   */
  const readStart = (file: string, bytes: number) =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fs.open(file);
        const chunks: Array<Uint8Array> = [];
        let total = 0;
        while (total < bytes) {
          const chunk = yield* handle.readAlloc(bytes - total);
          if (Option.isNone(chunk) || chunk.value.length === 0) break;
          chunks.push(chunk.value);
          total += chunk.value.length;
        }
        return Option.some({
          text: new TextDecoder().decode(Buffer.concat(chunks)),
          full: total >= bytes,
        });
      }),
    ).pipe(Effect.orElseSucceed(() => Option.none<{ text: string; full: boolean }>()));

  const scanSkills = Effect.fn("Bots.scanSkills")(function* (
    dir: string,
    source: BotSkillSource,
    origin: BotSkillOrigin,
    botId?: BotId,
  ) {
    const entries = yield* fs
      .readDirectory(dir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const found = yield* Effect.forEach(
      entries.filter((entry) => !entry.startsWith(".")).toSorted(),
      (entry) =>
        Effect.gen(function* () {
          const file = path.join(dir, entry, SKILL_FILE);
          // Stat first: opening a named pipe would wait for a writer forever.
          const info = yield* fs.stat(file).pipe(Effect.option);
          if (Option.isNone(info)) return Option.none<FoundSkill>();
          const base = {
            path: file,
            source,
            origin,
            ...(botId === undefined ? {} : { botId }),
          };
          const read =
            info.value.type === "File"
              ? yield* readStart(file, SKILL_HEADER_BYTES)
              : Option.none<{ text: string; full: boolean }>();
          if (Option.isNone(read)) {
            return Option.some<FoundSkill>({
              ...base,
              name: entry,
              description: "",
              broken: "unreadable",
              unreadable: true,
              sheet: { name: entry, description: "" },
            });
          }
          const header = readSkillFrontmatter(read.value.text);
          const declared = header.name?.trim() ?? "";
          const name = source === "bot" || declared === "" ? entry : declared;
          const description = header.description?.trim() ?? "";
          // A bot's sheet reads the header as before: strictly, all fields text or nothing.
          const sheet =
            header.mixed || header.repaired
              ? { name: entry, description: "" }
              : { name, description };
          // The library reads no header through a link out of the skill folder; the sheet as before.
          if (!(yield* (yield* insideOf(path.join(dir, entry)))(file))) {
            return Option.some<FoundSkill>({
              ...base,
              name: entry,
              description: "",
              broken: "unreadable",
              sheet,
            });
          }
          return Option.some<FoundSkill>({
            ...base,
            name,
            description,
            sheet,
            // A header still open where the read stopped is longer than the list reads.
            ...(header.broken === undefined
              ? {}
              : {
                  broken: header.broken === "unclosed" && read.value.full ? "too-large" : "header",
                }),
            ...(header.category === undefined ? {} : { declaredCategory: header.category }),
          });
        }),
      { concurrency: 16 },
    );
    return found.flatMap((skill) => Option.toArray(skill));
  });

  const toBotSkill = ({ sheet, path, source, origin }: FoundSkill): BotSkill => ({
    ...sheet,
    path,
    source,
    origin,
  });

  const listSkills: Bots["Service"]["listSkills"] = Effect.fn("Bots.listSkills")(function* ({
    id,
    projectRoots,
  }) {
    yield* readBot(id);
    const found = [
      ...(yield* scanSkills(path.join(botDir(id), SKILLS_DIR), "bot", "bot")),
      ...(yield* homeSkills),
      ...(yield* projectSkills(projectRoots, PROJECT_SKILL_ROOTS)),
    ];
    // Skills are switched on by name, so a name listed in several folders shows once.
    const seen = new Set<string>();
    return found
      .filter(
        (skill) => !skill.unreadable && !seen.has(skill.sheet.name) && seen.add(skill.sheet.name),
      )
      .map(toBotSkill);
  });

  const projectSkills = (
    projectRoots: ReadonlyArray<string>,
    roots: ReadonlyArray<readonly [string, BotSkillOrigin]>,
  ) =>
    Effect.forEach(projectRoots, (root) =>
      Effect.forEach(roots, ([dir, origin]) =>
        scanSkills(path.join(root, dir, SKILLS_DIR), "project", origin),
      ),
    ).pipe(Effect.map((found) => found.flat(2)));

  const claudeConfigDir = () => {
    const configured = environment.CLAUDE_CONFIG_DIR?.trim() ?? "";
    return configured === "" ? path.join(home, ".claude") : configured;
  };

  /** The skills of enabled Claude Code plugins, named `<plugin>:<skill>` as Claude Code names them. */
  const pluginSkills = discoverClaudeSkills(
    { homePath: claudeConfigDir() },
    undefined,
    environment,
  ).pipe(
    Effect.map((skills) =>
      skills
        .filter((skill) => skill.name.includes(":"))
        .map((skill): FoundSkill => {
          const description = skill.description ?? "";
          return {
            name: skill.name,
            description,
            path: skill.path,
            source: "claude",
            origin: "plugin",
            sheet: { name: skill.name, description },
          };
        }),
    ),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.provideService(HostProcess.Platform, platform),
    Effect.provideService(HostProcess.HomeDirectory, home),
  );

  /** `~/.claude` first, then the folders of the other tools. */
  const homeSkills = Effect.gen(function* () {
    return [
      ...(yield* scanSkills(path.join(claudeConfigDir(), SKILLS_DIR), "claude", "claude")),
      ...(yield* Effect.forEach(HOME_SKILL_ROOTS, ([dir, origin]) =>
        scanSkills(path.join(home, dir, SKILLS_DIR), "claude", origin),
      )).flat(),
    ];
  });

  // A missing or unreadable file reads as no choice.
  const chosenCategories = fs.readFileString(path.join(botsDir, SKILL_CATEGORIES_FILE)).pipe(
    Effect.map((raw) =>
      Option.getOrElse(decodeChosenCategories(raw), (): typeof ChosenCategories.Type => ({})),
    ),
    Effect.orElseSucceed((): typeof ChosenCategories.Type => ({})),
  );

  // One read of the library at a time: a caller that waits gets the read just made, and a read
  // stays good while nothing changed and for a few seconds, for what changes on disk unsaid.
  const libraryLock = yield* Semaphore.make(1);
  let lastLibrary:
    | {
        readonly key: string;
        readonly version: number;
        readonly at: number;
        readonly value: SkillLibrary;
      }
    | undefined;
  const LIBRARY_FRESH_MS = 3000;
  const skillLibrary: Bots["Service"]["skillLibrary"] = Effect.fn("Bots.skillLibrary")(function* ({
    projectRoots,
  }) {
    const key = projectRoots.join("\n");
    const fresh = (now: number) =>
      lastLibrary !== undefined &&
      lastLibrary.key === key &&
      lastLibrary.version === libraryVersion &&
      now - lastLibrary.at < LIBRARY_FRESH_MS
        ? lastLibrary.value
        : undefined;
    return yield* libraryLock.withPermits(1)(
      Effect.gen(function* () {
        const cached = fresh(yield* Clock.currentTimeMillis);
        if (cached !== undefined) return cached;
        const version = libraryVersion;
        const value = yield* readLibrary(projectRoots);
        lastLibrary = { key, version, at: yield* Clock.currentTimeMillis, value };
        return value;
      }),
    );
  });

  const readLibrary = Effect.fn("Bots.readLibrary")(function* (
    projectRoots: ReadonlyArray<string>,
  ) {
    const { bots } = yield* list;
    const [own, machine, plugins, projects, chosen] = yield* Effect.all(
      [
        Effect.forEach(
          bots,
          (bot) => scanSkills(path.join(botDir(bot.id), SKILLS_DIR), "bot", "bot", bot.id),
          { concurrency: 8 },
        ),
        homeSkills,
        pluginSkills,
        projectSkills(projectRoots, PROJECT_SKILL_ROOTS),
        chosenCategories,
      ],
      { concurrency: "unbounded" },
    );
    const byName = new Map<string, Array<FoundSkill>>();
    const [home, others] = [
      machine.filter((skill) => skill.origin === "claude"),
      machine.filter((skill) => skill.origin !== "claude"),
    ];
    // Every path stays, with the file it leads to: where a version is found decides who gets it,
    // its real path tells two finds of one file apart from two files.
    for (const skill of [...own.flat(), ...home, ...plugins, ...others, ...projects]) {
      const realPath = yield* fs.realPath(skill.path).pipe(Effect.orElseSucceed(() => skill.path));
      byName.set(skill.name, [...(byName.get(skill.name) ?? []), { ...skill, realPath }]);
    }
    // A name a bot has on that no folder holds any more: listed with no version, so it can be taken off.
    const missing = bots
      .flatMap((bot) => bot.skills)
      .filter((name, index, names) => !byName.has(name) && names.indexOf(name) === index)
      .map((name): SkillLibraryEntry => ({
        name,
        description: "",
        category: "other",
        versions: [],
        botIds: bots.filter((bot) => bot.skills.includes(name)).map((bot) => bot.id),
      }));
    const entries = [...byName].map(([name, found]): SkillLibraryEntry => {
      const first = found.find((skill) => !skill.broken) ?? found[0]!;
      const owners = found.flatMap((skill) => (skill.botId === undefined ? [] : [skill.botId]));
      // The library sends one line per version; a bot's sheet keeps the whole text.
      const cut = (text: string) => text.slice(0, SKILL_DESCRIPTION_MAX);
      const description = cut(first.description);
      return {
        name,
        description,
        category: skillCategory({
          name,
          description,
          chosen: chosen[name],
          declared: found.find((skill) => skill.declaredCategory !== undefined)?.declaredCategory,
        }),
        versions: found.map(
          ({
            name: _name,
            declaredCategory: _category,
            unreadable: _unreadable,
            sheet: _sheet,
            description: own,
            ...version
          }) => (cut(own) === description ? version : { ...version, description: cut(own) }),
        ),
        botIds: bots
          .filter((bot) => owners.includes(bot.id) || bot.skills.includes(name))
          .map((bot) => bot.id),
      };
    });
    return [...entries, ...missing];
  });

  /**
   * Whether a path's real place is inside a skill folder's real place. A SKILL.md or a file that
   * leads out is not read; a folder that is itself a link, as from ~/.claude/skills to
   * ~/.agents/skills, compares its real paths and reads as usual.
   */
  const insideOf = Effect.fn("Bots.insideOf")(function* (dir: string) {
    const realDir = yield* fs.realPath(dir).pipe(Effect.option);
    return (entry: string) =>
      Effect.map(fs.realPath(entry).pipe(Effect.option), (real) => {
        if (Option.isNone(real) || Option.isNone(realDir)) return false;
        const relative = path.relative(realDir.value, real.value);
        return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
      });
  });

  const readSkill: Bots["Service"]["readSkill"] = Effect.fn("Bots.readSkill")(function* ({
    path: file,
    projectRoots,
  }) {
    const library = yield* skillLibrary({ projectRoots });
    if (!library.some((entry) => entry.versions.some((version) => version.path === file))) {
      return yield* new BotSkillRejectedError({ reason: "unknown-skill" });
    }
    const dir = path.dirname(file);
    const inside = yield* insideOf(dir);
    if (!(yield* inside(file))) {
      return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
    }
    const info = yield* fs.stat(file).pipe(Effect.option);
    const isFile = Option.isSome(info) && info.value.type === "File";
    const read = isFile
      ? Option.getOrUndefined(yield* readStart(file, SKILL_CONTENT_BYTES))
      : undefined;
    const text = read?.text ?? "";
    const files: Array<string> = [];
    for (const entry of yield* folderFiles(dir, SKILL_FILES_MAX)) {
      if (yield* inside(path.join(dir, ...entry.path.split("/")))) files.push(entry.path);
    }
    const added = Option.isNone(info)
      ? Option.none<Date>()
      : Option.orElse(info.value.birthtime, () => info.value.mtime);
    return {
      text,
      truncated: read?.full === true,
      files,
      addedAt: Option.match(added, { onNone: () => null, onSome: (date) => date.toISOString() }),
    };
  });

  /**
   * The regular files of a folder, `/`-separated, dot entries left out, folder by folder in name
   * order, and no more than `max`: a huge folder is not listed whole to keep a few.
   */
  const folderFiles = Effect.fn("Bots.folderFiles")(function* (dir: string, max: number) {
    const files: Array<{ readonly path: string; readonly size: number; readonly mtime: number }> =
      [];
    const queue: Array<string> = [""];
    while (queue.length > 0 && files.length < max) {
      const relative = queue.shift()!;
      const entries = yield* fs
        .readDirectory(path.join(dir, relative))
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of entries.toSorted()) {
        if (name.startsWith(".") || files.length >= max) continue;
        const entry = relative === "" ? name : `${relative}/${name}`;
        const info = yield* fs.stat(path.join(dir, ...entry.split("/"))).pipe(Effect.option);
        if (Option.isNone(info)) continue;
        if (info.value.type === "Directory") {
          // A linked folder is not walked: it can lead back up, or out.
          const link = yield* fs.readLink(path.join(dir, ...entry.split("/"))).pipe(Effect.option);
          if (Option.isNone(link)) queue.push(entry);
        } else if (info.value.type === "File") {
          files.push({
            path: entry,
            size: Number(info.value.size),
            mtime: Option.match(info.value.mtime, {
              onNone: () => 0,
              onSome: (date) => date.getTime(),
            }),
          });
        }
      }
    }
    // The same order as a plain sort of the paths, whatever the folder walk.
    return files.toSorted((left, right) =>
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
    );
  });

  /** Names the state of a folder: any file added, removed, resized or touched changes it. */
  const folderToken = (files: ReadonlyArray<{ path: string; size: number; mtime: number }>) =>
    files.map((file) => `${file.path}:${file.size}:${file.mtime}`).join("|");

  /** The library entry whose version this SKILL.md is, refused for an unknown or plugin path. */
  const editableVersion = Effect.fn("Bots.editableVersion")(function* (
    file: string,
    projectRoots: ReadonlyArray<string>,
  ) {
    const library = yield* skillLibrary({ projectRoots });
    const version = library
      .flatMap((entry) => entry.versions)
      .find((candidate) => candidate.path === file);
    if (version === undefined) {
      return yield* new BotSkillRejectedError({ reason: "unknown-skill" });
    }
    if (version.origin === "plugin")
      return yield* new BotSkillRejectedError({ reason: "read-only" });
    return version;
  });

  /** A skill folder for the editor; a `SKILL.md` without a name takes `fallbackName`. */
  const readFolder = Effect.fn("Bots.readFolder")(function* (dir: string, fallbackName: string) {
    const listed = yield* folderFiles(dir, BOT_SKILL_IMPORT_MAX_FILES + 1);
    // Too large: the biggest files are named, so they can be taken out.
    const tooLarge = () =>
      new BotSkillRejectedError({
        reason: "too-large",
        largest: listed
          .toSorted((left, right) => right.size - left.size)
          .slice(0, 5)
          .map((entry) => ({ path: entry.path, size: entry.size })),
      });
    if (listed.length > BOT_SKILL_IMPORT_MAX_FILES) return yield* tooLarge();
    // A file linked out of the folder is not handed out, nor written through.
    const inside = yield* insideOf(dir);
    for (const entry of listed) {
      if (!(yield* inside(path.join(dir, ...entry.path.split("/"))))) {
        return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
      }
    }
    const files: Array<SkillFile> = [];
    let total = 0;
    let header = "";
    for (const entry of listed) {
      total += entry.size;
      if (total > BOT_SKILL_IMPORT_MAX_BYTES) return yield* tooLarge();
      const bytes = yield* fs
        .readFile(path.join(dir, ...entry.path.split("/")))
        .pipe(Effect.mapError(storageError("read")));
      const text = utf8Text(bytes);
      // The editor shows it as text: one in another encoding would be saved broken.
      if (entry.path === SKILL_FILE && text === undefined) {
        return yield* new BotSkillRejectedError({ reason: "not-text" });
      }
      if (entry.path === SKILL_FILE && text !== undefined) {
        const split = splitSkillMarkdown(text);
        header = split.header;
        files.push({ path: entry.path, content: split.body });
      } else if (text === undefined) {
        files.push({
          path: entry.path,
          content: Buffer.from(bytes).toString("base64"),
          base64: true,
        });
      } else {
        files.push({ path: entry.path, content: text });
      }
    }
    const fields = readSkillFrontmatter(`---\n${header}\n---\n`);
    return {
      name: fields.name?.trim() || fallbackName,
      description: fields.description?.trim() ?? "",
      files,
      token: folderToken(listed),
    };
  });

  const readSkillFiles: Bots["Service"]["readSkillFiles"] = Effect.fn("Bots.readSkillFiles")(
    function* ({ path: file, projectRoots }) {
      yield* editableVersion(file, projectRoots);
      return yield* readFolder(path.dirname(file), path.basename(path.dirname(file)));
    },
  );

  /**
   * An edit, file by file and in place: a file the editor changed is replaced whole, with its mode
   * and through its link; one taken out is removed. Hidden files, empty folders, links and the
   * files left as they were are not touched.
   */
  const writeEdit = Effect.fn("Bots.writeEdit")(function* (
    dir: string,
    listed: ReadonlyArray<{ readonly path: string }>,
    edit: {
      readonly name: string;
      readonly description: string;
      readonly files: ReadonlyArray<SkillFile>;
      readonly bytes: ReadonlyArray<Uint8Array>;
      /** Taken out in the editor: only these go. */
      readonly removed: ReadonlyArray<string>;
      /** The name the editor showed for a SKILL.md without one: its folder's. */
      readonly folderName: string;
      /** SKILL.md written as given, header included. */
      readonly verbatim?: boolean;
    },
  ) {
    const inside = yield* insideOf(dir);
    const where = (file: string) => path.join(dir, ...file.split("/"));
    const sameBytes = (left: Uint8Array, right: Uint8Array) =>
      left.length === right.length && left.every((byte, index) => byte === right[index]);
    const writes: Array<{
      readonly to: string;
      readonly bytes: Uint8Array;
      readonly added: boolean;
    }> = [];
    for (const [index, file] of edit.files.entries()) {
      const to = where(file.path);
      const known = listed.some((entry) => entry.path === file.path);
      if (known && !(yield* inside(to)))
        return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
      const old = known
        ? Option.some(yield* fs.readFile(to).pipe(Effect.mapError(storageError("read"))))
        : Option.none<Uint8Array>();
      const oldText = Option.flatMap(old, (bytes) => Option.fromUndefinedOr(utf8Text(bytes)));
      let next = edit.bytes[index]!;
      if (file.path === SKILL_FILE && edit.verbatim === true) {
        // As given, to the byte.
      } else if (file.path === SKILL_FILE) {
        const previous = Option.getOrElse(oldText, () => "");
        if (Option.isSome(old) && Option.isNone(oldText)) {
          return yield* new BotSkillRejectedError({ reason: "not-text" });
        }
        const fields = readSkillFrontmatter(previous);
        const edited = editSkillMarkdown({
          previous,
          fields: { name: edit.name, description: edit.description },
          changed: [
            ...(edit.name === (fields.name?.trim() || edit.folderName) ? [] : ["name" as const]),
            ...(edit.description === (fields.description?.trim() ?? "")
              ? []
              : ["description" as const]),
          ],
          body: file.content,
        });
        if ("unsafe" in edited) {
          return yield* new BotSkillRejectedError({ reason: "header-unsafe", key: edited.unsafe });
        }
        next = new TextEncoder().encode(edited.text);
      } else if (edit.verbatim !== true && file.base64 !== true && Option.isSome(oldText)) {
        next = new TextEncoder().encode(withLineEnds(oldText.value, file.content));
      }
      // The decoder drops a byte order mark; a file that had one keeps it.
      if (
        edit.verbatim !== true &&
        Option.isSome(old) &&
        old.value[0] === 0xef &&
        old.value[1] === 0xbb &&
        old.value[2] === 0xbf &&
        Option.isSome(oldText) &&
        !(next[0] === 0xef && next[1] === 0xbb && next[2] === 0xbf)
      ) {
        next = new Uint8Array([0xef, 0xbb, 0xbf, ...next]);
      }
      if (Option.isSome(old) && sameBytes(old.value, next)) continue;
      writes.push({ to, bytes: next, added: Option.isNone(old) });
    }
    // Seen without following links: a link to a file that does not exist reads as absent.
    const lstat = (file: string) => fs.lstat(file).pipe(Effect.option);
    // A new file is no link, and none of its folders leads out through one; the write would
    // follow it.
    for (const { to, added } of writes) {
      const self = yield* lstat(to);
      if (added && Option.isSome(self) && self.value.type === "SymbolicLink") {
        return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
      }
      let folder = path.dirname(to);
      while (folder !== dir && Option.isNone(yield* lstat(folder))) folder = path.dirname(folder);
      if (folder !== dir && !(yield* inside(folder))) {
        return yield* new BotSkillRejectedError({ reason: "unsafe-link" });
      }
    }
    // Past the first write, a failure leaves the folder half saved: it says so.
    let done = 0;
    const step = (
      effect: Effect.Effect<void, PlatformError.PlatformError>,
      fallback: (error: PlatformError.PlatformError) => BotStorageError,
    ) =>
      effect.pipe(
        Effect.mapError((error) =>
          done > 0 ? new BotSkillRejectedError({ reason: "partly-saved" }) : fallback(error),
        ),
        Effect.tap(() =>
          Effect.sync(() => {
            done++;
          }),
        ),
      );
    for (const { to, bytes, added } of writes) {
      yield* step(
        writeFileStringAtomically({ filePath: to, contents: bytes }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.provideService(HostProcess.Platform, platform),
          // A new file reads like the others, not as a private one.
          Effect.andThen(platform === "win32" || !added ? Effect.void : fs.chmod(to, 0o644)),
        ),
        storageError("write"),
      );
    }
    const kept = new Set(edit.files.map((file) => file.path));
    for (const entry of listed) {
      if (kept.has(entry.path) || !edit.removed.includes(entry.path)) continue;
      yield* step(fs.remove(where(entry.path)), storageError("delete"));
      // A folder the removal leaves empty goes too.
      let folder = path.dirname(where(entry.path));
      while (
        folder !== dir &&
        (yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => ["?"]))).length === 0
      ) {
        yield* fs.remove(folder).pipe(Effect.ignore);
        folder = path.dirname(folder);
      }
    }
  });

  const saveSkill: Bots["Service"]["saveSkill"] = Effect.fn("Bots.saveSkill")(function* ({
    name,
    description,
    files,
    target,
    projectRoots,
    verbatim,
  }) {
    const rejected = (reason: BotSkillRejectedError["reason"]) =>
      Effect.fail(new BotSkillRejectedError({ reason }));
    // Paths are checked as Windows would take them: case-insensitive, and the strictest names.
    const parts = files.map((file) => skillFileParts(file.path));
    const keys = files.map((file) => file.path.toLowerCase());
    if (
      parts.some(Option.isNone) ||
      new Set(keys).size !== keys.length ||
      files.filter((file) => file.path === SKILL_FILE).length !== 1
    ) {
      return yield* rejected("invalid-path");
    }
    const bytes = files.map((file) =>
      file.base64 === true
        ? Uint8Array.from(Buffer.from(file.content, "base64"))
        : new TextEncoder().encode(file.content),
    );
    const folders = new Set(
      files.flatMap((file) =>
        file.path
          .split("/")
          .slice(0, -1)
          .map((_, index, all) => all.slice(0, index + 1).join("/")),
      ),
    );
    if (
      bytes.reduce((sum, file) => sum + file.length, 0) > BOT_SKILL_IMPORT_MAX_BYTES ||
      folders.size > BOT_SKILL_IMPORT_MAX_DIRECTORIES ||
      files.some((file) => file.path.split("/").length > BOT_SKILL_IMPORT_MAX_DEPTH)
    ) {
      return yield* rejected("too-large");
    }

    return yield* locked(
      Effect.gen(function* () {
        let dir: string;
        if (target.kind === "new") {
          dir = path.join(home, ".agents", SKILLS_DIR, name);
          const library = yield* skillLibrary({ projectRoots });
          if ((yield* fs.exists(dir)) || library.some((entry) => entry.name === name)) {
            return yield* rejected("exists");
          }
        } else if (target.kind === "bot") {
          yield* readBot(target.botId);
          dir = path.join(botDir(target.botId), SKILLS_DIR, name);
          if (yield* fs.exists(dir)) return yield* rejected("exists");
        } else {
          yield* editableVersion(target.path, projectRoots);
          // A skill folder that is a link is written where it really is, and the link stays.
          dir = yield* fs.realPath(path.dirname(target.path));
          const listed = yield* folderFiles(dir, BOT_SKILL_IMPORT_MAX_FILES + 1);
          if (target.token !== null && folderToken(listed) !== target.token) {
            return yield* rejected("changed");
          }
          yield* writeEdit(dir, listed, {
            name,
            description,
            files,
            bytes,
            removed: target.removed,
            folderName: path.basename(path.dirname(target.path)),
            verbatim: verbatim === true,
          });
          yield* libraryChanged;
          return { path: target.path, waiting: [] };
        }
        // A new skill is written aside, then moved in whole.
        const parent = path.dirname(dir);
        yield* fs.makeDirectory(parent, { recursive: true });
        const staging = yield* fs.makeTempDirectory({
          directory: parent,
          prefix: `${STAGING_PREFIX}${name}-`,
        });
        yield* Effect.gen(function* () {
          for (const [index, file] of files.entries()) {
            const to = path.join(staging, ...file.path.split("/"));
            yield* fs.makeDirectory(path.dirname(to), { recursive: true });
            if (file.path === SKILL_FILE && verbatim !== true) {
              yield* fs.writeFileString(
                to,
                composeSkillMarkdown({
                  name,
                  description,
                  body: file.content,
                  previousHeader: "",
                }),
              );
            } else {
              yield* fs.writeFile(to, bytes[index]!);
            }
          }
          // A temporary folder is private; a skill folder reads like any other.
          yield* fs.chmod(staging, 0o755);
          yield* fs.rename(staging, dir);
        }).pipe(Effect.onError(() => fs.remove(staging, { recursive: true }).pipe(Effect.ignore)));
        // A bot waiting for a choice about its old settings does not stop the others.
        const waiting: Array<{ readonly id: BotId; readonly name: string }> = [];
        if (target.kind === "new") {
          for (const botId of target.botIds) {
            const bot = yield* readBot(botId);
            if (bot.settingsNotice === "changed") waiting.push({ id: bot.id, name: bot.name });
            else yield* enableSkill(bot, name);
          }
        }
        yield* libraryChanged;
        return {
          path: path.join(dir, SKILL_FILE),
          waiting,
        };
      }).pipe(
        Effect.catchTags({
          PlatformError: (error) => Effect.fail(storageError("write")(error)),
        }),
      ),
    );
  });

  const shareSkill: Bots["Service"]["shareSkill"] = Effect.fn("Bots.shareSkill")(function* ({
    id,
    name,
  }) {
    return yield* locked(
      Effect.gen(function* () {
        const bot = yield* readBot(id);
        const from = path.join(botDir(id), SKILLS_DIR, name);
        const to = path.join(home, ".agents", SKILLS_DIR, name);
        if (!(yield* fs.exists(path.join(from, SKILL_FILE)))) {
          return yield* new BotSkillRejectedError({ reason: "not-a-skill" });
        }
        if (yield* fs.exists(to)) return yield* new BotSkillRejectedError({ reason: "exists" });
        yield* fs.makeDirectory(path.dirname(to), { recursive: true });
        // Copied aside, then renamed in whole: a failed copy leaves nothing under the shared name,
        // and a failure to turn it on takes the shared copy back out. The bot's copy goes last.
        const staging = yield* fs.makeTempDirectory({
          directory: path.dirname(to),
          prefix: `${STAGING_PREFIX}${name}-`,
        });
        yield* Effect.gen(function* () {
          yield* fs.copy(from, staging, { overwrite: true });
          yield* fs.chmod(staging, 0o755);
          yield* fs.rename(staging, to);
        }).pipe(Effect.onError(() => fs.remove(staging, { recursive: true }).pipe(Effect.ignore)));
        yield* enableSkill(bot, name).pipe(
          Effect.onError(() => fs.remove(to, { recursive: true }).pipe(Effect.ignore)),
        );
        yield* fs.remove(from, { recursive: true });
        yield* libraryChanged;
      }).pipe(
        Effect.catchTags({
          PlatformError: (error) => Effect.fail(storageError("write", id)(error)),
        }),
      ),
    );
  });

  const realOrSame = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => file));
  /** The bot's skills and the versions there are of each, for a thread working in `projectRoot`. */
  const placedSkills = Effect.fn("Bots.placedSkills")(function* (
    bot: Bot,
    projectRoot: string | null,
    projectRoots: ReadonlyArray<string>,
    triedName?: string,
  ) {
    // Folders compare as they really are: a thread or a project reached through a link is the
    // folder it leads to.
    const root = projectRoot === null ? null : yield* realOrSame(projectRoot);
    const roots = yield* Effect.forEach(projectRoots, realOrSame);
    const library = yield* skillLibrary({
      // In the bot's order, as its instructions list them; the thread's folder after them.
      projectRoots: [...roots, ...(root === null || roots.includes(root) ? [] : [root])],
    });
    // Where a version is found, its folders resolved and the skill folder as found: a skill folder
    // linked elsewhere is still found where it is linked.
    const located: Array<SkillLibraryEntry> = [];
    const found = new Map<string, string>();
    for (const entry of library) {
      const theirs =
        bot.skills.includes(entry.name) ||
        entry.versions.some((version) => version.botId === bot.id) ||
        entry.name === triedName;
      if (!theirs) continue;
      const versions = yield* Effect.forEach(entry.versions, (version) =>
        Effect.map(realOrSame(path.dirname(path.dirname(version.path))), (skills) => {
          const at = path.join(skills, path.basename(path.dirname(version.path)), SKILL_FILE);
          found.set(at, version.path);
          return { ...version, path: at };
        }),
      );
      located.push({ ...entry, versions });
    }
    // Paths go out as they were found.
    return { root, roots, located, asFound: (file: string) => found.get(file) ?? file };
  });
  const startedAt = yield* Clock.currentTimeMillis;
  /** What the threads were given turn after turn; null once a turn is not known. */
  const turnsGiven = new Map<
    ThreadId,
    { readonly folders: Set<string>; readonly files: Map<string, Set<string>> } | null
  >();
  const planSkills = Effect.fnUntraced(function* ({
    id,
    agent,
    projectRoot,
    projectRoots,
    homeClosed = false,
    threadId,
    givenTo,
  }: Parameters<Bots["Service"]["skillPlan"]>[0]) {
    // Noted from the start: a thread deleted while its turn is planned stays forgotten.
    if (givenTo !== undefined && !turnsGiven.has(givenTo)) {
      turnsGiven.set(givenTo, { folders: new Set(), files: new Map() });
    }
    const bot = yield* readBot(id);
    const tried =
      threadId === undefined
        ? undefined
        : (yield* draftsOf(id)).find(
            (draft) => draft.trial?.threadId === threadId && draft.name !== "",
          );
    const placed = yield* placedSkills(bot, projectRoot, projectRoots, tried?.name);
    const { root, located, asFound } = placed;
    const planned = planBotSkills({
      agent,
      botId: id,
      botSkills: bot.skills,
      projectRoot: root,
      library: located,
      homeClosed,
      ...(tried === undefined ? {} : { draft: { name: tried.name, path: draftSkillFile(tried) } }),
    });
    const plan = {
      ...planned,
      prompt: planned.prompt.map((skill) => ({ ...skill, path: asFound(skill.path) })),
      offPaths: planned.offPaths.map(asFound).toSorted(),
    };
    if (givenTo !== undefined) {
      const chosen = yield* filesOf({ bot, agent, projectRoot, projectRoots, placed });
      const before = turnsGiven.get(givenTo);
      if (before === null || before === undefined) return plan;
      const { folders, files } = before;
      if (projectRoot !== null) folders.add(projectRoot);
      for (const [name, paths] of [
        ...chosen,
        ...plan.prompt.map((skill) => [skill.name, [skill.path]] as const),
      ]) {
        files.set(name, new Set([...(files.get(name) ?? []), ...paths]));
      }
    }
    return plan;
  });
  const noteUnplanned: Bots["Service"]["noteUnplanned"] = (threadId) =>
    Effect.sync(() => void turnsGiven.set(threadId, null));
  const forgetSkillsGiven: Bots["Service"]["forgetSkillsGiven"] = (threadId) =>
    Effect.sync(() => void turnsGiven.delete(threadId));
  const skillPlan: Bots["Service"]["skillPlan"] = Effect.fn("Bots.skillPlan")((input) =>
    planSkills(input).pipe(
      Effect.tapError(() =>
        input.givenTo === undefined || !turnsGiven.has(input.givenTo)
          ? Effect.void
          : noteUnplanned(input.givenTo),
      ),
    ),
  );
  const skillsGiven: Bots["Service"]["skillsGiven"] = ({ id, createdAt }) =>
    Effect.sync(() => {
      const given = turnsGiven.get(id) ?? null;
      return given === null || DateTime.toEpochMillis(createdAt) < startedAt
        ? undefined
        : {
            folders: [...given.folders],
            files: new Map([...given.files].map(([name, files]) => [name, [...files]])),
          };
    });

  /** The files of the version of each skill the rule picks, by every name a thread knows them. */
  const filesOf = Effect.fnUntraced(function* ({
    bot,
    agent,
    projectRoot,
    projectRoots,
    placed: { root, roots, located, asFound },
  }: {
    readonly bot: Bot;
    readonly agent: BotAgent;
    readonly projectRoot: string | null;
    readonly projectRoots: ReadonlyArray<string>;
    readonly placed: Effect.Success<ReturnType<typeof placedSkills>>;
  }) {
    const given = givenSkillFiles({
      agent,
      botId: bot.id,
      botSkills: bot.skills,
      projectRoot: root,
      library: located,
    });
    // Each folder as it really is, and the name a thread may know it by.
    const names: ReadonlyArray<readonly [string, string]> = [
      ...(root === null || projectRoot === null ? [] : [[root, projectRoot] as const]),
      ...projectRoots.map((named, index) => [roots[index]!, named] as const),
      [home, "~"],
      [yield* realOrSame(home), "~"],
    ];
    const named = (file: string) =>
      names.flatMap(([folder, name]) => {
        const inside = path.relative(folder, file);
        return inside.startsWith("..") || path.isAbsolute(inside) ? [] : [path.join(name, inside)];
      });
    return new Map(
      [...given].map(([name, files]) => {
        const found = files.flatMap((file) => [file, asFound(file)]);
        return [name, [...new Set([...found, ...found.flatMap(named)])]] as const;
      }),
    );
  });
  const givenFiles: Bots["Service"]["givenSkillFiles"] = Effect.fn("Bots.givenSkillFiles")(
    function* ({ id, agent, projectRoot, projectRoots }) {
      const bot = yield* readBot(id);
      const placed = yield* placedSkills(bot, projectRoot, projectRoots);
      return yield* filesOf({ bot, agent, projectRoot, projectRoots, placed });
    },
  );

  // A bot's skill drafts: `skill-drafts/<id>/` holds the files, `skill-drafts/<id>.json` the rest.
  const draftsDir = (botId: BotId) => path.join(botDir(botId), DRAFTS_DIR);
  const draftFolder = (ref: SkillDraftRef) => path.join(draftsDir(ref.botId), ref.id);
  const draftMetaFile = (ref: SkillDraftRef) => path.join(draftsDir(ref.botId), `${ref.id}.json`);
  const draftSkillFile = (ref: SkillDraftRef) => path.join(draftFolder(ref), SKILL_FILE);
  const skillDraftFile: Bots["Service"]["skillDraftFile"] = (ref) =>
    Effect.succeed(draftSkillFile(ref));
  const readDraft = Effect.fn("Bots.readDraft")(function* (ref: SkillDraftRef) {
    const meta = yield* fs.readFileString(draftMetaFile(ref)).pipe(
      Effect.map((text) => decodeDraftMeta(text)),
      Effect.orElseSucceed(() => Option.none<DraftMeta>()),
    );
    if (Option.isNone(meta)) return Option.none<SkillDraft>();
    const header = yield* readStart(draftSkillFile(ref), SKILL_HEADER_BYTES).pipe(
      Effect.orElseSucceed(() => Option.none<{ readonly text: string; readonly full: boolean }>()),
    );
    const name = Option.match(header, {
      onNone: () => "",
      onSome: (read) => readSkillFrontmatter(read.text).name?.trim() ?? "",
    });
    const touched = yield* fs.stat(draftFolder(ref)).pipe(
      Effect.map((info) => Option.getOrUndefined(info.mtime)?.toISOString()),
      Effect.orElseSucceed(() => undefined),
    );
    return Option.some<SkillDraft>({
      botId: ref.botId,
      id: ref.id,
      request: meta.value.request,
      threadId: meta.value.threadId,
      name,
      ...(meta.value.trial === undefined ? {} : { trial: meta.value.trial }),
      ...(meta.value.merge === undefined ? {} : { merge: meta.value.merge }),
      updatedAt: touched ?? meta.value.createdAt,
    });
  });
  const draftsOf = Effect.fn("Bots.draftsOf")(function* (botId: BotId) {
    const entries = yield* fs
      .readDirectory(draftsDir(botId))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const drafts: Array<SkillDraft> = [];
    for (const entry of entries) {
      const id = entry.endsWith(".json") ? entry.slice(0, -".json".length) : undefined;
      if (id === undefined || !isSkillDraftId(id)) continue;
      const draft = yield* readDraft({ botId, id });
      if (Option.isSome(draft)) drafts.push(draft.value);
    }
    return drafts;
  });
  const knownDraft = Effect.fn("Bots.knownDraft")(function* (ref: SkillDraftRef) {
    yield* readBot(ref.botId);
    const draft = yield* readDraft(ref);
    if (Option.isNone(draft)) return yield* new BotSkillRejectedError({ reason: "unknown-skill" });
    return draft.value;
  });
  const writeDraftMeta = (ref: SkillDraftRef, meta: DraftMeta) =>
    writeFileStringAtomically({
      filePath: draftMetaFile(ref),
      contents: `${JSON.stringify(meta, null, 2)}\n`,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(storageError("write", ref.botId)),
    );

  const skillDrafts: Bots["Service"]["skillDrafts"] = Effect.gen(function* () {
    const { bots } = yield* list;
    const all: Array<SkillDraft> = [];
    for (const bot of bots) all.push(...(yield* draftsOf(bot.id)));
    return all.toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  });

  const createSkillDraft: Bots["Service"]["createSkillDraft"] = Effect.fn("Bots.createSkillDraft")(
    function* ({ botId, id, request, threadId, merge }) {
      yield* readBot(botId);
      const folder = draftFolder({ botId, id });
      yield* fs
        .makeDirectory(folder, { recursive: true })
        .pipe(Effect.mapError(storageError("write", botId)));
      const createdAt = yield* nowIso;
      yield* writeDraftMeta(
        { botId, id },
        { request, threadId, createdAt, ...(merge === undefined ? {} : { merge }) },
      );
      return {
        draft: {
          botId,
          id,
          request,
          threadId,
          name: "",
          ...(merge === undefined ? {} : { merge }),
          updatedAt: createdAt,
        },
        folder,
      };
    },
  );

  const setSkillDraftTrial: Bots["Service"]["setSkillDraftTrial"] = Effect.fn(
    "Bots.setSkillDraftTrial",
  )(function* (ref, trial) {
    const draft = yield* knownDraft(ref);
    const createdAt = draft.updatedAt;
    yield* writeDraftMeta(ref, {
      request: draft.request,
      threadId: draft.threadId,
      createdAt,
      ...(trial === null ? {} : { trial }),
      ...(draft.merge === undefined ? {} : { merge: draft.merge }),
    });
    const { trial: _old, ...rest } = draft;
    return trial === null ? rest : { ...rest, trial };
  });

  const readSkillDraft: Bots["Service"]["readSkillDraft"] = Effect.fn("Bots.readSkillDraft")(
    function* (ref) {
      yield* knownDraft(ref);
      return yield* readFolder(draftFolder(ref), "");
    },
  );

  // A draft's hand edits are written as an edit of a skill: no second way of writing.
  const writeSkillDraft: Bots["Service"]["writeSkillDraft"] = Effect.fn("Bots.writeSkillDraft")(
    function* ({ botId, id, name, description, files, token, removed }) {
      yield* knownDraft({ botId, id });
      if (files.some((file) => Option.isNone(skillFileParts(file.path)))) {
        return yield* new BotSkillRejectedError({ reason: "invalid-path" });
      }
      const dir = draftFolder({ botId, id });
      return yield* locked(
        Effect.gen(function* () {
          const listed = yield* folderFiles(dir, BOT_SKILL_IMPORT_MAX_FILES + 1);
          if (token !== null && folderToken(listed) !== token) {
            return yield* new BotSkillRejectedError({ reason: "changed" });
          }
          yield* writeEdit(dir, listed, {
            name,
            description,
            files,
            bytes: files.map((file) =>
              file.base64 === true
                ? Uint8Array.from(Buffer.from(file.content, "base64"))
                : new TextEncoder().encode(file.content),
            ),
            removed,
            folderName: "",
          });
          return { token: folderToken(yield* folderFiles(dir, BOT_SKILL_IMPORT_MAX_FILES + 1)) };
        }),
      );
    },
  );

  const clearDraftAgentSettings: Bots["Service"]["clearDraftAgentSettings"] = Effect.fn(
    "Bots.clearDraftAgentSettings",
  )(function* (ref) {
    const folder = draftFolder(ref);
    for (const entry of DRAFT_AGENT_SETTINGS) {
      yield* fs.remove(path.join(folder, entry), { recursive: true }).pipe(Effect.ignore);
    }
  });

  const skillDraftThread: Bots["Service"]["skillDraftThread"] = Effect.fn("Bots.skillDraftThread")(
    function* (thread) {
      // Only a bot's thread can write or try a draft.
      if (thread.botId === undefined) return null;
      const read = yield* skillDrafts.pipe(Effect.option);
      // Drafts that do not read leave the thread with the strictest limits, not none.
      if (Option.isNone(read)) return { role: "unknown" as const };
      const drafts = read.value;
      for (const id of new Set([thread.id, thread.rootThreadId])) {
        const draft = drafts.find((entry) => entry.threadId === id);
        if (draft !== undefined) return { role: "draft" as const, draft };
        const trial = drafts.find((entry) => entry.trial?.threadId === id);
        if (trial !== undefined) return { role: "trial" as const, draft: trial };
      }
      return null;
    },
  );

  const removeSkillDraft: Bots["Service"]["removeSkillDraft"] = (ref) =>
    Effect.all([
      fs.remove(draftFolder(ref), { recursive: true }),
      fs.remove(draftMetaFile(ref)),
    ]).pipe(Effect.ignore);

  const setSkillCategory: Bots["Service"]["setSkillCategory"] = Effect.fn("Bots.setSkillCategory")(
    function* ({ name, category }) {
      return yield* locked(
        Effect.gen(function* () {
          const { [name]: _previous, ...others } = yield* chosenCategories;
          yield* fs.makeDirectory(botsDir, { recursive: true });
          yield* writeFileStringAtomically({
            filePath: path.join(botsDir, SKILL_CATEGORIES_FILE),
            contents: chosenCategoriesJson(
              category === null ? others : { ...others, [name]: category },
            ),
          }).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
            Effect.provideService(HostProcess.Platform, platform),
          );
          yield* libraryChanged;
        }).pipe(Effect.mapError(storageError("write"))),
      );
    },
  );

  const enableSkill = Effect.fn("Bots.enableSkill")(function* (bot: Bot, name: string) {
    if (bot.skills.includes(name)) return;
    // A skill given while the person has not chosen about old settings waits for that choice.
    if (bot.settingsNotice === "changed") {
      return yield* new BotSettingsDecisionError({
        id: bot.id,
        botName: bot.name,
        reason: "undecided",
      });
    }
    const now = yield* nowIso;
    const taken = yield* takeOld(bot, undefined);
    const base = Option.getOrElse(taken, () => bot);
    if (base.skills.includes(name)) {
      if (Option.isSome(taken)) yield* writeBot(base, true).pipe(Effect.andThen(settled(bot.id)));
      return;
    }
    const next: Bot = {
      ...(Option.isSome(taken) ? base : asSaved(base, now)),
      skills: [...base.skills, name],
      updatedAt: now,
    };
    yield* writeBot(next, true);
    yield* settled(bot.id);
    yield* publish({ type: "upserted", bot: next });
    yield* libraryChanged;
  });

  const createSkill: Bots["Service"]["createSkill"] = Effect.fn("Bots.createSkill")(function* ({
    id,
    name,
    description,
  }) {
    return yield* locked(
      Effect.gen(function* () {
        const bot = yield* readBot(id);
        const dir = path.join(botDir(id), SKILLS_DIR, name);
        if (yield* fs.exists(dir)) return yield* new BotSkillRejectedError({ reason: "exists" });
        yield* fs.makeDirectory(dir, { recursive: true });
        const file = path.join(dir, SKILL_FILE);
        // The folder did not exist above, so a failed write takes it back out.
        yield* Effect.gen(function* () {
          yield* fs.writeFileString(file, skillMarkdown(name, description));
          yield* enableSkill(bot, name);
        }).pipe(Effect.onError(() => fs.remove(dir, { recursive: true }).pipe(Effect.ignore)));
        const skill: BotSkill = { name, description, path: file, source: "bot" };
        return skill;
      }).pipe(
        Effect.catchTags({
          PlatformError: (error) => Effect.fail(storageError("write", id)(error)),
        }),
      ),
    );
  });

  const importSkill: Bots["Service"]["importSkill"] = Effect.fn("Bots.importSkill")(function* ({
    id,
    folder,
  }) {
    const rejected = (reason: BotSkillRejectedError["reason"]) =>
      Effect.fail(new BotSkillRejectedError({ reason }));
    if (!path.isAbsolute(folder)) return yield* rejected("not-a-skill");
    return yield* Effect.gen(function* () {
      const root = yield* fs
        .realPath(folder)
        .pipe(Effect.catchTags({ PlatformError: () => rejected("not-a-skill") }));
      const name = path.basename(root);
      if (!isSkillName(name)) return yield* rejected("invalid-name");

      const files: Array<{ readonly rel: string; readonly mode: number }> = [];
      let bytes = 0;
      const dirs = [{ rel: "", depth: 0 }];
      for (let index = 0; index < dirs.length; index += 1) {
        const dir = dirs[index] ?? { rel: "", depth: 0 };
        for (const entry of yield* fs.readDirectory(path.join(root, dir.rel))) {
          const absolute = path.join(root, dir.rel, entry);
          // A link, even one that stays inside the folder, lets the copy leave it or loop.
          if ((yield* fs.realPath(absolute)) !== absolute) return yield* rejected("unsafe-link");
          const info = yield* fs.stat(absolute);
          const rel = path.join(dir.rel, entry);
          if (info.type === "Directory") dirs.push({ rel, depth: dir.depth + 1 });
          else if (info.type === "File") {
            files.push({ rel, mode: info.mode });
            bytes += Number(info.size);
          }
          if (
            files.length > BOT_SKILL_IMPORT_MAX_FILES ||
            dirs.length > BOT_SKILL_IMPORT_MAX_DIRECTORIES ||
            dir.depth + 1 > BOT_SKILL_IMPORT_MAX_DEPTH ||
            bytes > BOT_SKILL_IMPORT_MAX_BYTES
          ) {
            return yield* rejected("too-large");
          }
        }
      }
      if (!files.some((file) => file.rel === SKILL_FILE)) return yield* rejected("not-a-skill");

      return yield* locked(
        Effect.gen(function* () {
          const bot = yield* readBot(id);
          const skillsDir = path.join(botDir(id), SKILLS_DIR);
          const target = path.join(skillsDir, name);
          if (yield* fs.exists(target)) return yield* rejected("exists");
          yield* fs.makeDirectory(skillsDir, { recursive: true });
          const staging = yield* fs.makeTempDirectory({ directory: skillsDir, prefix: ".import-" });
          yield* Effect.gen(function* () {
            for (const file of files) {
              const to = path.join(staging, file.rel);
              yield* fs.makeDirectory(path.dirname(to), { recursive: true });
              yield* fs.writeFile(to, yield* fs.readFile(path.join(root, file.rel)));
              // Scripts keep their executable bit; chmod, since writeFile's mode follows the umask.
              yield* fs.chmod(to, file.mode & 0o777);
            }
            yield* fs.rename(staging, target);
          }).pipe(
            Effect.onError(() => fs.remove(staging, { recursive: true }).pipe(Effect.ignore)),
          );
          const file = path.join(target, SKILL_FILE);
          const header = readSkillFrontmatter(yield* fs.readFileString(file));
          yield* enableSkill(bot, name);
          const skill: BotSkill = {
            name,
            description: header.description?.trim() ?? "",
            path: file,
            source: "bot",
          };
          return skill;
        }),
      );
    }).pipe(
      Effect.catchTags({
        PlatformError: (error) => Effect.fail(storageError("write", id)(error)),
      }),
    );
  });

  const task: Bots["Service"]["task"] = Effect.fn("Bots.task")(function* (id, projectRoots = []) {
    const bot = yield* get(id);
    const memoryIndexPath = path.join(botDir(id), MEMORY_FILE);
    // A bot's first task already has an index to read and, through `remember`, to grow.
    if (!(yield* fs.exists(memoryIndexPath).pipe(Effect.mapError(storageError("read", id))))) {
      yield* locked(writeAtomically(id, MEMORY_FILE, ""));
    }
    const memoryIndex = yield* readOptional(id, MEMORY_FILE);
    const skillsDir = path.join(botDir(id), "skills");
    const entries = yield* fs.readDirectory(skillsDir).pipe(Effect.orElseSucceed(() => []));
    const skills: Array<{ name: string; path: string }> = [];
    // A folder name becomes a path in the prompt, so it must be a plain slug like a bot id.
    for (const name of entries.toSorted()) {
      if (!isBotId(name)) continue;
      const skillFile = path.join(skillsDir, name, "SKILL.md");
      if (yield* fs.exists(skillFile).pipe(Effect.orElseSucceed(() => false))) {
        skills.push({ name, path: skillFile });
      }
    }
    // Claude Code reads `.claude/skills` on its own; a checked skill it cannot find by itself gets
    // its path in the prompt. Nothing is scanned for a bot with no checked skill.
    const sharedSkills: Array<{ name: string; path: string }> = [];
    if (bot.skills.length > 0) {
      const known = new Set([
        ...skills.map((skill) => skill.name),
        ...(yield* homeSkills)
          .filter((skill) => skill.origin === "claude")
          .map((skill) => skill.name),
        ...(yield* projectSkills(projectRoots, [[".claude", "project"]])).map(
          (skill) => skill.name,
        ),
      ]);
      const others = [
        ...(yield* homeSkills).filter((skill) => skill.origin !== "claude"),
        ...(yield* projectSkills(
          projectRoots,
          PROJECT_SKILL_ROOTS.filter(([dir]) => dir !== ".claude"),
        )),
      ];
      for (const skill of others) {
        if (!bot.skills.includes(skill.name) || known.has(skill.name)) continue;
        known.add(skill.name);
        sharedSkills.push({ name: skill.name, path: skill.path });
      }
    }
    return {
      bot,
      soulPath: path.join(botDir(id), SOUL_FILE),
      skillsDir,
      memoryDir: path.join(botDir(id), "memory"),
      memoryIndexPath,
      memoryIndex,
      skills,
      sharedSkills,
    };
  });

  const unwritten = Effect.mapError(storageError("write"));
  const create: Bots["Service"]["create"] = Effect.fn("Bots.create")(
    function* (input, place, isUsed) {
      return yield* locked(
        Effect.gen(function* () {
          const trash = path.join(botsDir, TRASH_DIR);
          // The very first bot of a server: there was nothing to take from a bot.json.
          const [taken, trashed] = yield* Effect.gen(function* () {
            yield* fs.makeDirectory(botsDir, { recursive: true });
            const names = new Set(yield* fs.readDirectory(botsDir));
            const gone =
              isUsed !== undefined && names.has(TRASH_DIR) ? yield* fs.readDirectory(trash) : [];
            return [names, gone] as const;
          }).pipe(unwritten);
          // The very first bot of a server: no bot.json to take settings from, ever. A marker
          // already there, with bots still to take, stays as it is.
          if (
            botFolders([...taken]).length === 0 &&
            !(yield* fs.exists(markerPath).pipe(unwritten))
          ) {
            yield* writeMarker(new Map()).pipe(Effect.ignore);
          }
          const base = botIdFromName(input.name);
          let id = base;
          const isTaken = (candidate: string) =>
            taken.has(candidate) ||
            // `<id>-<date>`: a longer id that starts the same is only passed over for nothing.
            trashed.some((name) => name.startsWith(`${candidate}-`))
              ? Effect.succeed(true)
              : (isUsed?.(candidate) ?? Effect.succeed(false));
          for (let n = 2; yield* isTaken(id); n += 1) id = `${base}-${n}`;
          const now = yield* nowIso;
          const bot: Bot = {
            id: id as BotId,
            name: input.name,
            role: input.role ?? "",
            picture:
              input.picture ??
              botPictureOf({
                color: "#38a8f5",
                accessory: yield* Effect.orDie(Random.choice(RANDOM_BOT_ACCESSORIES)),
              }),
            projects: input.projects ?? [],
            model: input.model ?? null,
            effort: input.effort ?? null,
            permissions: input.permissions ?? DEFAULT_RUNTIME_MODE,
            skills: input.skills ?? [],
            mergesAlone: false,
            createdAt: now,
            updatedAt: now,
          };
          // Built beside its final place and renamed in, so a crash never leaves half a bot.
          const staging = yield* fs
            .makeTempDirectory({ directory: botsDir, prefix: ".new-" })
            .pipe(unwritten);
          const files = Effect.gen(function* () {
            yield* fs.writeFileString(path.join(staging, BOT_FILE), botJson(bot));
            yield* fs.writeFileString(path.join(staging, SOUL_FILE), input.instructions ?? "");
            yield* fs.writeFileString(path.join(staging, MEMORY_FILE), "");
            yield* fs.makeDirectory(path.join(staging, "memory"));
            yield* fs.makeDirectory(path.join(staging, "skills"));
            yield* writeSettingsFile(id, settingsOf(bot));
          }).pipe(unwritten);
          yield* files.pipe(
            Effect.andThen(place === undefined ? Effect.void : place(bot)),
            Effect.andThen(fs.rename(staging, botDir(id)).pipe(unwritten)),
            Effect.onError(() =>
              Effect.andThen(
                fs.remove(staging, { recursive: true }),
                fs.remove(settingsPath(id), { force: true }),
              ).pipe(Effect.ignore),
            ),
          );
          yield* publish({ type: "upserted", bot });
          yield* libraryChanged;
          return bot;
        }),
      );
    },
  );

  const update: Bots["Service"]["update"] = Effect.fn("Bots.update")(function* (input) {
    const {
      id,
      instructions,
      addProjects,
      removeProjects,
      addSkills,
      removeSkills,
      takeOldSettings,
      startOver,
      ...fields
    } = input;
    return yield* locked(
      Effect.gen(function* () {
        const before = yield* readBot(id);
        const now = yield* nowIso;
        // Only the person sets these; the server adding a project to a bot does not count.
        const personal =
          takeOldSettings !== undefined ||
          startOver === true ||
          SETTINGS_FIELDS.some((field) => input[field] !== undefined);
        // A bot still to take starts from its old settings, then the change applies.
        // Starting over never takes them, even unchanged.
        const taken =
          startOver !== true && (personal || addProjects !== undefined)
            ? yield* takeOld(before, takeOldSettings)
            : Option.none<Bot>();
        // Old settings changed without the person wait for their choice: take them, or start over.
        if (
          before.settingsNotice === "changed" &&
          takeOldSettings === undefined &&
          startOver !== true &&
          SETTINGS_FIELDS.some((field) => input[field] !== undefined)
        ) {
          return yield* new BotSettingsDecisionError({
            id,
            botName: before.name,
            reason: "undecided",
          });
        }
        if (takeOldSettings !== undefined && Option.isNone(taken)) {
          return yield* new BotSettingsDecisionError({
            id,
            botName: before.name,
            reason: "changed-again",
          });
        }
        const base = Option.getOrElse(taken, () => before);
        const merged: Bot = {
          ...base,
          ...fields,
          projects: adjustList({ ...base, ...fields }.projects, addProjects, removeProjects),
          skills: adjustList({ ...base, ...fields }.skills, addSkills, removeSkills),
          updatedAt: now,
        };
        const bot = Option.isSome(taken) ? merged : personal ? asSaved(merged, now) : merged;
        const settings =
          Option.isSome(taken) ||
          personal ||
          (before.settingsNotice === undefined && addProjects !== undefined);
        if (!settings && addProjects !== undefined) {
          yield* Effect.logWarning(
            "A project given to a bot without settings is not kept: its settings wait for a person.",
            { id, projects: addProjects },
          );
        }
        if (instructions === undefined) {
          yield* writeBot(bot, settings);
        } else {
          const soulPath = path.join(botDir(id), SOUL_FILE);
          const previous = yield* fs.readFileString(soulPath).pipe(Effect.orElseSucceed(() => ""));
          yield* writeAtomically(id, SOUL_FILE, instructions);
          // A failed call must leave the bot as it was, so SOUL.md goes back when a write fails.
          yield* writeBot(bot, settings).pipe(
            Effect.tapError(() => writeAtomically(id, SOUL_FILE, previous).pipe(Effect.ignore)),
          );
        }
        if (settings) yield* settled(id);
        yield* publish({ type: "upserted", bot });
        // Only a change of the bot's skills reads differently in the library.
        if (bot.skills.join("\n") !== before.skills.join("\n")) yield* libraryChanged;
        return bot;
      }),
    );
  });

  const setMainThread: Bots["Service"]["setMainThread"] = Effect.fn("Bots.setMainThread")(
    function* (id, threadId) {
      return yield* locked(
        Effect.gen(function* () {
          const bot: Bot = { ...(yield* readBot(id)), mainThreadId: threadId };
          yield* writeBot(bot, false);
          yield* publish({ type: "upserted", bot });
          return bot;
        }),
      );
    },
  );

  const setPicture: Bots["Service"]["setPicture"] = Effect.fn("Bots.setPicture")(function* (input) {
    const image =
      input.picture.kind === "image" ? yield* decodePicture(input.picture.dataUrl) : undefined;
    return yield* locked(
      Effect.gen(function* () {
        const current = yield* readBot(input.id);
        const dir = botDir(input.id);
        let picture: BotPicture;
        let undoPhoto: Effect.Effect<void> = Effect.void;
        if (image === undefined) {
          picture =
            input.picture.kind === "yunoo"
              ? keepBotLook(current.picture, input.picture)
              : current.picture;
        } else {
          const target = path.join(dir, image.file);
          const writePhoto = (bytes: Uint8Array) =>
            fs
              .writeFile(`${target}.tmp`, bytes)
              .pipe(Effect.andThen(fs.rename(`${target}.tmp`, target)));
          if (current.picture.kind === "image" && current.picture.file === image.file) {
            const previous = yield* fs.readFile(target).pipe(Effect.option);
            if (Option.isSome(previous)) {
              undoPhoto = writePhoto(previous.value).pipe(Effect.ignoreCause({ log: true }));
            }
          }
          yield* writePhoto(image.bytes);
          picture = { kind: "image", file: image.file };
        }
        const bot: Bot = { ...current, picture, updatedAt: yield* nowIso };
        // A failed call must leave the bot as it was: the new photo may have taken the old one's place.
        yield* writeBot(bot, false).pipe(Effect.tapError(() => undoPhoto));
        yield* publish({ type: "upserted", bot });
        // Saved by now: a photo that cannot be removed is only a file nothing shows.
        for (const file of BOT_AVATAR_FILES) {
          if (picture.kind === "image" && picture.file === file) continue;
          yield* fs
            .remove(path.join(dir, file), { force: true })
            .pipe(Effect.ignoreCause({ log: true }));
        }
        return bot;
      }).pipe(
        Effect.catchTags({
          PlatformError: (error) => Effect.fail(storageError("write", input.id)(error)),
        }),
      ),
    );
  });

  const remove: Bots["Service"]["remove"] = Effect.fn("Bots.remove")(function* (id) {
    return yield* locked(
      Effect.gen(function* () {
        if (!(yield* fs.exists(botDir(id)))) return yield* new BotNotFoundError({ id });
        const trash = path.join(botsDir, TRASH_DIR);
        yield* fs.makeDirectory(trash, { recursive: true });
        const at = stamp(yield* nowIso);
        yield* fs.rename(botDir(id), path.join(trash, `${id}-${at}`));
        // Then its settings: a bot put back from the trash runs on cautious ones. A file left
        // here is set aside at the next start.
        yield* fs.remove(settingsPath(id), { force: true }).pipe(Effect.ignoreCause({ log: true }));
        yield* settled(id);
        yield* publish({ type: "removed", id });
        yield* libraryChanged;
      }).pipe(
        Effect.catchTags({
          PlatformError: (error) => Effect.fail(storageError("delete", id)(error)),
        }),
      ),
    );
  });

  // A missing or unreadable file reads as no layout: the bots then keep the order they were made in.
  const layout: Bots["Service"]["layout"] = fs.readFileString(path.join(botsDir, LAYOUT_FILE)).pipe(
    Effect.map((raw) => Option.getOrElse(decodeLayoutJson(raw), () => EMPTY_LAYOUT)),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound"
          ? Effect.succeed(EMPTY_LAYOUT)
          : Effect.fail(storageError("read")(error)),
    }),
  );

  const setLayout: Bots["Service"]["setLayout"] = Effect.fn("Bots.setLayout")(function* (input) {
    return yield* locked(
      Effect.gen(function* () {
        const spaceOf = new Map((yield* layout).groups.map(({ id, spaceId }) => [id, spaceId]));
        const sent = normalizeLayout(input);
        const next: BotLayout = {
          ...sent,
          // An app older than spaces sends a group back without its own: it moves none.
          groups: sent.groups.map((group) => {
            const spaceId = group.spaceId ?? spaceOf.get(group.id);
            return spaceId === undefined ? group : { ...group, spaceId };
          }),
        };
        yield* fs.makeDirectory(botsDir, { recursive: true });
        yield* writeFileStringAtomically({
          filePath: path.join(botsDir, LAYOUT_FILE),
          contents: layoutJson(next),
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.provideService(HostProcess.Platform, platform),
        );
        yield* PubSub.publish(layoutChanges, next);
        return next;
      }).pipe(
        Effect.catchTags({ PlatformError: (error) => Effect.fail(storageError("write")(error)) }),
      ),
    );
  });

  const skillLibraryChanges: Bots["Service"]["skillLibraryChanges"] = Stream.unwrap(
    Effect.map(PubSub.subscribe(libraryChanges), (subscription) =>
      Stream.make(0).pipe(
        Stream.concat(
          Stream.fromSubscription(subscription).pipe(
            Stream.scan(
              (): number => 0,
              (count) => count + 1,
            ),
            Stream.drop(1),
          ),
        ),
      ),
    ),
  );

  const layoutEvents: Bots["Service"]["layoutEvents"] = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(layoutChanges);
      const first = yield* layout;
      return Stream.make(first).pipe(Stream.concat(Stream.fromSubscription(subscription)));
    }),
  );

  const events: Bots["Service"]["events"] = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changes);
      const snapshot = yield* list;
      const first: BotEvent = { type: "snapshot", list: snapshot };
      return Stream.make(first).pipe(Stream.concat(Stream.fromSubscription(subscription)));
    }),
  );

  const botFolders = (entries: ReadonlyArray<string>) =>
    entries.filter((entry) => !entry.startsWith(".") && isBotId(entry));

  // Settings come from bot.json once per bot: at the first start, then for the bots the marker
  // still lists whose bot.json holds the same as when it failed. A changed one waits for the
  // person. What does not read stops it for this start; an unreadable marker is set aside.
  yield* Effect.gen(function* () {
    const markerRaw = yield* fs.readFileString(markerPath).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound" ? Effect.succeedNone : Effect.fail(error),
      }),
    );
    let recorded: Map<string, string> | undefined;
    if (Option.isSome(markerRaw)) {
      const marker = yield* decodeImportMarker(markerRaw.value).pipe(Effect.option);
      if (Option.isSome(marker)) {
        recorded = new Map(marker.value.pending.map((entry) => [entry.id, entry.hash]));
      } else {
        yield* fs.rename(markerPath, `${markerPath}.damaged-${stamp(yield* nowIso)}`);
        yield* Effect.logWarning("the bot settings marker does not read; it was set aside");
      }
    }
    if (recorded !== undefined) pending = recorded;
    if (recorded !== undefined && recorded.size === 0) return;
    // An empty or missing bots' folder may be a disk not yet there: nothing is taken, nor marked.
    const folders = botFolders(yield* fs.readDirectory(botsDir));
    if (folders.length === 0) return;
    const next = new Map<string, string>();
    const taken: Array<string> = [];
    for (const id of (recorded === undefined ? folders : [...recorded.keys()]).toSorted()) {
      if (!folders.includes(id)) continue;
      const done = yield* fs.exists(settingsPath(id)).pipe(Effect.option);
      if (Option.isSome(done) && done.value) continue;
      const old = yield* readOldSettings(id);
      const before = recorded?.get(id);
      if (Option.isNone(done) || Option.isNone(old.settings) || (before ?? old.hash) !== old.hash) {
        next.set(id, before ?? old.hash);
        continue;
      }
      const written = yield* writeSettingsFile(id, old.settings.value).pipe(Effect.option);
      if (Option.isNone(written)) next.set(id, old.hash);
      else taken.push(id);
    }
    pending = next;
    yield* writeMarker(next);
    yield* Effect.logInfo("bot settings taken from bot.json", { taken, waiting: [...next.keys()] });
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("taking bot settings from bot.json stopped; next start goes on", { cause }),
    ),
  );

  // Settings whose bot folder is gone are set aside, so a folder made later under the same name
  // does not take them, and come back when the same bot's folder does, by its creation date.
  // Nothing moves while the bots' folder is empty or missing, as a disk not yet there.
  yield* Effect.gen(function* () {
    const folders = new Set(botFolders(yield* fs.readDirectory(botsDir)));
    if (folders.size === 0) return;
    const files = (yield* fs.readDirectory(settingsDir)).toSorted();
    for (const file of files) {
      const match = /^(.+)\.json\.orphan-.+$/.exec(file);
      const id = match?.[1];
      if (id === undefined || !folders.has(id) || (yield* fs.exists(settingsPath(id)))) continue;
      const aside = yield* fs
        .readFileString(path.join(settingsDir, file))
        .pipe(Effect.flatMap(decodeSettingsJson), Effect.option);
      const bot = yield* fs
        .readFileString(path.join(botDir(id), BOT_FILE))
        .pipe(Effect.flatMap(decodeBotJson), Effect.option);
      if (
        Option.isSome(aside) &&
        Option.isSome(bot) &&
        aside.value.createdAt === bot.value.createdAt
      ) {
        yield* fs.rename(path.join(settingsDir, file), settingsPath(id));
        yield* Effect.logInfo("settings set aside came back with their bot's folder", { id });
      }
    }
    const at = stamp(yield* nowIso);
    for (const file of yield* fs.readDirectory(settingsDir)) {
      const id = file.endsWith(".json") ? file.slice(0, -".json".length) : undefined;
      if (id === undefined || !isBotId(id) || folders.has(id)) continue;
      yield* fs.rename(settingsPath(id), `${settingsPath(id)}.orphan-${at}`);
      yield* Effect.logInfo("settings of a bot folder that is gone were set aside", { id });
    }
  }).pipe(Effect.ignore);

  // A crash in a share or a new skill's save leaves its staging folder; the next start takes it away.
  yield* Effect.gen(function* () {
    const { bots } = yield* list;
    const dirs = [
      path.join(claudeConfigDir(), SKILLS_DIR),
      ...HOME_SKILL_ROOTS.map(([dir]) => path.join(home, dir, SKILLS_DIR)),
      ...bots.map((bot) => path.join(botDir(bot.id), SKILLS_DIR)),
    ];
    for (const dir of dirs) {
      const entries = yield* fs
        .readDirectory(dir)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const entry of entries.filter((name) => name.startsWith(STAGING_PREFIX))) {
        // An older save swapped folders through `<staging>-old`: when the skill is missing, that
        // is its only copy and goes back. `<staging>` is the prefix, the name, `-` and 6 characters.
        const skill = entry.endsWith("-old")
          ? path.join(dir, entry.slice(STAGING_PREFIX.length, -"-old".length - 7))
          : undefined;
        if (skill !== undefined && !(yield* fs.exists(skill))) {
          yield* fs.rename(path.join(dir, entry), skill).pipe(Effect.ignore);
        } else {
          yield* fs.remove(path.join(dir, entry), { recursive: true }).pipe(Effect.ignore);
        }
      }
    }
  }).pipe(Effect.ignore);

  return Bots.of({
    list,
    get,
    readMemory,
    listSkills,
    skillLibrary,
    skillPlan,
    givenSkillFiles: givenFiles,
    noteUnplanned,
    skillsGiven,
    forgetSkillsGiven,
    readSkill,
    shareSkill,
    readSkillFiles,
    saveSkill,
    notifyLibraryChanged: libraryChanged,
    skillDrafts,
    skillDraft: knownDraft,
    createSkillDraft,
    setSkillDraftTrial,
    skillDraftFile,
    readSkillDraft,
    writeSkillDraft,
    removeSkillDraft,
    clearDraftAgentSettings,
    skillDraftThread,
    setSkillCategory,
    createSkill,
    importSkill,
    remember,
    create,
    update,
    setMainThread,
    setPicture,
    task,
    remove,
    events,
    layout,
    setLayout,
    layoutEvents,
    skillLibraryChanges,
  });
});

export const layer = Layer.effect(Bots, make);
