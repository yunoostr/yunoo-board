// @effect-diagnostics nodeBuiltinImport:off -- folder names come from a hash.
import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import { BOT_SKILL_IMPORT_MAX_BYTES, BOT_SKILL_IMPORT_MAX_FILES } from "@yunoo/contracts";
import type { ProviderAdapterV2BotFolders } from "@yunoo/provider-core/server/ProviderAdapter";

import type { BotTask } from "../bots/Bots.ts";
import { BOTS_CHATS, BOTS_GIVEN } from "./scripts.ts";

const hashed = (text: string, length: number) =>
  NodeCrypto.createHash("sha256").update(text).digest("hex").slice(0, length);

/** This server among those that may share the bots' account. */
export const serverKey = (stateDir: string) => hashed(stateDir, 12);

export const givenServerRoot = (stateDir: string) => `${BOTS_GIVEN}/${serverKey(stateDir)}`;
/** The bot's folder there, which its agent reads and can't write: the server's copies only. */
export const givenRoot = (stateDir: string, botId: string) =>
  `${givenServerRoot(stateDir)}/${botId}`;

/** Where a protected bot reads `file`, the `SKILL.md` of a skill kept outside its own folder. */
export const givenSkillFile = (path: Path.Path, stateDir: string, botId: string, file: string) => {
  const from = path.dirname(file);
  const name = path
    .basename(from)
    .replace(/[^A-Za-z0-9_-]/g, "-")
    .slice(0, 48);
  return `${givenRoot(stateDir, botId)}/shared/${name}-${hashed(from, 12)}/${path.basename(file)}`;
};

/** A file or folder of the owner's, and where a bot under protection reads its copy. */
export type Given = ProviderAdapterV2BotFolders["given"][number];

/** The main chat folder of a bot's, when `cwd` is one: where its agent works under protection. */
export const chatFolder = (
  path: Path.Path,
  config: { readonly botsDir: string; readonly stateDir: string },
  cwd: string,
) => {
  const [botId, chat, ...rest] = path.relative(config.botsDir, path.resolve(cwd)).split(path.sep);
  return botId !== undefined && /^[a-z0-9-]+$/.test(botId) && chat === "chat" && rest.length === 0
    ? {
        botId,
        from: path.resolve(cwd),
        to: `${BOTS_CHATS}/${serverKey(config.stateDir)}/${botId}`,
      }
    : undefined;
};

/** What every thread of a bot reads: its instructions and its memory. */
export const givenBase = (path: Path.Path, stateDir: string, botId: string, botDir: string) => {
  const root = givenRoot(stateDir, botId);
  return ["SOUL.md", "MEMORY.md", "memory"].map((name): Given => ({
    from: path.join(botDir, name),
    to: `${root}/${name}`,
    within: botDir,
  }));
};

/** A bot's task whose paths are the ones its agent can read, and the copies that takes. */
export const givenTask = (path: Path.Path, stateDir: string, task: BotTask) => {
  const botId = task.bot.id;
  const root = givenRoot(stateDir, botId);
  const files: Array<Given> = givenBase(path, stateDir, botId, task.bot.folder);
  const skills = task.skills.map((skill) => {
    const to = `${root}/skills/${skill.name}`;
    files.push({ from: path.dirname(skill.path), to, within: task.bot.folder, skill: true });
    return { ...skill, path: `${to}/${path.basename(skill.path)}` };
  });
  const sharedSkills = task.sharedSkills.map((skill) => {
    const file = givenSkillFile(path, stateDir, botId, skill.path);
    files.push({ from: path.dirname(skill.path), to: path.dirname(file), skill: true });
    return { ...skill, path: file };
  });
  const mapped: BotTask = {
    ...task,
    soulPath: `${root}/SOUL.md`,
    memoryDir: `${root}/memory`,
    memoryIndexPath: `${root}/MEMORY.md`,
    skillsDir: `${root}/skills`,
    skills,
    sharedSkills,
  };
  return { task: mapped, files };
};

/**
 * Makes each `to` a copy of its `from`: regular files only, never a hidden one nor what a link
 * inside leads to; what `from` no longer holds goes. Readable by whoever may enter BOTS_GIVEN,
 * which is the bots alone, and written by the owner's account alone. A file is replaced whole. A
 * skill, whose folder may be a link to anywhere, stops at what an imported one may hold.
 */
export const give = Effect.fn("protect.give")(function* (files: ReadonlyArray<Given>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = Effect.fnUntraced(function* (at: string) {
    yield* fs.makeDirectory(at, { recursive: true });
    yield* fs.chmod(at, 0o755);
  });
  const remove = (at: string) => fs.remove(at, { recursive: true, force: true });
  interface Room {
    files: number;
    bytes: number;
  }
  const copy: (
    from: string,
    to: string,
    room: Room,
  ) => Effect.Effect<void, PlatformError.PlatformError> = Effect.fnUntraced(
    function* (from, to, room) {
      const info = yield* fs.stat(from);
      const there = yield* fs.stat(to).pipe(Effect.option);
      if (info.type === "Directory") {
        if (Option.isSome(there) && there.value.type !== "Directory") yield* remove(to);
        yield* folder(to);
        const kept = new Set<string>();
        for (const name of (yield* fs.readDirectory(from)).toSorted()) {
          if (name.startsWith(".")) continue;
          const entry = path.join(from, name);
          // A link, or an entry gone since: neither is given.
          const real = yield* fs.realPath(entry).pipe(Effect.option);
          if (Option.isNone(real) || real.value !== entry) continue;
          const { type, size } = yield* fs.stat(entry);
          if (type !== "File" && type !== "Directory") continue;
          room.files -= 1;
          if (type === "File") room.bytes -= Number(size);
          if (room.files < 0 || room.bytes < 0) break;
          kept.add(name);
          yield* copy(entry, path.join(to, name), room);
        }
        for (const name of yield* fs.readDirectory(to)) {
          if (!kept.has(name)) yield* remove(path.join(to, name));
        }
        return;
      }
      if (info.type !== "File") return;
      const mode = (info.mode & 0o100) === 0 ? 0o644 : 0o755;
      const mtime = Option.getOrUndefined(info.mtime);
      if (
        Option.isSome(there) &&
        there.value.type === "File" &&
        there.value.size === info.size &&
        (there.value.mode & 0o777) === mode &&
        mtime !== undefined &&
        Option.getOrUndefined(there.value.mtime)?.getTime() === mtime.getTime()
      ) {
        return;
      }
      if (Option.isSome(there) && there.value.type !== "File") yield* remove(to);
      const partial = `${to}.partial`;
      yield* fs.copyFile(from, partial);
      yield* fs.chmod(partial, mode);
      if (mtime !== undefined) yield* fs.utimes(partial, mtime, mtime);
      yield* fs.rename(partial, to);
    },
  );
  for (const { from, to, within, skill } of files) {
    const real = yield* fs.realPath(from).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound" ? Effect.succeedNone : Effect.fail(error),
      }),
    );
    const root = within === undefined ? undefined : yield* fs.realPath(within);
    const inside =
      Option.isSome(real) && (root === undefined || real.value.startsWith(root + path.sep));
    if (Option.isSome(real) && !inside) {
      yield* Effect.logWarning("A bot's file that leads out of its folder isn't given to it.", {
        file: from,
      });
    }
    if (Option.isNone(real) || !inside) {
      yield* remove(to);
      continue;
    }
    yield* folder(path.dirname(to));
    const room =
      skill === true
        ? { files: BOT_SKILL_IMPORT_MAX_FILES, bytes: BOT_SKILL_IMPORT_MAX_BYTES }
        : { files: Infinity, bytes: Infinity };
    yield* copy(real.value, to, room);
    if (room.files < 0 || room.bytes < 0) {
      yield* Effect.logWarning(
        "A skill too large to give whole to a protected bot was cut short.",
        {
          skill: from,
        },
      );
    }
  }
});
