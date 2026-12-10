import {
  Bot,
  BOT_AVATAR_FILES,
  BOT_MEMORY_MAX_CHARS,
  BOT_PICTURE_MAX_BYTES,
  BotId,
  BotFileInvalidError,
  BotNotFoundError,
  BotPictureRejectedError,
  BotStorageError,
  type BotCreateInput,
  type BotDetails,
  type BotEvent,
  type BotList,
  type BotReadMemoryInput,
  type BotPicture,
  type BotSetPictureInput,
  type BotUpdateInput,
  type BrokenBot,
  DEFAULT_RUNTIME_MODE,
} from "@yunoo/contracts";
import { writeFileStringAtomically } from "@yunoo/shared/atomicWrite";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { parseBase64DataUrl } from "../imageMime.ts";

const BOT_FILE = "bot.json";
const SOUL_FILE = "SOUL.md";
const MEMORY_FILE = "MEMORY.md";
const TRASH_DIR = ".trash";

const decodeBotJson = Schema.decodeEffect(Schema.fromJsonString(Bot));
const encodeBot = Schema.encodeSync(Bot);
const isBotId = Schema.is(BotId);

// Windows cannot create a folder with one of these names, whatever the extension.
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

const botIdFromName = (name: string) => {
  const slug =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 48)
      .replace(/^-+|-+$/g, "") || "bot";
  return WINDOWS_RESERVED_NAME.test(slug) ? `${slug}-bot` : slug;
};

/** Reads the format from the bytes themselves; the data URL's declared type is the client's claim. */
const pictureFile = (bytes: Uint8Array): (typeof BOT_AVATAR_FILES)[number] | undefined => {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "avatar.png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "avatar.jpg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "avatar.webp";
  return undefined;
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
  const file = pictureFile(bytes);
  if (file === undefined) {
    return yield* new BotPictureRejectedError({ reason: "unsupported-format" });
  }
  return { bytes, file };
});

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
}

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
    readonly create: (input: BotCreateInput) => Effect.Effect<Bot, BotStorageError>;
    readonly update: (
      input: BotUpdateInput,
    ) => Effect.Effect<Bot, BotNotFoundError | BotFileInvalidError | BotStorageError>;
    readonly setPicture: (
      input: BotSetPictureInput,
    ) => Effect.Effect<
      Bot,
      BotNotFoundError | BotFileInvalidError | BotPictureRejectedError | BotStorageError
    >;
    readonly task: (
      id: BotId,
    ) => Effect.Effect<BotTask, BotNotFoundError | BotFileInvalidError | BotStorageError>;
    /** Moves the folder to `.trash/<id>-<date>`; nothing is erased. */
    readonly remove: (id: BotId) => Effect.Effect<void, BotNotFoundError | BotStorageError>;
    /** The whole list first, then each change. */
    readonly events: Stream.Stream<BotEvent, BotStorageError>;
  }
>()("yunoo/bots/Bots") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { botsDir } = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  // ponytail: one lock for every bot write; per-bot locks if writes ever contend.
  const writeLock = yield* Semaphore.make(1);
  const changes = yield* PubSub.unbounded<BotEvent>();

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
    return { ...bot, id };
  });

  const botJson = (bot: Bot) => `${JSON.stringify(encodeBot(bot), null, 2)}\n`;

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
    const content = yield* fs
      .readFileString(resolved)
      .pipe(Effect.mapError(storageError("read", id)));
    return content.slice(0, BOT_MEMORY_MAX_CHARS);
  });

  const task: Bots["Service"]["task"] = Effect.fn("Bots.task")(function* (id) {
    const bot = yield* get(id);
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
    return {
      bot,
      soulPath: path.join(botDir(id), SOUL_FILE),
      skillsDir,
      memoryDir: path.join(botDir(id), "memory"),
      memoryIndexPath: path.join(botDir(id), MEMORY_FILE),
      memoryIndex,
      skills,
    };
  });

  const create: Bots["Service"]["create"] = Effect.fn("Bots.create")(function* (input) {
    return yield* locked(
      Effect.gen(function* () {
        yield* fs.makeDirectory(botsDir, { recursive: true });
        const taken = new Set(yield* fs.readDirectory(botsDir));
        const base = botIdFromName(input.name);
        let id = base;
        for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
        const now = yield* nowIso;
        const bot: Bot = {
          id: id as BotId,
          name: input.name,
          role: input.role ?? "",
          picture: input.picture ?? { kind: "yunoo", color: "#5b7cf6", accessory: "glasses" },
          projects: input.projects ?? [],
          model: input.model ?? null,
          effort: input.effort ?? null,
          permissions: input.permissions ?? DEFAULT_RUNTIME_MODE,
          skills: input.skills ?? [],
          createdAt: now,
          updatedAt: now,
        };
        // Built beside its final place and renamed in, so a crash never leaves half a bot.
        const staging = yield* fs.makeTempDirectory({ directory: botsDir, prefix: ".new-" });
        yield* Effect.gen(function* () {
          yield* fs.writeFileString(path.join(staging, BOT_FILE), botJson(bot));
          yield* fs.writeFileString(path.join(staging, SOUL_FILE), input.instructions ?? "");
          yield* fs.writeFileString(path.join(staging, MEMORY_FILE), "");
          yield* fs.makeDirectory(path.join(staging, "memory"));
          yield* fs.makeDirectory(path.join(staging, "skills"));
          yield* fs.rename(staging, botDir(id));
        }).pipe(Effect.onError(() => fs.remove(staging, { recursive: true }).pipe(Effect.ignore)));
        yield* publish({ type: "upserted", bot });
        return bot;
      }).pipe(Effect.mapError(storageError("write"))),
    );
  });

  const update: Bots["Service"]["update"] = Effect.fn("Bots.update")(function* ({
    id,
    instructions,
    ...fields
  }) {
    return yield* locked(
      Effect.gen(function* () {
        const bot: Bot = { ...(yield* readBot(id)), ...fields, updatedAt: yield* nowIso };
        if (instructions === undefined) {
          yield* writeAtomically(id, BOT_FILE, botJson(bot));
        } else {
          const soulPath = path.join(botDir(id), SOUL_FILE);
          const previous = yield* fs.readFileString(soulPath).pipe(Effect.orElseSucceed(() => ""));
          yield* writeAtomically(id, SOUL_FILE, instructions);
          // A failed call must leave the bot as it was, so SOUL.md goes back when bot.json fails.
          yield* writeAtomically(id, BOT_FILE, botJson(bot)).pipe(
            Effect.tapError(() => writeAtomically(id, SOUL_FILE, previous).pipe(Effect.ignore)),
          );
        }
        yield* publish({ type: "upserted", bot });
        return bot;
      }),
    );
  });

  const setPicture: Bots["Service"]["setPicture"] = Effect.fn("Bots.setPicture")(function* (input) {
    const image =
      input.picture.kind === "image" ? yield* decodePicture(input.picture.dataUrl) : undefined;
    return yield* locked(
      Effect.gen(function* () {
        const current = yield* readBot(input.id);
        const dir = botDir(input.id);
        let picture: BotPicture;
        if (image === undefined) {
          picture = input.picture.kind === "yunoo" ? input.picture : current.picture;
        } else {
          const target = path.join(dir, image.file);
          yield* fs.writeFile(`${target}.tmp`, image.bytes);
          yield* fs.rename(`${target}.tmp`, target);
          picture = { kind: "image", file: image.file };
        }
        const bot: Bot = { ...current, picture, updatedAt: yield* nowIso };
        yield* writeAtomically(input.id, BOT_FILE, botJson(bot));
        for (const file of BOT_AVATAR_FILES) {
          if (picture.kind === "image" && picture.file === file) continue;
          yield* fs.remove(path.join(dir, file), { force: true });
        }
        yield* publish({ type: "upserted", bot });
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
        const stamp = (yield* nowIso).replace(/[:.]/g, "-");
        yield* fs.rename(botDir(id), path.join(trash, `${id}-${stamp}`));
        yield* publish({ type: "removed", id });
      }).pipe(
        Effect.catchTags({
          PlatformError: (error) => Effect.fail(storageError("delete", id)(error)),
        }),
      ),
    );
  });

  const events: Bots["Service"]["events"] = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changes);
      const snapshot = yield* list;
      const first: BotEvent = { type: "snapshot", list: snapshot };
      return Stream.make(first).pipe(Stream.concat(Stream.fromSubscription(subscription)));
    }),
  );

  return Bots.of({
    list,
    get,
    readMemory,
    create,
    update,
    setPicture,
    task,
    remove,
    events,
  });
});

export const layer = Layer.effect(Bots, make);
