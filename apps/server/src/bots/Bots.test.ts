import {
  BOT_ACCESSORIES,
  type Bot,
  BOT_MEMORY_MAX_CHARS,
  BOT_PICTURE_MAX_BYTES,
  BotGroupId,
  type BotId,
  BotMemoryPath,
  BotSkillName,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@yunoo/contracts";
import { botLookOf, botPictureOf } from "@yunoo/shared/botLook";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@yunoo/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as BotAppAccess from "../composio/BotAppAccess.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Bots from "./Bots.ts";
import { botDisabledSkills, botInstructions } from "./botTask.ts";

const isSkillName = Schema.is(BotSkillName);

const layerBots = () =>
  Bots.layer.pipe(
    Layer.provideMerge(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-bots-test-" })),
    ),
  );

const layerBotsAt = (home: string) =>
  Bots.layer.pipe(
    Layer.provideMerge(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-bots-test-" })),
    ),
    Layer.provide(Layer.succeed(HostProcess.HomeDirectory, home)),
    Layer.provide(Layer.succeed(HostProcess.Environment, {})),
  );

const writeSkill = (root: string, relative: string, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(root, relative, name);
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
  });

const pngDataUrl = (size: number) => {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
};

const settingsFile = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  return (id: string) => Effect.succeed(path.join(stateDir, "bot-settings", `${id}.json`));
});

const botFolder = (id: string) =>
  Effect.gen(function* () {
    const { botsDir } = yield* ServerConfig.ServerConfig;
    return (yield* Path.Path).join(botsDir, id);
  });

it.layer(NodeServices.layer)("Bots", (it) => {
  it.effect("creates the bot folder and reads back the same values", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const created = yield* bots.create({
        name: "Arthur",
        role: "Web developer",
        picture: { kind: "yunoo", color: "#3fb8a1", accessory: "headphones" },
        instructions: "Ship small pull requests.",
        projects: [ProjectId.make("project-1")],
        model: { instanceId: ProviderInstanceId.make("claude"), model: "claude-opus-5-5" },
        effort: "high",
      });
      assert.strictEqual(created.id, "arthur");

      const read = yield* bots.get(created.id);
      assert.deepStrictEqual(read, {
        ...created,
        instructions: "Ship small pull requests.",
        folder: yield* botFolder("arthur"),
      });

      const dir = yield* botFolder("arthur");
      assert.deepStrictEqual((yield* fs.readDirectory(dir)).toSorted(), [
        "MEMORY.md",
        "SOUL.md",
        "bot.json",
        "memory",
        "skills",
      ]);
      assert.strictEqual(yield* fs.readFileString(path.join(dir, "MEMORY.md")), "");
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("gives a task the bot's identity, memory and only its own skills", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const created = yield* bots.create({
        name: "Arthur",
        role: "Web developer",
        instructions: "Ship small pull requests.",
        skills: ["grill-me"],
      });
      const dir = yield* botFolder(created.id);
      yield* fs.writeFileString(path.join(dir, "MEMORY.md"), "- 2026-12-10 [signup](memory/a.md)");
      for (const folder of ["review", "Not A Slug", "empty"]) {
        yield* fs.makeDirectory(path.join(dir, "skills", folder), { recursive: true });
      }
      yield* fs.writeFileString(path.join(dir, "skills", "review", "SKILL.md"), "# Review");
      yield* fs.writeFileString(path.join(dir, "skills", "Not A Slug", "SKILL.md"), "# Bad");

      const task = yield* bots.task(created.id);
      assert.deepStrictEqual(
        task.skills.map((skill) => skill.name),
        ["review"],
      );
      const prompt = botInstructions(task, [
        { id: "camille" as BotId, name: "Camille", role: "Reviewer" },
      ]);
      const order = [
        "You are Arthur, Web developer",
        "Ship small pull requests.",
        task.memoryIndexPath,
        "2026-12-10 [signup]",
        "</memory>\n\n<automations>",
        path.join(dir, "skills", "review", "SKILL.md"),
        "- Camille (camille): Reviewer",
      ].map((text) => prompt.indexOf(text));
      assert.deepStrictEqual(
        order,
        order.toSorted((a, b) => a - b),
      );
      assert.isFalse(order.includes(-1));
      assert.include(prompt, "call the `remember` tool");
      for (const name of ["schedule_task", "list_scheduled_tasks", "delete_scheduled_task"]) {
        assert.include(prompt, `\`${name}\``);
      }
      assert.include(prompt, "`bindToCurrentThread: false`");
      assert.include(prompt, "the `send_to_bot` tool");
      assert.include(prompt, "Put the question itself in `question`");
      assert.include(prompt, "Decide yourself what is technical or easy to undo");
      assert.include(prompt, "This never cancels what your instructions tell you to ask");
      assert.include(
        prompt,
        "Merge a pull request only if your instructions or the user say you may.",
      );
      assert.include(prompt, "names one as bot:<id>");
      assert.notInclude(botInstructions(task, []), "<team>");
      // A thread writing a skill draft says what to do with the user's sentence.
      assert.include(botInstructions(task, [], [], { skillDraft: true }), "<skill_draft>");
      assert.notInclude(botInstructions(task, []), "<automation_draft>");
      assert.include(botInstructions(task, [], [], { automationDraft: true }), "yunoo_automations");
      assert.notInclude(botInstructions(task, []), "<skill_draft>");
      assert.notInclude(botInstructions(task, []), "<projects>");
      assert.notInclude(botInstructions(task, []), "<github>");
      assert.include(botInstructions(task, [], [], { isProtected: true }), "<github>");
      assert.notInclude(prompt, "<shared_skills>");
      assert.notInclude(prompt, "<main_chat>");
      // Only the bot's main chat hands its work out to threads, without asking.
      assert.include(
        botInstructions(task, [], [], { mainChat: true }),
        "start one thread for each with `create_threads`, without asking the user first",
      );
      // Codex and omp load those folders themselves.
      assert.notInclude(
        botInstructions({ ...task, sharedSkills: [{ name: "x", path: "/x/SKILL.md" }] }, []),
        "<shared_skills>",
      );
      const shared = { name: "deploy", path: "/home/user/.agents/skills/deploy/SKILL.md" };
      assert.include(
        botInstructions({ ...task, sharedSkills: [shared] }, [], [], { sharedSkills: true }),
        `<shared_skills>\nSkills you have switched on that live in the folders of other tools. Read a skill's file before you use it:\n- deploy: ${shared.path}`,
      );
      const withProjects = botInstructions(task, [], [{ id: "p-1", title: "yunoo-board" }]);
      assert.include(withProjects, "- yunoo-board (p-1)");
      assert.include(withProjects, "Never edit a project's main checkout");
      assert.include(withProjects, "call `yunoo_thread_launch` with its projectId");
      // The main chat is never told to launch with `yunoo_thread_launch`, whose threads do not report back.
      const mainChat = botInstructions(task, [], [{ id: "p-1", title: "yunoo-board" }], {
        mainChat: true,
      });
      assert.include(
        mainChat,
        "names one as project:<id>, start that work with `create_threads` and its projectId",
      );
      assert.notInclude(mainChat, "call `yunoo_thread_launch`");
      assert.deepStrictEqual(botDisabledSkills(task, ["grill-me", "Review", "prepare-pr"]), [
        "prepare-pr",
      ]);
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("updates one field without touching the others", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const created = yield* bots.create({
        name: "Camille",
        role: "Reviewer",
        instructions: "Be kind.",
      });
      const updated = yield* bots.update({ id: created.id, role: "Code reviewer" });
      const read = yield* bots.get(created.id);
      assert.deepStrictEqual(read, {
        ...created,
        role: "Code reviewer",
        updatedAt: updated.updatedAt,
        instructions: "Be kind.",
        folder: yield* botFolder(created.id),
      });
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("keeps the owner's order and groups, once per bot, apart from the bots", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const arthur = yield* bots.create({ name: "Arthur" });
      const camille = yield* bots.create({ name: "Camille" });
      assert.deepStrictEqual(yield* bots.layout, { ungrouped: [], groups: [] });

      const group = BotGroupId.make("pole");
      const saved = yield* bots.setLayout({
        ungrouped: [camille.id, camille.id],
        groups: [{ id: group, name: "Dev", botIds: [arthur.id, camille.id] }],
      });
      assert.deepStrictEqual(saved, {
        ungrouped: [camille.id],
        groups: [{ id: group, name: "Dev", botIds: [arthur.id] }],
      });
      assert.deepStrictEqual(yield* bots.layout, saved);
      // The layout file sits in the bots folder without being listed as a bot.
      const list = yield* bots.list;
      assert.deepStrictEqual(
        list.bots.map((bot) => bot.id),
        [arthur.id, camille.id],
      );
      assert.deepStrictEqual(list.broken, []);
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("gives two bots with the same name different ids", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const first = yield* bots.create({ name: "Arthur" });
      const second = yield* bots.create({ name: "Arthur" });
      const accented = yield* bots.create({ name: "Étienne Dupont" });
      assert.deepStrictEqual(
        [first.id, second.id, accented.id],
        ["arthur", "arthur-2", "etienne-dupont"],
      );
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("suffixes ids that Windows reserves", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const ids = [];
      for (const name of ["Con", "NUL", "com1", "Aux", "New"])
        ids.push((yield* bots.create({ name })).id);
      assert.deepStrictEqual(ids, ["con-bot", "nul-bot", "com1-bot", "aux-bot", "new-bot"]);
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("leaves SOUL.md as it was when bot.json cannot be written", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Arthur", instructions: "Before." });
      const dir = yield* botFolder(id);
      // bot.json read from a folder nobody can write to: its write fails, SOUL.md's does not.
      const locked = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-locked-" });
      yield* fs.rename(path.join(dir, "bot.json"), path.join(locked, "bot.json"));
      yield* fs.symlink(path.join(locked, "bot.json"), path.join(dir, "bot.json"));
      yield* fs.chmod(locked, 0o555);
      yield* Effect.addFinalizer(() => fs.chmod(locked, 0o755).pipe(Effect.ignore));
      const failed = yield* bots.update({ id, instructions: "After." }).pipe(Effect.flip);
      assert.strictEqual(failed._tag, "BotStorageError");
      assert.strictEqual(yield* fs.readFileString(path.join(dir, "SOUL.md")), "Before.");
    }).pipe(Effect.scoped, Effect.provide(layerBots())),
  );

  it.effect("accepts a small PNG and refuses large or other images", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Thomas" });

      const tooLarge = yield* bots
        .setPicture({
          id,
          picture: { kind: "image", dataUrl: pngDataUrl(BOT_PICTURE_MAX_BYTES + 1) },
        })
        .pipe(Effect.flip);
      assert.strictEqual(tooLarge.message, "The picture is larger than 2 MB.");

      const gif = `data:image/png;base64,${Buffer.from("GIF89a-not-a-png").toString("base64")}`;
      const wrongFormat = yield* bots
        .setPicture({ id, picture: { kind: "image", dataUrl: gif } })
        .pipe(Effect.flip);
      assert.strictEqual(wrongFormat.message, "The picture must be a PNG, JPEG or WebP image.");

      const withImage = yield* bots.setPicture({
        id,
        picture: { kind: "image", dataUrl: pngDataUrl(BOT_PICTURE_MAX_BYTES) },
      });
      assert.deepStrictEqual(withImage.picture, { kind: "image", file: "avatar.png" });
      const avatar = path.join(yield* botFolder(id), "avatar.png");
      assert.strictEqual(Number((yield* fs.stat(avatar)).size), BOT_PICTURE_MAX_BYTES);

      const yunoo = { kind: "yunoo", color: "#e5534b", accessory: "hardhat" } as const;
      assert.deepStrictEqual((yield* bots.setPicture({ id, picture: yunoo })).picture, yunoo);
      assert.isFalse(yield* fs.exists(avatar));
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("keeps the photo a bot had when the new one cannot be saved", () => {
    let full = false;
    const failing = Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (fs) => ({
        ...fs,
        rename: (from: string, to: string) =>
          full && to.endsWith("bot.json") ? fs.rename(`${from}.gone`, to) : fs.rename(from, to),
      })),
    );
    return Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Lila" });
      const photo = (size: number) =>
        bots.setPicture({ id, picture: { kind: "image", dataUrl: pngDataUrl(size) } });
      const before = yield* photo(100);
      full = true;
      assert.strictEqual((yield* photo(200).pipe(Effect.flip))._tag, "BotStorageError");
      full = false;
      const dir = yield* botFolder(id);
      assert.strictEqual(Number((yield* fs.stat(path.join(dir, "avatar.png"))).size), 100);
      const { instructions: _instructions, folder: _folder, ...after } = yield* bots.get(id);
      assert.deepStrictEqual(after, before);
    }).pipe(Effect.provide(layerBots().pipe(Layer.provide(failing))));
  });

  it.effect("changes the face of a bot and nothing else", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const { id } = yield* bots.create({
        name: "Zoé",
        role: "English lessons",
        instructions: "Teach.",
        skills: ["grill-me"],
        permissions: "approval-required",
      });
      // Another device renames the bot while its face is being composed here.
      yield* bots.update({ id, name: "Zoë", role: "Spanish lessons", instructions: "Listen." });
      const { picture: _picture, updatedAt: _updatedAt, ...before } = yield* bots.get(id);
      const look = { shape: "hand", color: "#f3cb3e", accessory: "cap" } as const;
      for (const next of [
        { ...botPictureOf(look), look },
        { kind: "image", dataUrl: pngDataUrl(100) } as const,
        { ...botPictureOf(look), look },
      ]) {
        yield* bots.setPicture({ id, picture: next });
        const { picture: saved, updatedAt: _savedAt, ...after } = yield* bots.get(id);
        assert.deepStrictEqual(after, before);
        assert.deepStrictEqual(
          saved,
          next.kind === "image"
            ? { kind: "image", file: "avatar.png" }
            : { kind: "yunoo", color: "#f08a3c", accessory: "hardhat", look },
        );
      }
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("moves a deleted bot to the trash", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { botsDir } = yield* ServerConfig.ServerConfig;
      const { id } = yield* bots.create({ name: "Arthur", instructions: "Keep me." });
      yield* bots.remove(id);

      assert.isFalse(yield* fs.exists(path.join(botsDir, id)));
      const [trashed] = yield* fs.readDirectory(path.join(botsDir, ".trash"));
      assert.match(trashed ?? "", /^arthur-\d{4}-\d{2}-\d{2}T/);
      assert.strictEqual(
        yield* fs.readFileString(path.join(botsDir, ".trash", trashed ?? "", "SOUL.md")),
        "Keep me.",
      );
      assert.strictEqual((yield* bots.get(id).pipe(Effect.flip))._tag, "BotNotFoundError");
      assert.deepStrictEqual(yield* bots.list, { bots: [], broken: [] });
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("lists the other bots when one bot.json is broken", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const good = yield* bots.create({ name: "Arthur" });
      const bad = yield* bots.create({ name: "Thomas" });
      yield* fs.writeFileString(path.join(yield* botFolder(bad.id), "bot.json"), "{ not json");
      yield* fs.makeDirectory(path.join(yield* botFolder("Not A Bot")));

      assert.deepStrictEqual(yield* bots.list, {
        bots: [good],
        broken: [{ id: "Not A Bot" }, { id: "thomas" }],
      });
      const error = yield* bots.get(bad.id).pipe(Effect.flip);
      assert.strictEqual(error.message, "The bot.json of bot thomas is not valid.");
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("streams the list, then each change", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const existing = yield* bots.create({ name: "Arthur" });
      const subscribed = yield* Deferred.make<void>();
      const fiber = yield* bots.events.pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.take(4),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      const created = yield* bots.create({ name: "Camille" });
      const updated = yield* bots.update({ id: created.id, role: "Designer" });
      yield* bots.remove(created.id);

      assert.deepStrictEqual(yield* Fiber.join(fiber), [
        { type: "snapshot", list: { bots: [existing], broken: [] } },
        { type: "upserted", bot: created },
        { type: "upserted", bot: updated },
        { type: "removed", id: "camille" as BotId },
      ]);
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("draws the accessory at creation, whatever the role, and never again", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const created = yield* Effect.forEach(Array.from({ length: 40 }), () =>
        bots.create({ name: "Camille", role: "Designer" }),
      );
      const accessories = created.map(
        ({ picture }) => picture.kind === "yunoo" && botLookOf(picture).accessory,
      );
      assert.sameMembers(
        [...new Set(accessories)],
        BOT_ACCESSORIES.filter((accessory) => accessory !== "none"),
      );
      const [{ id, picture }] = created as [Bot];
      assert.deepStrictEqual((yield* bots.get(id)).picture, picture);
      yield* bots.update({ id, name: "Lou" });
      yield* bots.update({ id, role: "Backend developer" });
      assert.deepStrictEqual((yield* bots.get(id)).picture, picture);
    }).pipe(Random.withSeed("accessories"), Effect.provide(layerBots())),
  );

  it.effect("lists a bot with a look it does not know, and keeps it through every save", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Camille" });
      const file = path.join(yield* botFolder(id), "bot.json");
      const decodeFile = Schema.decodeEffect(
        Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
      );
      const readFile = fs.readFileString(file).pipe(Effect.flatMap(decodeFile));
      const look = { shape: "star", color: "#c9b5f8", accessory: "crown", pattern: "dots" };
      yield* fs.writeFileString(
        file,
        JSON.stringify({
          ...(yield* readFile),
          picture: { kind: "yunoo", color: "#38a8f5", accessory: "beret", look },
        }),
      );
      const picture = { kind: "yunoo", color: "#8b5cf6", accessory: "beret", look } as const;
      const listed = yield* bots.list;
      assert.deepStrictEqual(listed.broken, []);
      assert.deepStrictEqual(listed.bots[0]?.picture, picture);

      yield* bots.update({ id, role: "Designer" });
      assert.deepStrictEqual((yield* readFile).picture, picture);
      // An older app picks another accessory: it knows neither the shape nor the real color.
      yield* bots.setPicture({
        id,
        picture: { kind: "yunoo", color: "#8b5cf6", accessory: "hardhat" },
      });
      assert.deepStrictEqual((yield* readFile).picture, {
        ...picture,
        accessory: "hardhat",
        look: { shape: "star", color: "#c9b5f8", pattern: "dots" },
      });
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("reads the memory index and notes, and nothing outside memory/", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Arthur" });
      const dir = yield* botFolder(id);
      const read = (file: string) => bots.readMemory({ id, path: BotMemoryPath.make(file) });

      assert.strictEqual(yield* read("MEMORY.md"), "");
      yield* fs.writeFileString(path.join(dir, "MEMORY.md"), "- [Form](memory/form.md)\n");
      yield* fs.writeFileString(path.join(dir, "memory", "form.md"), "Field names.");
      assert.strictEqual(yield* read("MEMORY.md"), "- [Form](memory/form.md)\n");
      assert.strictEqual(yield* read("memory/form.md"), "Field names.");
      assert.strictEqual((yield* read("memory/gone.md").pipe(Effect.flip))._tag, "BotStorageError");

      yield* fs.symlink(path.join(dir, "SOUL.md"), path.join(dir, "memory", "soul.md"));
      assert.strictEqual(
        (yield* read("memory/soul.md").pipe(Effect.flip))._tag,
        "BotNotFoundError",
      );
      assert.strictEqual(
        (yield* bots
          .readMemory({ id: "nobody" as BotId, path: BotMemoryPath.make("MEMORY.md") })
          .pipe(Effect.flip))._tag,
        "BotNotFoundError",
      );

      const isPath = Schema.is(BotMemoryPath);
      for (const refused of [
        "bot.json",
        "SOUL.md",
        "memory/../bot.json",
        "memory/a/b.md",
        "../x/MEMORY.md",
        "/etc/passwd",
        "memory/.hidden",
        "memory/",
      ]) {
        assert.isFalse(isPath(refused), refused);
      }
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("creates a skill, enables it and refuses a second one with the same name", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const bot = yield* bots.create({ name: "Arthur" });
      const skill = yield* bots.createSkill({
        id: bot.id,
        name: BotSkillName.make("review"),
        description: "Review: a pull request",
      });
      assert.strictEqual(skill.source, "bot");
      assert.include(yield* fs.readFileString(skill.path), "name: review");
      assert.deepStrictEqual((yield* bots.get(bot.id)).skills, ["review"]);
      assert.deepStrictEqual(
        (yield* bots.listSkills({ id: bot.id, projectRoots: [] })).filter(
          (listed) => listed.source === "bot",
        ),
        [{ ...skill, description: "Review: a pull request", origin: "bot" }],
      );
      const again = yield* bots
        .createSkill({ id: bot.id, name: BotSkillName.make("review"), description: "" })
        .pipe(Effect.flip);
      assert.strictEqual(again._tag, "BotSkillRejectedError");
      assert.isFalse(isSkillName("../etc"));
      assert.isFalse(isSkillName("a/b"));
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("imports a skill folder and refuses links, missing SKILL.md and odd names", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bot = yield* bots.create({ name: "Arthur" });
      const source = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-src-" });
      const reason = (folder: string) =>
        bots.importSkill({ id: bot.id, folder }).pipe(
          Effect.flip,
          Effect.map((error) =>
            error._tag === "BotSkillRejectedError" ? error.reason : error._tag,
          ),
        );

      const good = path.join(source, "deploy");
      yield* fs.makeDirectory(path.join(good, "scripts"), { recursive: true });
      yield* fs.writeFileString(
        path.join(good, "SKILL.md"),
        "---\nname: deploy\ndescription: Ship it\n---\n",
      );
      yield* fs.writeFileString(path.join(good, "scripts", "run.sh"), "echo hi\n");
      const imported = yield* bots.importSkill({ id: bot.id, folder: good });
      assert.strictEqual(imported.name, "deploy");
      assert.strictEqual(imported.description, "Ship it");
      assert.strictEqual(
        yield* fs.readFileString(path.join(path.dirname(imported.path), "scripts", "run.sh")),
        "echo hi\n",
      );
      assert.deepStrictEqual((yield* bots.get(bot.id)).skills, ["deploy"]);
      assert.strictEqual(yield* reason(good), "exists");

      const linked = path.join(source, "linked");
      yield* fs.makeDirectory(linked);
      yield* fs.writeFileString(path.join(linked, "SKILL.md"), "x");
      yield* fs.symlink(path.join(good, "SKILL.md"), path.join(linked, "other.md"));
      assert.strictEqual(yield* reason(linked), "unsafe-link");

      const empty = path.join(source, "empty");
      yield* fs.makeDirectory(empty);
      assert.strictEqual(yield* reason(empty), "not-a-skill");
      assert.strictEqual(yield* reason(path.join(source, "missing")), "not-a-skill");
      assert.strictEqual(yield* reason("relative/skill"), "not-a-skill");

      const odd = path.join(source, "My Skill");
      yield* fs.makeDirectory(odd);
      yield* fs.writeFileString(path.join(odd, "SKILL.md"), "x");
      assert.strictEqual(yield* reason(odd), "invalid-name");

      const big = path.join(source, "big");
      yield* fs.makeDirectory(big);
      yield* fs.writeFileString(path.join(big, "SKILL.md"), "x");
      yield* fs.writeFile(path.join(big, "data.bin"), new Uint8Array(5 * 1024 * 1024 + 1));
      assert.strictEqual(yield* reason(big), "too-large");
    }).pipe(Effect.scoped, Effect.provide(layerBots())),
  );

  it.effect("lists the skills of the bot and of the project folders", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bot = yield* bots.create({ name: "Arthur" });
      const project = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-project-" });
      yield* fs.makeDirectory(path.join(project, ".claude", "skills", "lint"), { recursive: true });
      yield* fs.writeFileString(
        path.join(project, ".claude", "skills", "lint", "SKILL.md"),
        "---\nname: lint\ndescription: >\n  Run the\n  linter\n---\n",
      );
      yield* fs.makeDirectory(path.join(project, ".claude", "skills", "notes"), {
        recursive: true,
      });
      const skills = yield* bots.listSkills({ id: bot.id, projectRoots: [project] });
      assert.deepStrictEqual(
        skills
          .filter((skill) => skill.source === "project")
          .map(({ name, description }) => ({ name, description })),
        [{ name: "lint", description: "Run the linter" }],
      );
    }).pipe(Effect.scoped, Effect.provide(layerBots())),
  );

  it.effect("lists the skills of .agents and .omp once by name, each with its origin", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bot = yield* bots.create({ name: "Arthur" });
      const project = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-project-" });
      for (const [dir, name] of [
        [".agents", "deploy"],
        [".omp", "deploy"],
        [".omp", "triage"],
      ] as const) {
        yield* fs.makeDirectory(path.join(project, dir, "skills", name), { recursive: true });
        yield* fs.writeFileString(path.join(project, dir, "skills", name, "SKILL.md"), "# Skill");
      }
      const skills = yield* bots.listSkills({ id: bot.id, projectRoots: [project] });
      assert.deepStrictEqual(
        skills
          .filter((skill) => skill.source === "project")
          .map(({ name, source, origin }) => ({ name, source, origin })),
        [
          { name: "deploy", source: "project", origin: "project" },
          { name: "triage", source: "project", origin: "project" },
        ],
      );
    }).pipe(Effect.scoped, Effect.provide(layerBots())),
  );

  it.effect("lists the skills of ~/.agents, ~/.codex and ~/.omp/agent once, ~/.claude first", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      for (const [relative, name] of [
        [".claude/skills", "review"],
        [".agents/skills", "review"],
        [".agents/skills", "deploy"],
        [".codex/skills", "codexy"],
        [".omp/agent/skills", "ompy"],
      ] as const) {
        yield* writeSkill(home, relative, name);
      }
      return yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const bot = yield* bots.create({ name: "Arthur" });
        const skills = yield* bots.listSkills({ id: bot.id, projectRoots: [] });
        assert.deepStrictEqual(
          skills.map(({ name, origin }) => ({ name, origin })),
          [
            { name: "review", origin: "claude" },
            { name: "deploy", origin: "agents" },
            { name: "codexy", origin: "codex" },
            { name: "ompy", origin: "omp" },
          ],
        );
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("gives a bot only its checked skills Claude cannot find by itself", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      const project = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-project-" });
      for (const [root, relative, name] of [
        [home, ".claude/skills", "review"],
        [home, ".agents/skills", "review"],
        [home, ".agents/skills", "deploy"],
        [home, ".codex/skills", "codexy"],
        [home, ".omp/agent/skills", "unchecked"],
        [project, ".agents/skills", "projected"],
        [project, ".omp/skills", "deploy"],
        [project, ".claude/skills", "native"],
        [project, ".codex/skills", "native"],
      ] as const) {
        yield* writeSkill(root, relative, name);
      }
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const none = yield* bots.create({ name: "Empty" });
        assert.deepStrictEqual((yield* bots.task(none.id, [project])).sharedSkills, []);
        const bot = yield* bots.create({
          name: "Arthur",
          skills: ["review", "deploy", "codexy", "projected", "native"],
        });
        const names = (yield* bots.task(bot.id, [project])).sharedSkills.map((skill) => skill.name);
        // Not the one Claude reads, not the unchecked one, and "deploy" once.
        assert.deepStrictEqual(names, ["deploy", "codexy", "projected"]);
        // Without the project, its skills are out of reach.
        assert.deepStrictEqual(
          (yield* bots.task(bot.id)).sharedSkills.map((skill) => skill.name),
          ["deploy", "codexy"],
        );
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("gathers every skill of a name in one entry, with its versions and bots", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      const project = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-project-" });
      for (const [root, relative] of [
        [home, ".claude/skills"],
        [home, ".codex/skills"],
        [project, ".claude/skills"],
      ] as const) {
        yield* writeSkill(root, relative, "tdd");
      }
      const plugin = path.join(home, ".claude", "plugins", "cache", "shop", "1.0.0");
      yield* writeSkill(plugin, "skills", "lint");
      yield* fs.writeFileString(
        path.join(home, ".claude", "plugins", "installed_plugins.json"),
        JSON.stringify({ plugins: { "shop@market": [{ scope: "user", installPath: plugin }] } }),
      );
      yield* fs.writeFileString(
        path.join(home, ".claude", "settings.json"),
        '{"enabledPlugins":{"shop@market":true}}',
      );
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const writer = yield* bots.create({ name: "Plume" });
        yield* bots.createSkill({
          id: writer.id,
          name: BotSkillName.make("notes"),
          description: "Keeps the notes.",
        });
        const reviewer = yield* bots.create({ name: "Arthur", skills: ["tdd", "shop:lint"] });
        const library = yield* bots.skillLibrary({ projectRoots: [project] });
        const entry = (name: string) => library.find((skill) => skill.name === name);
        assert.deepStrictEqual(
          entry("tdd")?.versions.map(({ origin, source }) => ({ origin, source })),
          [
            { origin: "claude", source: "claude" },
            { origin: "codex", source: "claude" },
            { origin: "project", source: "project" },
          ],
        );
        assert.deepStrictEqual(entry("tdd")?.botIds, [reviewer.id]);
        // A version's description is sent only when it differs from the entry's.
        assert.isFalse(entry("tdd")?.versions.some((version) => "description" in version));
        assert.deepStrictEqual(entry("notes")?.versions[0]?.botId, writer.id);
        assert.deepStrictEqual(entry("notes")?.botIds, [writer.id]);
        assert.deepStrictEqual(entry("shop:lint")?.versions[0]?.origin, "plugin");
        assert.deepStrictEqual(entry("shop:lint")?.botIds, [reviewer.id]);
        // Plugins are in the library only: a bot's sheet and its tasks stay as they were.
        assert.isFalse(
          (yield* bots.listSkills({ id: reviewer.id, projectRoots: [] })).some(
            (skill) => skill.name === "shop:lint",
          ),
        );
        assert.deepStrictEqual((yield* bots.task(reviewer.id)).sharedSkills, []);
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("lists a torn header, an odd and an unreadable SKILL.md as broken, and the rest", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      const skills = path.join(home, ".agents", "skills");
      const write = (name: string, text: string) =>
        Effect.gen(function* () {
          yield* fs.makeDirectory(path.join(skills, name), { recursive: true });
          yield* fs.writeFileString(path.join(skills, name, "SKILL.md"), text);
        });
      yield* write("fine", "---\nname: fine\n---\n");
      // The sheet never read `category`: one that is not text changes nothing there.
      yield* write(
        "cat-list",
        "---\nname: catlist\ndescription: d\ncategory: [writing, docs]\n---\n",
      );
      yield* write("cat-num", "---\nname: catnum\ndescription: d\ncategory: 5\n---\n");
      yield* write("torn", "---\nname: [torn\ndescription: {\n---\n");
      // A description of the wrong type leaves the name in place.
      yield* write("half", "---\nname: halved\ndescription: [1, 2]\n---\n");
      yield* write("long", `---\ndescription: ${"a".repeat(1000)}\n---\n`);
      // Claude Code reads an unquoted ": " in a value; the library does too, the sheet as before.
      yield* write("colon", "---\nname: colon\ndescription: Use when: the user asks\n---\n");
      yield* write("tall", `---\ndescription: ${"a".repeat(20_000)}\n---\n`);
      // Windows ignores the mode, and root reads a locked file anyway.
      const locks =
        (yield* HostProcess.Platform) !== "win32" && (yield* HostProcess.Username) !== "root";
      if (locks) {
        yield* write("locked", "---\nname: locked\n---\n");
        yield* fs.chmod(path.join(skills, "locked", "SKILL.md"), 0o000);
      }
      // Not a regular file, as a named pipe is not: it is never opened.
      yield* fs.makeDirectory(path.join(skills, "odd", "SKILL.md"), { recursive: true });
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const library = yield* bots.skillLibrary({ projectRoots: [] });
        assert.deepStrictEqual(
          library.map(({ name, description, versions }) => ({
            name,
            length: description.length,
            broken: versions[0]?.broken,
          })),
          [
            { name: "catlist", length: 1, broken: undefined },
            { name: "catnum", length: 1, broken: undefined },
            { name: "colon", length: 23, broken: undefined },
            { name: "fine", length: 0, broken: undefined },
            { name: "halved", length: 0, broken: undefined },
            ...(locks ? [{ name: "locked", length: 0, broken: "unreadable" }] : []),
            { name: "long", length: 300, broken: undefined },
            { name: "odd", length: 0, broken: "unreadable" },
            { name: "tall", length: 0, broken: "too-large" },
            { name: "torn", length: 0, broken: "header" },
          ],
        );
        // A bot's sheet lists what it listed before: the readable ones, the whole description,
        // and a header with a field that is not text read as empty, so "half" keeps its folder name.
        const bot = yield* bots.create({ name: "Arthur" });
        assert.deepStrictEqual(
          (yield* bots.listSkills({ id: bot.id, projectRoots: [] })).map(
            ({ name, description }) => ({ name, length: description.length }),
          ),
          [
            { name: "catlist", length: 1 },
            { name: "catnum", length: 1 },
            { name: "colon", length: 0 },
            { name: "fine", length: 0 },
            { name: "half", length: 0 },
            { name: "long", length: 1000 },
            { name: "tall", length: 0 },
            { name: "torn", length: 0 },
          ],
        );
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("puts a skill in the category chosen by hand, then its header's, then its words'", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      for (const [name, header] of [
        ["sql-explain", "description: Explains a slow SQL query."],
        ["brand-voice", "description: Explains a slow SQL query.\ncategory: Writing"],
        ["booking-rules", "description: The rules of the shop."],
      ] as const) {
        yield* fs.makeDirectory(path.join(home, ".agents", "skills", name), { recursive: true });
        yield* fs.writeFileString(
          path.join(home, ".agents", "skills", name, "SKILL.md"),
          `---\nname: ${name}\n${header}\n---\n`,
        );
      }
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const categories = Effect.map(bots.skillLibrary({ projectRoots: [] }), (library) =>
          Object.fromEntries(library.map((skill) => [skill.name, skill.category])),
        );
        assert.deepStrictEqual(yield* categories, {
          "booking-rules": "other",
          "brand-voice": "writing",
          "sql-explain": "data",
        });
        yield* bots.setSkillCategory({ name: "sql-explain", category: "code" });
        yield* bots.setSkillCategory({ name: "brand-voice", category: "design" });
        yield* bots.setSkillCategory({ name: "brand-voice", category: null });
        assert.deepStrictEqual(yield* categories, {
          "booking-rules": "other",
          "brand-voice": "writing",
          "sql-explain": "code",
        });
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("reads a listed skill with its files, and refuses a path it does not list", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      yield* writeSkill(home, ".agents/skills", "design");
      const dir = path.join(home, ".agents", "skills", "design");
      yield* fs.makeDirectory(path.join(dir, "references"), { recursive: true });
      yield* fs.writeFileString(path.join(dir, "references", "type.md"), "# Type");
      yield* fs.writeFileString(path.join(dir, ".hidden"), "x");
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const read = yield* bots.readSkill({ path: path.join(dir, "SKILL.md"), projectRoots: [] });
        assert.deepStrictEqual(read.files, ["SKILL.md", "references/type.md"]);
        assert.strictEqual(read.text, "---\nname: design\n---\n");
        assert.isFalse(read.truncated);
        const refused = yield* bots
          .readSkill({ path: path.join(dir, "references", "type.md"), projectRoots: [] })
          .pipe(Effect.flip);
        assert.strictEqual(refused._tag, "BotSkillRejectedError");
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("shares a bot's own skill and keeps it on, and lists a skill gone from disk", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const bot = yield* bots.create({ name: "Hugo", skills: ["gone"] });
        const name = BotSkillName.make("plan");
        yield* bots.createSkill({ id: bot.id, name, description: "Plans." });
        yield* bots.shareSkill({ id: bot.id, name });
        assert.isTrue(yield* fs.exists(path.join(home, ".agents", "skills", "plan", "SKILL.md")));
        assert.isFalse(yield* fs.exists(path.join(yield* botFolder(bot.id), "skills", "plan")));
        assert.deepStrictEqual((yield* bots.get(bot.id)).skills, ["gone", "plan"]);
        const library = yield* bots.skillLibrary({ projectRoots: [] });
        const plan = library.find((skill) => skill.name === "plan");
        assert.deepStrictEqual(
          plan?.versions.map((version) => version.origin),
          ["agents"],
        );
        assert.deepStrictEqual(plan?.botIds, [bot.id]);
        const gone = library.find((skill) => skill.name === "gone");
        assert.deepStrictEqual(gone?.versions, []);
        assert.deepStrictEqual(gone?.botIds, [bot.id]);
        // A second share of the same name is refused: the shared one stays as it is.
        yield* bots.createSkill({ id: bot.id, name, description: "Again." });
        const again = yield* bots.shareSkill({ id: bot.id, name }).pipe(Effect.flip);
        assert.strictEqual(again._tag, "BotSkillRejectedError");
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reads no SKILL.md or file that leads out of its skill folder, but follows a linked folder",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
        const outside = path.join(home, "elsewhere.txt");
        yield* fs.writeFileString(outside, "plain text outside the skill");
        const agents = path.join(home, ".agents", "skills");
        // A whole skill folder that is a link, as ~/.claude/skills often holds.
        yield* writeSkill(home, ".agents/skills", "shared");
        yield* fs.makeDirectory(path.join(home, ".claude", "skills"), { recursive: true });
        yield* fs.symlink(
          path.join(agents, "shared"),
          path.join(home, ".claude", "skills", "linked"),
        );
        // A SKILL.md that is a link out, and a file inside a folder that is one.
        yield* fs.makeDirectory(path.join(agents, "leaky"), { recursive: true });
        yield* fs.symlink(outside, path.join(agents, "leaky", "SKILL.md"));
        yield* fs.symlink(outside, path.join(agents, "shared", "notes.txt"));
        yield* Effect.gen(function* () {
          const bots = yield* Bots.Bots;
          const linked = yield* bots.readSkill({
            path: path.join(home, ".claude", "skills", "linked", "SKILL.md"),
            projectRoots: [],
          });
          assert.include(linked.text, "name: shared");
          assert.deepStrictEqual(linked.files, ["SKILL.md"]);
          const leaky = yield* bots
            .readSkill({ path: path.join(agents, "leaky", "SKILL.md"), projectRoots: [] })
            .pipe(Effect.flip);
          assert.strictEqual(leaky._tag === "BotSkillRejectedError" && leaky.reason, "unsafe-link");
          // The library does not read that header either, and says the skill is unreadable.
          const listed = (yield* bots.skillLibrary({ projectRoots: [] })).find(
            (entry) => entry.name === "leaky",
          );
          assert.strictEqual(listed?.versions[0]?.broken, "unreadable");
        }).pipe(Effect.provide(layerBotsAt(home)));
      }).pipe(Effect.scoped),
  );

  it.effect("leaves nothing under the shared name when a share fails to copy", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      // Windows ignores the mode, and root reads a locked file anyway.
      if ((yield* HostProcess.Platform) === "win32" || (yield* HostProcess.Username) === "root") {
        return;
      }
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const bot = yield* bots.create({ name: "Hugo" });
        const name = BotSkillName.make("plan");
        yield* bots.createSkill({ id: bot.id, name, description: "Plans." });
        const locked = path.join(yield* botFolder(bot.id), "skills", "plan", "locked.md");
        yield* fs.writeFileString(locked, "x");
        yield* fs.chmod(locked, 0o000);
        const failed = yield* bots.shareSkill({ id: bot.id, name }).pipe(Effect.flip);
        assert.strictEqual(failed._tag, "BotStorageError");
        const shared = path.join(home, ".agents", "skills");
        assert.deepStrictEqual(yield* fs.readDirectory(shared), []);
        yield* fs.chmod(locked, 0o644);
        yield* bots.shareSkill({ id: bot.id, name });
        assert.isTrue(yield* fs.exists(path.join(shared, "plan", "locked.md")));
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("says the library changed after a category is chosen and a skill is shared", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const bot = yield* bots.create({ name: "Hugo" });
        const name = BotSkillName.make("plan");
        yield* bots.createSkill({ id: bot.id, name, description: "Plans." });
        const subscribed = yield* Deferred.make<void>();
        const fiber = yield* bots.skillLibraryChanges.pipe(
          Stream.tap(() => Deferred.succeed(subscribed, undefined)),
          Stream.take(3),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Deferred.await(subscribed);
        // A change that leaves the bot's skills alone says nothing.
        yield* bots.update({ id: bot.id, role: "Lead" });
        yield* bots.setSkillCategory({ name: "plan", category: "projects" });
        yield* bots.shareSkill({ id: bot.id, name });
        // 0 on subscribing, then the category; the share moves it again.
        assert.deepStrictEqual(yield* Fiber.join(fiber), [0, 1, 2]);
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("writes a new skill to the shared skills, with its header, for its bots", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const bot = yield* bots.create({ name: "Hugo" });
        const name = BotSkillName.make("weekly-changelog");
        const save = (files: ReadonlyArray<{ path: string; content: string }>) =>
          bots.saveSkill({
            name,
            description: "Writes the changelog: on Fridays.",
            files,
            target: { kind: "new", botIds: [bot.id] },
            projectRoots: [],
          });
        for (const bad of [
          "../out.md",
          "CON.txt",
          "a:b.md",
          "notes/ ",
          "x/./y.md",
          ".git/hooks/pre-commit",
        ]) {
          const refused = yield* save([
            { path: "SKILL.md", content: "# Hi" },
            { path: bad, content: "x" },
          ]).pipe(Effect.flip);
          assert.strictEqual(refused._tag, "BotSkillRejectedError");
        }
        const saved = yield* save([
          { path: "SKILL.md", content: "# Changelog\n" },
          { path: "examples/one.md", content: "One" },
        ]);
        const dir = path.join(home, ".agents", "skills", "weekly-changelog");
        assert.strictEqual(saved.path, path.join(dir, "SKILL.md"));
        assert.strictEqual(
          yield* fs.readFileString(saved.path),
          '---\nname: weekly-changelog\ndescription: "Writes the changelog: on Fridays."\n---\n\n# Changelog\n',
        );
        assert.strictEqual(yield* fs.readFileString(path.join(dir, "examples", "one.md")), "One");
        assert.deepStrictEqual((yield* bots.get(bot.id)).skills, ["weekly-changelog"]);
        const again = yield* save([{ path: "SKILL.md", content: "# Again" }]).pipe(Effect.flip);
        assert.strictEqual(again._tag === "BotSkillRejectedError" && again.reason, "exists");
        // Written for one bot: in its own folder, on for it, and listed as its own.
        yield* bots.saveSkill({
          name: BotSkillName.make("standup"),
          description: "Sums up the day.",
          files: [{ path: "SKILL.md", content: "# Standup" }],
          target: { kind: "bot", botId: bot.id },
          projectRoots: [],
        });
        const own = (yield* bots.skillLibrary({ projectRoots: [] })).find(
          (entry) => entry.name === "standup",
        );
        assert.strictEqual(own?.versions[0]?.botId, bot.id);
        assert.deepStrictEqual(own?.botIds, [bot.id]);
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "edits a skill in place, keeps its other header keys, and sees a change made meanwhile",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
        const dir = path.join(home, ".codex", "skills", "review");
        yield* fs.makeDirectory(path.join(dir, "refs"), { recursive: true });
        const file = path.join(dir, "SKILL.md");
        yield* fs.writeFileString(
          file,
          "---\nname: review\ndescription: Old.\nallowed-tools: Read\n---\n\n# Review\n",
        );
        yield* fs.writeFileString(path.join(dir, "refs", "old.md"), "old");
        yield* Effect.gen(function* () {
          const bots = yield* Bots.Bots;
          const read = yield* bots.readSkillFiles({ path: file, projectRoots: [] });
          assert.deepStrictEqual(
            { name: read.name, description: read.description, files: read.files },
            {
              name: "review",
              description: "Old.",
              files: [
                { path: "SKILL.md", content: "# Review\n" },
                { path: "refs/old.md", content: "old" },
              ],
            },
          );
          const edit = (token: string | null) =>
            bots.saveSkill({
              name: BotSkillName.make("review"),
              description: "New.",
              files: [{ path: "SKILL.md", content: "# Review, again\n" }],
              target: { kind: "edit", path: file, token, removed: ["refs/old.md"] },
              projectRoots: [],
            });
          // Someone else writes the folder meanwhile: the save says so and writes nothing.
          yield* fs.writeFileString(path.join(dir, "refs", "new.md"), "new");
          const changed = yield* edit(read.token).pipe(Effect.flip);
          assert.strictEqual(changed._tag === "BotSkillRejectedError" && changed.reason, "changed");
          assert.include(yield* fs.readFileString(file), "Old.");
          yield* edit(null);
          assert.strictEqual(
            yield* fs.readFileString(file),
            "---\nname: review\ndescription: New.\nallowed-tools: Read\n---\n\n# Review, again\n",
          );
          // A file taken out in the editor is gone; one written meanwhile, never shown, stays.
          assert.isFalse(yield* fs.exists(path.join(dir, "refs", "old.md")));
          assert.strictEqual(yield* fs.readFileString(path.join(dir, "refs", "new.md")), "new");
        }).pipe(Effect.provide(layerBotsAt(home)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "saves an edit that changes nothing as nothing, and a changed sentence as one line",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
        const dir = path.join(home, ".agents", "skills", "kit");
        const file = path.join(dir, "SKILL.md");
        const windows = (yield* HostProcess.Platform) === "win32";
        yield* fs.makeDirectory(path.join(dir, "scripts"), { recursive: true });
        yield* fs.makeDirectory(path.join(dir, ".git"), { recursive: true });
        yield* fs.makeDirectory(path.join(dir, "empty"), { recursive: true });
        yield* fs.writeFileString(
          file,
          "\ufeff---\r\n# Kept as written\r\nname: kit\r\ndescription: Use when: the user asks\r\n" +
            "allowed-tools: Read, Grep\r\nmodel: opus\r\n---\r\n\r\n# Kit\r\nFirst line.\r\nSecond line.\r\n",
        );
        yield* fs.writeFileString(path.join(dir, "scripts", "run.sh"), "#!/bin/sh\necho hi\n");
        yield* fs.chmod(path.join(dir, "scripts", "run.sh"), 0o755);
        yield* fs.writeFileString(path.join(dir, ".gitignore"), "out/\n");
        yield* fs.writeFileString(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
        yield* fs.writeFile(path.join(dir, "data.bin"), new Uint8Array([0, 255, 1, 128]));
        yield* fs.writeFileString(path.join(dir, "notes.md"), "a\r\nb\r\n");
        if (!windows) {
          // Links need a privilege on Windows: there the rest is checked without them.
          yield* fs.symlink("notes.md", path.join(dir, "same-notes.md"));
          yield* fs.symlink("..", path.join(dir, "up"));
          // A link to a file that does not exist yet, out of the folder.
          yield* fs.symlink(path.join(home, "outside", "ghost.md"), path.join(dir, "ghost.md"));
        }
        // Every entry, links read as links, with its mode and bytes.
        const snapshot = Effect.gen(function* () {
          const entries = (yield* fs.readDirectory(dir, { recursive: true })).toSorted();
          const lines: Array<string> = [];
          for (const entry of entries) {
            const full = path.join(dir, entry);
            const link = yield* fs.readLink(full).pipe(Effect.option);
            if (link._tag === "Some") {
              lines.push(`${entry} -> ${link.value}`);
              continue;
            }
            const info = yield* fs.stat(full);
            lines.push(
              info.type === "Directory"
                ? `${entry}/`
                : `${entry} ${windows ? "" : (info.mode & 0o777).toString(8)} ${Buffer.from(yield* fs.readFile(full)).toString("base64")}`,
            );
          }
          return lines;
        });
        const before = yield* snapshot;
        yield* Effect.gen(function* () {
          const bots = yield* Bots.Bots;
          const read = yield* bots.readSkillFiles({ path: file, projectRoots: [] });
          assert.strictEqual(read.description, "Use when: the user asks");
          // A text area hands text back with `\n` alone.
          const asEdited = read.files.map((entry) =>
            entry.base64 === true
              ? entry
              : { ...entry, content: entry.content.replace(/\r\n/g, "\n") },
          );
          const save = (files: typeof asEdited, description: string) =>
            bots.saveSkill({
              name: BotSkillName.make("kit"),
              description,
              files,
              target: { kind: "edit", path: file, token: null, removed: [] },
              projectRoots: [],
            });
          yield* save(asEdited, read.description);
          assert.deepStrictEqual(yield* snapshot, before);
          if (!windows) {
            // A new file at the dangling link's path is refused, not written where it points.
            const ghost = yield* save(
              [...asEdited, { path: "ghost.md", content: "Out" }],
              read.description,
            ).pipe(Effect.flip);
            assert.strictEqual(
              ghost._tag === "BotSkillRejectedError" && ghost.reason,
              "unsafe-link",
            );
            assert.isFalse(yield* fs.exists(path.join(home, "outside")));
          }

          const lines = () => Effect.map(fs.readFileString(file), (text) => text.split("\r\n"));
          const old = yield* lines();
          yield* save(
            asEdited.map((entry) =>
              entry.path === "SKILL.md"
                ? {
                    ...entry,
                    content: entry.content.replace("First line.", "First line, changed."),
                  }
                : entry,
            ),
            read.description,
          );
          const changed = yield* lines();
          assert.strictEqual(changed.length, old.length);
          assert.deepStrictEqual(
            changed.filter((line, index) => line !== old[index]),
            ["First line, changed."],
          );
          // A new description changes its own line; the comment and the other keys stay.
          yield* save(asEdited, "Use when asked.");
          assert.strictEqual(
            new TextDecoder("utf-8", { ignoreBOM: true }).decode(yield* fs.readFile(file)),
            "\ufeff---\r\n# Kept as written\r\nname: kit\r\ndescription: Use when asked.\r\n" +
              "allowed-tools: Read, Grep\r\nmodel: opus\r\n---\r\n\r\n# Kit\r\nFirst line.\r\nSecond line.\r\n",
          );
        }).pipe(Effect.provide(layerBotsAt(home)));
      }).pipe(Effect.scoped),
  );

  it.effect("writes a new description over an old one in a block, and nothing else", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      const dir = path.join(home, ".agents", "skills", "block");
      const file = path.join(dir, "SKILL.md");
      yield* fs.makeDirectory(dir, { recursive: true });
      const blocks = [
        "|\n  First part.\n\n  Second part.\n",
        ">\n  First part.\n\n  Second part.\n\n",
        ">-\n  First part.\n\n  Second part.\n",
        "|+\n  First part.\n\n  Second part.\n\n",
      ];
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        for (const block of blocks) {
          for (const after of ["model: opus\n", ""]) {
            const top = "---\n# A comment\nname: block\n";
            const tail = `${after}---\n\nBody.\n`;
            yield* fs.writeFileString(file, `${top}description: ${block}${tail}`);
            const read = yield* bots.readSkillFiles({ path: file, projectRoots: [] });
            yield* bots.saveSkill({
              name: BotSkillName.make("block"),
              description: "One new line.",
              files: read.files,
              target: { kind: "edit", path: file, token: read.token, removed: [] },
              projectRoots: [],
            });
            const text = yield* fs.readFileString(file);
            // Around the new value, the file is the old one: a blank line the old value did not
            // hold stays where it was.
            const head = `${top}description: One new line.\n`;
            assert.isTrue(text.startsWith(head) && text.endsWith(tail), JSON.stringify(text));
            const between = text.slice(head.length, text.length - tail.length);
            assert.strictEqual(
              between,
              block.startsWith("|+") ? "" : block.endsWith("\n\n") ? "\n" : "",
              JSON.stringify(text),
            );
            const again = yield* bots.readSkillFiles({ path: file, projectRoots: [] });
            assert.strictEqual(again.description, "One new line.");
          }
        }
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("leaves a SKILL.md without a header as it is, and adds a file readable by all", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      const dir = path.join(home, ".agents", "skills", "bare");
      const file = path.join(dir, "SKILL.md");
      yield* fs.makeDirectory(dir, { recursive: true });
      yield* fs.writeFileString(file, "# Bare\n\nNo header here.\n");
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const read = yield* bots.readSkillFiles({ path: file, projectRoots: [] });
        yield* bots.saveSkill({
          name: BotSkillName.make("bare"),
          description: read.description,
          files: [...read.files, { path: "notes.md", content: "Notes" }],
          target: { kind: "edit", path: file, token: read.token, removed: [] },
          projectRoots: [],
        });
        assert.strictEqual(yield* fs.readFileString(file), "# Bare\n\nNo header here.\n");
        if ((yield* HostProcess.Platform) !== "win32") {
          assert.strictEqual((yield* fs.stat(path.join(dir, "notes.md"))).mode & 0o777, 0o644);
        }
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("does not open a SKILL.md that is not UTF-8 in the editor", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      const dir = path.join(home, ".agents", "skills", "latin");
      yield* fs.makeDirectory(dir, { recursive: true });
      // "café" in Latin-1.
      yield* fs.writeFile(
        path.join(dir, "SKILL.md"),
        new Uint8Array([
          ...new TextEncoder().encode("---\nname: latin\ndescription: caf"),
          0xe9,
          0x0a,
          ...new TextEncoder().encode("---\n"),
        ]),
      );
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const refused = yield* bots
          .readSkillFiles({ path: path.join(dir, "SKILL.md"), projectRoots: [] })
          .pipe(Effect.flip);
        assert.strictEqual(refused._tag === "BotSkillRejectedError" && refused.reason, "not-text");
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("puts back a skill whose only copy an older save left aside", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      const shared = path.join(home, ".agents", "skills");
      yield* writeSkill(home, ".agents/skills", ".yunoo-staging-plan-a1b2c3-old");
      yield* writeSkill(home, ".agents/skills", ".yunoo-staging-kept-d4e5f6-old");
      yield* writeSkill(home, ".agents/skills", "kept");
      yield* Effect.gen(function* () {
        yield* Bots.Bots;
        assert.deepStrictEqual((yield* fs.readDirectory(shared)).toSorted(), ["kept", "plan"]);
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("edits a linked skill folder where it really is, and opens none with a link out", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      yield* writeSkill(home, ".agents/skills", "shared");
      yield* fs.makeDirectory(path.join(home, ".claude", "skills"), { recursive: true });
      const linked = path.join(home, ".claude", "skills", "linked");
      yield* fs.symlink(path.join(home, ".agents", "skills", "shared"), linked);
      yield* writeSkill(home, ".agents/skills", "leaky");
      yield* fs.writeFileString(path.join(home, "elsewhere.txt"), "plain text");
      yield* fs.symlink(
        path.join(home, "elsewhere.txt"),
        path.join(home, ".agents", "skills", "leaky", "notes.txt"),
      );
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const file = path.join(linked, "SKILL.md");
        const read = yield* bots.readSkillFiles({ path: file, projectRoots: [] });
        yield* bots.saveSkill({
          name: BotSkillName.make("shared"),
          description: "Edited through the link.",
          files: read.files,
          target: { kind: "edit", path: file, token: read.token, removed: [] },
          projectRoots: [],
        });
        assert.isTrue((yield* fs.readLink(linked)) !== "");
        assert.include(
          yield* fs.readFileString(path.join(home, ".agents", "skills", "shared", "SKILL.md")),
          "Edited through the link.",
        );
        const refused = yield* bots
          .readSkillFiles({
            path: path.join(home, ".agents", "skills", "leaky", "SKILL.md"),
            projectRoots: [],
          })
          .pipe(Effect.flip);
        assert.strictEqual(
          refused._tag === "BotSkillRejectedError" && refused.reason,
          "unsafe-link",
        );
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a bot with no duplicate skill the instructions and config it had before the rule",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
        const shop = path.join(home, "work", "shop");
        const blog = path.join(home, "work", "blog");
        const places: ReadonlyArray<readonly [string, string, string]> = [
          [home, ".claude/skills", "home-claude"],
          [home, ".agents/skills", "home-agents"],
          [home, ".codex/skills", "home-codex"],
          [home, ".omp/agent/skills", "home-omp"],
          [shop, ".claude/skills", "shop-claude"],
          [shop, ".agents/skills", "shop-agents"],
          [blog, ".claude/skills", "blog-claude"],
          [blog, ".codex/skills", "blog-codex"],
          [blog, ".omp/skills", "blog-omp"],
        ];
        for (const [root, relative, name] of places) yield* writeSkill(root, relative, name);
        yield* Effect.gen(function* () {
          const bots = yield* Bots.Bots;
          const bot = yield* bots.create({
            name: "Hugo",
            skills: places.map(([, , name]) => name),
          });
          const folder = (yield* bots.get(bot.id)).folder;
          yield* writeSkill(folder, "skills", "own-notes");
          // Real paths, as the runtime policy gives the bot's projects.
          const roots = [yield* fs.realPath(shop), yield* fs.realPath(blog)];
          const task = yield* bots.task(bot.id, roots);
          const projects = [
            { id: "shop", title: "shop" },
            { id: "blog", title: "blog" },
          ];
          for (const cwd of [shop, blog, path.join(folder, "chat")]) {
            for (const agent of ["claude", "codex"] as const) {
              const plan = yield* bots.skillPlan({
                id: bot.id,
                agent,
                projectRoot: cwd,
                projectRoots: roots,
              });
              // Before the rule: shared paths for Claude Code only, and nothing turned off.
              const before = botInstructions(task, [], projects, {
                sharedSkills: agent === "claude",
              });
              const after = botInstructions(
                {
                  ...task,
                  skills: task.skills.filter((skill) => !plan.ownBeaten.includes(skill.name)),
                  sharedSkills: plan.prompt,
                },
                [],
                projects,
                { sharedSkills: true },
              );
              assert.strictEqual(after, before, `${agent} in ${cwd}`);
              assert.deepStrictEqual(
                [plan.offNames, plan.offPaths],
                [[], []],
                `${agent} in ${cwd}`,
              );
            }
          }
        }).pipe(Effect.provide(layerBotsAt(home)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives each thread one version of a name, the rule's, wherever folders are linked",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        if ((yield* HostProcess.Platform) === "win32") return;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
        const shop = path.join(home, "work", "shop");
        const blog = path.join(home, "work", "blog");
        const store = path.join(home, "store");
        yield* Effect.gen(function* () {
          const bots = yield* Bots.Bots;
          const created = yield* bots.create({ name: "Hugo" });
          const botFolder = (yield* bots.get(created.id)).folder;
          type Place = "shop" | "blog" | "bot" | "claude" | "codex" | "agents" | "omp";
          const places: Record<Place, string> = {
            shop: path.join(shop, ".claude", "skills"),
            blog: path.join(blog, ".agents", "skills"),
            bot: path.join(botFolder, "skills"),
            claude: path.join(home, ".claude", "skills"),
            codex: path.join(home, ".codex", "skills"),
            agents: path.join(home, ".agents", "skills"),
            omp: path.join(home, ".omp", "agent", "skills"),
          };
          const all = Object.keys(places) as ReadonlyArray<Place>;
          const real = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => file));
          // Each case is one name: the places it is found at, and which of them are one file.
          const cases: Array<{ name: string; found: Array<{ place: Place; real: string }> }> = [];
          const write = (place: Place, name: string) =>
            Effect.gen(function* () {
              yield* fs.makeDirectory(path.join(places[place], name), { recursive: true });
              const file = path.join(places[place], name, "SKILL.md");
              yield* fs.writeFileString(file, `---\nname: ${name}\n---\n${place}\n`);
            });
          const link = (place: Place, name: string, target: string) =>
            Effect.gen(function* () {
              yield* fs.makeDirectory(places[place], { recursive: true });
              yield* fs.symlink(target, path.join(places[place], name));
            });
          const add = <E>(name: string, setup: Effect.Effect<void, E>, at: ReadonlyArray<Place>) =>
            Effect.gen(function* () {
              yield* setup;
              const found = [];
              for (const place of at) {
                found.push({
                  place,
                  real: yield* real(path.join(places[place], name, "SKILL.md")),
                });
              }
              cases.push({ name, found });
            });
          let index = 0;
          const next = () => `case-${index++}`;
          for (const x of all) {
            // One version, in a real folder; then the same in a folder linked to a store.
            const one = next();
            yield* add(one, write(x, one), [x]);
            if (x !== "bot") {
              const linked = next();
              yield* fs.makeDirectory(path.join(store, linked), { recursive: true });
              yield* fs.writeFileString(
                path.join(store, linked, "SKILL.md"),
                `---\nname: ${linked}\n---\n`,
              );
              yield* add(linked, link(x, linked, path.join(store, linked)), [x]);
            }
            for (const y of all) {
              if (x === y) continue;
              // One file found at two places: x links to y's folder.
              if (x !== "bot") {
                const shared = next();
                yield* add(
                  shared,
                  Effect.andThen(write(y, shared), link(x, shared, path.join(places[y], shared))),
                  [x, y],
                );
              }
              // Two files, one of them reached through a link.
              if (x < y) {
                const two = next();
                yield* add(two, Effect.andThen(write(x, two), write(y, two)), [x, y]);
              }
              if (x !== "bot" && x < y) {
                const both = next();
                yield* fs.makeDirectory(path.join(store, both), { recursive: true });
                yield* fs.writeFileString(
                  path.join(store, both, "SKILL.md"),
                  `---\nname: ${both}\n---\n`,
                );
                yield* add(
                  both,
                  Effect.andThen(link(x, both, path.join(store, both)), write(y, both)),
                  [x, y],
                );
              }
            }
          }
          yield* bots.update({ id: created.id, skills: cases.map((entry) => entry.name) });
          const shopLink = path.join(home, "shop-link");
          yield* fs.symlink(shop, shopLink);
          const chat = path.join(botFolder, "chat");
          yield* fs.makeDirectory(chat, { recursive: true });
          const roots = [yield* real(shop), yield* real(blog)];
          const threads: ReadonlyArray<readonly [string, Place | null]> = [
            [shop, "shop"],
            [blog, "blog"],
            [shopLink, "shop"],
            [chat, null],
          ];
          for (const [cwd, project] of threads) {
            for (const agent of ["claude", "codex"] as const) {
              const plan = yield* bots.skillPlan({
                id: created.id,
                agent,
                projectRoot: cwd,
                projectRoots: roots,
              });
              const given = yield* bots.givenSkillFiles({
                id: created.id,
                agent,
                projectRoot: cwd,
                projectRoots: roots,
              });
              const task = yield* bots.task(created.id, roots);
              const offPaths = new Set(yield* Effect.forEach(plan.offPaths, real));
              // The rule, place by place, for this thread and agent.
              const rank = (place: Place) =>
                place === project
                  ? (agent === "claude" ? place === "shop" : place === "blog")
                    ? 0
                    : 1
                  : place === "bot"
                    ? 2
                    : place === (agent === "claude" ? "claude" : "codex")
                      ? 3
                      : place === "agents"
                        ? 4
                        : place === (agent === "claude" ? "codex" : "claude")
                          ? 5
                          : place === "omp"
                            ? 6
                            : // Another project, in the bot's order.
                              place === "shop"
                              ? 7
                              : 8;
              for (const entry of cases) {
                const what = `${agent} in ${cwd}: ${entry.name} at ${entry.found.map((found) => found.place).join(", ")}`;
                const files = [...new Set(entry.found.map((found) => found.real))];
                const best = (file: string) =>
                  Math.min(
                    ...entry.found
                      .filter((found) => found.real === file)
                      .map((found) => rank(found.place)),
                  );
                const winner = files.toSorted((left, right) => best(left) - best(right))[0]!;
                // What the agent loads by itself, then what the plan adds or turns off.
                const natives = entry.found.filter((found) =>
                  agent === "claude"
                    ? found.place === "claude" ||
                      (found.place === project && found.place === "shop")
                    : found.place === "codex" ||
                      found.place === "agents" ||
                      (found.place === project && found.place === "blog"),
                );
                const active = new Set<string>();
                if (agent === "claude") {
                  const first = natives.toSorted((left) => (left.place === "claude" ? -1 : 1))[0];
                  if (first !== undefined && !plan.offNames.includes(entry.name))
                    active.add(first.real);
                } else {
                  for (const native of natives)
                    if (!offPaths.has(native.real)) active.add(native.real);
                }
                for (const skill of plan.prompt.filter((skill) => skill.name === entry.name)) {
                  active.add(yield* real(skill.path));
                }
                for (const skill of task.skills.filter(
                  (skill) => skill.name === entry.name && !plan.ownBeaten.includes(skill.name),
                )) {
                  active.add(yield* real(skill.path));
                }
                assert.isFalse(offPaths.has(winner), what);
                // The files said to be given are the winner's, at each place it is found.
                const givenFiles = given.get(entry.name) ?? [];
                for (const found of entry.found) {
                  const at = path.join(places[found.place], entry.name, "SKILL.md");
                  assert.strictEqual(
                    givenFiles.includes(at),
                    found.real === winner,
                    `${what}: ${at}`,
                  );
                }
                if (files.length > 1) {
                  assert.deepStrictEqual([...active], [winner], what);
                } else {
                  // One file, as before the rule: never two, and never another one.
                  assert.isAtMost(active.size, 1, what);
                  if (active.size === 1) assert.deepStrictEqual([...active], [winner], what);
                }
              }
            }
          }
        }).pipe(Effect.provide(layerBotsAt(home)));
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a skill draft apart from the skills, and gives its trial the draft", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      yield* writeSkill(home, ".claude/skills", "changelog");
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const bot = yield* bots.create({ name: "Hugo", skills: ["changelog"] });
        const ref = { botId: bot.id, id: "0b5e2c1a-7d8f-4e3b-9a6c-1f2d3e4c5b6a" };
        const threadId = ThreadId.make("skill-draft:hugo:1");
        const { folder } = yield* bots.createSkillDraft({
          ...ref,
          request: "A changelog",
          threadId,
        });
        assert.strictEqual((yield* bots.skillDrafts)[0]?.name, "");
        // The bot writes it in its folder; the editor reads and writes it back.
        yield* fs.writeFileString(
          path.join(folder, "SKILL.md"),
          "---\nname: changelog\ndescription: Writes it.\n---\n\n# Changelog\n",
        );
        const read = yield* bots.readSkillDraft(ref);
        assert.deepStrictEqual([read.name, read.description], ["changelog", "Writes it."]);
        yield* bots.writeSkillDraft({
          ...ref,
          name: "changelog",
          description: "Writes the week's changelog.",
          files: [...read.files, { path: "example.md", content: "Example" }],
          token: read.token,
          removed: [],
        });
        assert.strictEqual((yield* bots.readSkillDraft(ref)).files.length, 2);
        // An old token writes nothing: the bot wrote meanwhile.
        const stale = yield* bots
          .writeSkillDraft({
            ...ref,
            name: "changelog",
            description: "Mine.",
            files: read.files,
            token: read.token,
            removed: [],
          })
          .pipe(Effect.flip);
        assert.strictEqual(stale._tag === "BotSkillRejectedError" && stale.reason, "changed");
        // A link the bot left in the draft is never written through.
        if ((yield* HostProcess.Platform) !== "win32") {
          const outside = path.join(home, "outside.md");
          yield* fs.writeFileString(outside, "keep");
          yield* fs.symlink(outside, path.join(folder, "notes.md"));
          const fresh = yield* bots.readSkillDraft(ref).pipe(Effect.flip);
          assert.strictEqual(fresh._tag === "BotSkillRejectedError" && fresh.reason, "unsafe-link");
          const linked = yield* bots
            .writeSkillDraft({
              ...ref,
              name: "changelog",
              description: "Mine.",
              files: [
                { path: "SKILL.md", content: "# Changelog\n" },
                { path: "notes.md", content: "over" },
              ],
              token: null,
              removed: [],
            })
            .pipe(Effect.flip);
          assert.strictEqual(
            linked._tag === "BotSkillRejectedError" && linked.reason,
            "unsafe-link",
          );
          assert.strictEqual(yield* fs.readFileString(outside), "keep");
          yield* fs.remove(path.join(folder, "notes.md"));
        }
        // Never a version of the library, nor of the bot's sheet.
        const library = yield* bots.skillLibrary({ projectRoots: [] });
        assert.strictEqual(library.find((entry) => entry.name === "changelog")?.versions.length, 1);
        // Its trial gets the draft; the other version goes off.
        const trialId = ThreadId.make("skill-trial:hugo:1");
        yield* bots.setSkillDraftTrial(ref, { threadId: trialId, projectId: ProjectId.make("p") });
        const plan = yield* bots.skillPlan({
          id: bot.id,
          agent: "claude",
          projectRoot: null,
          projectRoots: [],
          threadId: trialId,
          givenTo: trialId,
        });
        assert.deepStrictEqual(plan.prompt, [
          { name: "changelog", path: path.join(folder, "SKILL.md") },
        ]);
        const given = yield* bots.skillsGiven({ id: trialId, createdAt: yield* DateTime.now });
        assert.include(given?.files.get("changelog") ?? [], path.join(folder, "SKILL.md"));
        assert.deepStrictEqual(plan.offNames, ["changelog"]);
        // The trial is known from the draft, and so is a thread opened under it; an id alone is not.
        const roleOf = (id: string, root = id) =>
          bots
            .skillDraftThread({
              id: ThreadId.make(id),
              rootThreadId: ThreadId.make(root),
              botId: bot.id,
            })
            .pipe(Effect.map((found) => found?.role ?? null));
        assert.strictEqual(yield* roleOf(trialId), "trial");
        assert.strictEqual(yield* roleOf("child", trialId), "trial");
        assert.strictEqual(yield* roleOf("skill-trial:hugo:2"), null);
        assert.strictEqual(yield* roleOf(threadId), "draft");
        // A thread of no bot writes no draft.
        assert.isNull(
          yield* bots.skillDraftThread({ id: trialId, rootThreadId: trialId, botId: undefined }),
        );
        // Settings the bot left in its working folder go before its next run; the skill stays.
        yield* fs.makeDirectory(path.join(folder, ".claude"), { recursive: true });
        yield* fs.writeFileString(path.join(folder, ".claude", "settings.json"), "{}");
        yield* fs.writeFileString(path.join(folder, ".mcp.json"), "{}");
        yield* bots.clearDraftAgentSettings({ botId: bot.id, id: ref.id });
        assert.isFalse(yield* fs.exists(path.join(folder, ".claude")));
        assert.isFalse(yield* fs.exists(path.join(folder, ".mcp.json")));
        assert.isTrue(yield* fs.exists(path.join(folder, "SKILL.md")));
        // Too large to open: the biggest file is named, and taking it out opens it again.
        yield* fs.writeFile(path.join(folder, "video.bin"), new Uint8Array(6 * 1024 * 1024));
        const tooLarge = yield* bots.readSkillDraft(ref).pipe(Effect.flip);
        assert.deepStrictEqual(
          tooLarge._tag === "BotSkillRejectedError" ? tooLarge.largest?.[0] : undefined,
          { path: "video.bin", size: 6 * 1024 * 1024 },
        );
        yield* bots.writeSkillDraft({
          ...ref,
          name: "",
          description: "",
          files: [],
          token: null,
          removed: ["video.bin"],
        });
        assert.isFalse(yield* fs.exists(path.join(folder, "video.bin")));
        assert.isTrue(yield* fs.exists(path.join(folder, "SKILL.md")));
        yield* bots.readSkillDraft(ref);
        yield* bots.removeSkillDraft(ref);
        assert.deepStrictEqual(yield* bots.skillDrafts, []);
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("takes away a staging folder a crash left, on the next start", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      const shared = path.join(home, ".agents", "skills");
      yield* fs.makeDirectory(path.join(shared, ".yunoo-staging-plan-a1b2"), { recursive: true });
      yield* writeSkill(home, ".agents/skills", "kept");
      yield* Effect.gen(function* () {
        yield* Bots.Bots;
        assert.deepStrictEqual(yield* fs.readDirectory(shared), ["kept"]);
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("lists 250 skills", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-home-" });
      yield* Effect.forEach(
        Array.from({ length: 250 }, (_, index) => `skill-${index}`),
        (name) => writeSkill(home, ".agents/skills", name),
        { concurrency: 16 },
      );
      yield* Effect.gen(function* () {
        const library = yield* (yield* Bots.Bots).skillLibrary({ projectRoots: [] });
        assert.strictEqual(library.length, 250);
      }).pipe(Effect.provide(layerBotsAt(home)));
    }).pipe(Effect.scoped),
  );

  it.effect("keeps every change when skills and projects are toggled at once", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const bot = yield* bots.create({ name: "Arthur" });
      yield* Effect.all(
        [
          bots.update({ id: bot.id, addSkills: ["a"] }),
          bots.update({ id: bot.id, addSkills: ["b"] }),
          bots.update({ id: bot.id, addProjects: [ProjectId.make("p1")] }),
          bots.update({ id: bot.id, addProjects: [ProjectId.make("p2")] }),
        ],
        { concurrency: "unbounded" },
      );
      const both = yield* bots.get(bot.id);
      assert.sameMembers([...both.skills], ["a", "b"]);
      assert.sameMembers([...both.projects], ["p1", "p2"]);

      yield* bots.update({
        id: bot.id,
        removeSkills: ["a"],
        removeProjects: [ProjectId.make("p1")],
        addSkills: ["b"],
      });
      const left = yield* bots.get(bot.id);
      assert.deepStrictEqual(left.skills, ["b"]);
      assert.deepStrictEqual(left.projects, [ProjectId.make("p2")]);
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("takes a new skill's folder back out when bot.json cannot be written", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) === "win32") return;
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bot = yield* bots.create({ name: "Arthur" });
      const dir = yield* botFolder(bot.id);
      yield* fs.chmod(dir, 0o555);
      yield* Effect.addFinalizer(() => fs.chmod(dir, 0o755).pipe(Effect.ignore));
      const error = yield* bots
        .createSkill({ id: bot.id, name: BotSkillName.make("review"), description: "" })
        .pipe(Effect.flip);
      assert.strictEqual(error._tag, "BotStorageError");
      assert.isFalse(yield* fs.exists(path.join(dir, "skills", "review")));
    }).pipe(Effect.scoped, Effect.provide(layerBots())),
  );

  it.effect("keeps the executable bit of an imported file", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) === "win32") return;
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bot = yield* bots.create({ name: "Arthur" });
      const source = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-mode-" });
      const skill = path.join(source, "build");
      yield* fs.makeDirectory(skill);
      yield* fs.writeFileString(path.join(skill, "SKILL.md"), "x");
      yield* fs.writeFileString(path.join(skill, "run.sh"), "echo hi\n");
      yield* fs.chmod(path.join(skill, "run.sh"), 0o755);
      yield* fs.chmod(path.join(skill, "SKILL.md"), 0o644);
      const imported = yield* bots.importSkill({ id: bot.id, folder: skill });
      const copied = path.dirname(imported.path);
      assert.strictEqual((yield* fs.stat(path.join(copied, "run.sh"))).mode & 0o777, 0o755);
      assert.strictEqual((yield* fs.stat(path.join(copied, "SKILL.md"))).mode & 0o777, 0o644);
    }).pipe(Effect.scoped, Effect.provide(layerBots())),
  );

  it.effect("refuses an imported folder with too many folders or too deep", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bot = yield* bots.create({ name: "Arthur" });
      const source = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-shape-" });
      const reason = (folder: string) =>
        bots.importSkill({ id: bot.id, folder }).pipe(
          Effect.flip,
          Effect.map((error) =>
            error._tag === "BotSkillRejectedError" ? error.reason : error._tag,
          ),
        );

      const wide = path.join(source, "wide");
      yield* fs.makeDirectory(wide);
      yield* fs.writeFileString(path.join(wide, "SKILL.md"), "x");
      for (let n = 0; n < 101; n += 1) yield* fs.makeDirectory(path.join(wide, `d${n}`));
      assert.strictEqual(yield* reason(wide), "too-large");

      const deep = path.join(source, "deep");
      yield* fs.makeDirectory(path.join(deep, ...Array.from({ length: 9 }, () => "d")), {
        recursive: true,
      });
      yield* fs.writeFileString(path.join(deep, "SKILL.md"), "x");
      assert.strictEqual(yield* reason(deep), "too-large");
    }).pipe(Effect.scoped, Effect.provide(layerBots())),
  );

  it.effect("remembers a note and its index line, and a topic noted again updates both", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Arthur" });
      const dir = yield* botFolder(id);

      const first = yield* bots.remember(id, {
        topic: "Signup form [v2]",
        content: "Field names:\nemail, plan.",
      });
      yield* bots.remember(id, { topic: "Release notes", content: "Write them in English." });
      const again = yield* bots.remember(id, {
        topic: "signup form [v2]",
        content: "Field names: email, plan, coupon.",
        summary: "Signup fields",
      });
      assert.match(first.file, /^memory\/\d{4}-\d{2}-\d{2}-signup-form-v2\.md$/);
      assert.strictEqual(again.file, first.file);
      assert.strictEqual(
        yield* fs.readFileString(path.join(dir, first.file)),
        "Field names: email, plan, coupon.",
      );
      const lines = (yield* fs.readFileString(path.join(dir, "MEMORY.md"))).trimEnd().split("\n");
      assert.strictEqual(lines.length, 2);
      assert.match(
        lines[0] ?? "",
        /^- \d{4}-\d{2}-\d{2} \[signup form v2\]\(memory\/.+\.md\) : Signup fields$/,
      );
      assert.include(lines[1] ?? "", "[Release notes](memory/");
      assert.include(lines[1] ?? "", ": Write them in English.");
      assert.deepStrictEqual((yield* fs.readDirectory(path.join(dir, "memory"))).length, 2);

      for (const topic of ["../../bot", "/etc/passwd", "..", "日本語"]) {
        const { file } = yield* bots.remember(id, { topic, content: "x" });
        assert.match(file, /^memory\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/);
      }
      assert.isFalse(yield* fs.exists(path.join(dir, "bot.json.md")));
      assert.strictEqual((yield* bots.get(id)).name, "Arthur");
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("refuses a new note past the cap but still updates an existing one", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Arthur" });
      const dir = yield* botFolder(id);
      const kept = yield* bots.remember(id, { topic: "Kept", content: "first" });
      for (let index = 1; index < Bots.BOT_MEMORY_MAX_NOTES; index += 1) {
        yield* fs.writeFileString(path.join(dir, "memory", `old-${index}.md`), "x");
      }
      const refused = yield* bots
        .remember(id, { topic: "One more", content: "x" })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "BotMemoryRefusedError");
      assert.include(refused.message, "Update an existing note");
      yield* bots.remember(id, { topic: "Kept", content: "second" });
      assert.strictEqual(yield* fs.readFileString(path.join(dir, kept.file)), "second");
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("refuses to write through a symlink that leaves memory/", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Arthur" });
      const dir = yield* botFolder(id);
      const outside = path.join(dir, "bot.json");
      const before = yield* fs.readFileString(outside);
      const first = yield* bots.remember(id, { topic: "Trap", content: "x" });
      yield* fs.remove(path.join(dir, first.file));
      yield* fs.symlink(outside, path.join(dir, first.file));
      const refused = yield* bots
        .remember(id, { topic: "Trap", content: "overwritten" })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "BotMemoryRefusedError");
      assert.strictEqual(yield* fs.readFileString(outside), before);

      yield* fs.remove(path.join(dir, "MEMORY.md"));
      yield* fs.symlink(outside, path.join(dir, "MEMORY.md"));
      yield* fs.remove(path.join(dir, first.file));
      const indexRefused = yield* bots
        .remember(id, { topic: "Other", content: "x" })
        .pipe(Effect.flip);
      assert.strictEqual(indexRefused._tag, "BotMemoryRefusedError");
      assert.strictEqual(yield* fs.readFileString(outside), before);
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("creates an empty MEMORY.md for a task when it is missing", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Arthur" });
      const index = path.join(yield* botFolder(id), "MEMORY.md");
      yield* fs.remove(index);
      const task = yield* bots.task(id);
      assert.strictEqual(task.memoryIndex, "");
      assert.strictEqual(yield* fs.readFileString(index), "");
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("cuts a memory file at the limit and says so, and reads only regular files", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { id } = yield* bots.create({ name: "Arthur" });
      const dir = yield* botFolder(id);
      const read = (file: string) => bots.readMemory({ id, path: BotMemoryPath.make(file) });
      yield* fs.writeFileString(
        path.join(dir, "memory", "exact.md"),
        "é".repeat(BOT_MEMORY_MAX_CHARS),
      );
      assert.strictEqual((yield* read("memory/exact.md")).length, BOT_MEMORY_MAX_CHARS);
      yield* fs.writeFileString(
        path.join(dir, "memory", "long.md"),
        "é".repeat(BOT_MEMORY_MAX_CHARS + 1),
      );
      const cut = yield* read("memory/long.md");
      assert.strictEqual(cut, `${"é".repeat(BOT_MEMORY_MAX_CHARS)}\n[truncated]`);
      yield* fs.makeDirectory(path.join(dir, "memory", "folder.md"));
      assert.strictEqual(
        (yield* read("memory/folder.md").pipe(Effect.flip))._tag,
        "BotNotFoundError",
      );
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("keeps a bot's settings out of its folder: editing bot.json changes none", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = ProjectId.make("project-1");
      const bot = yield* bots.create({
        name: "Arthur",
        permissions: "auto-accept-edits",
        projects: [project],
      });
      const file = path.join(yield* botFolder(bot.id), "bot.json");
      // An older version still finds them in bot.json.
      const written = JSON.parse(yield* fs.readFileString(file));
      assert.include(written, { permissions: "auto-accept-edits", mergesAlone: false });
      yield* fs.writeFileString(
        file,
        JSON.stringify({
          ...written,
          permissions: "full-access",
          mergesAlone: true,
          threadsAtOnce: 20,
          createsBots: true,
          projects: [],
        }),
      );
      const read = yield* bots.get(bot.id);
      assert.include(read, { permissions: "auto-accept-edits", mergesAlone: false });
      assert.isUndefined(read.threadsAtOnce);
      assert.isUndefined(read.createsBots);
      yield* bots.update({ id: bot.id, threadsAtOnce: 5 });
      assert.strictEqual((yield* bots.get(bot.id)).threadsAtOnce, 5);
      yield* bots.update({ id: bot.id, createsBots: true });
      assert.include(yield* bots.get(bot.id), { threadsAtOnce: 5, createsBots: true });
      assert.deepStrictEqual(read.projects, [project]);
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("shows a bot without settings on the most cautious ones, and saves nothing", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const settings = yield* settingsFile;
      const bot = yield* bots.create({
        name: "Arthur",
        permissions: "full-access",
        projects: [ProjectId.make("project-1")],
        skills: ["review"],
      });
      yield* fs.remove(yield* settings(bot.id));
      yield* TestClock.adjust("1 second");

      const read = yield* bots.get(bot.id);
      assert.include(read, {
        permissions: "approval-required",
        mergesAlone: false,
        model: null,
        effort: null,
        settingsNotice: "missing",
        createdAt: bot.createdAt,
      });
      assert.deepStrictEqual([read.projects, read.skills], [[], []]);
      // Reading writes nothing, and neither does the server adding a project or a new name.
      yield* bots.update({ id: bot.id, addProjects: [ProjectId.make("project-2")], name: "Art" });
      yield* bots.setMainThread(bot.id, ThreadId.make("thread-1"));
      assert.isFalse(yield* fs.exists(yield* settings(bot.id)));
      assert.strictEqual((yield* bots.get(bot.id)).settingsNotice, "missing");
      // bot.json keeps the settings it had, for taking them later.
      const written = JSON.parse(
        yield* fs.readFileString((yield* Path.Path).join(yield* botFolder(bot.id), "bot.json")),
      );
      assert.include(written, { name: "Art", permissions: "full-access" });

      // A person setting one saves them, as a new start for the rights tied to the bot.
      yield* bots.update({ id: bot.id, permissions: "auto-accept-edits" });
      const saved = yield* bots.get(bot.id);
      assert.isUndefined(saved.settingsNotice);
      assert.include(saved, { permissions: "auto-accept-edits", name: "Art" });
      assert.notStrictEqual(saved.createdAt, bot.createdAt);
      assert.isTrue(yield* fs.exists(yield* settings(bot.id)));
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("runs on cautious settings while the file does not read, and keeps it aside", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const settings = yield* settingsFile;
      const bot = yield* bots.create({ name: "Arthur", permissions: "full-access" });
      yield* fs.writeFileString(yield* settings(bot.id), "{ not json");

      assert.include(yield* bots.get(bot.id), {
        permissions: "approval-required",
        settingsNotice: "damaged",
      });
      assert.strictEqual(yield* fs.readFileString(yield* settings(bot.id)), "{ not json");

      yield* bots.update({ id: bot.id, permissions: "auto-accept-edits" });
      assert.include(yield* bots.get(bot.id), { permissions: "auto-accept-edits" });
      const dir = path.dirname(yield* settings(bot.id));
      const kept = (yield* fs.readDirectory(dir)).filter((name) =>
        name.startsWith(`${bot.id}.json.damaged-`),
      );
      assert.strictEqual(yield* fs.readFileString(path.join(dir, kept[0]!)), "{ not json");
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("puts a bot back from the trash on cautious settings, not its old ones", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { botsDir } = yield* ServerConfig.ServerConfig;
      const bot = yield* bots.create({ name: "Arthur", permissions: "full-access" });
      yield* bots.remove(bot.id);
      const [trashed] = yield* fs.readDirectory(path.join(botsDir, ".trash"));
      yield* fs.rename(path.join(botsDir, ".trash", trashed!), path.join(botsDir, bot.id));

      assert.include(yield* bots.get(bot.id), {
        permissions: "approval-required",
        settingsNotice: "missing",
      });
    }).pipe(Effect.provide(layerBots())),
  );

  it.effect("takes settings from bot.json once, the first time this version starts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-import-" });
      const layer = Bots.layer.pipe(
        Layer.provideMerge(Layer.fresh(ServerConfig.layerTest(process.cwd(), base))),
      );
      // A bot of an older version: no settings file yet.
      const folder = path.join(base, "bots", "arthur");
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* fs.writeFileString(
        path.join(folder, "bot.json"),
        JSON.stringify({
          id: "arthur",
          name: "Arthur",
          role: "",
          picture: { kind: "yunoo", color: "#38a8f5", accessory: "beret" },
          projects: ["project-1"],
          model: null,
          effort: null,
          permissions: "full-access",
          skills: [],
          mergesAlone: true,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
      );
      const first = yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const read = yield* bots.get("arthur" as BotId);
        yield* fs.remove(path.join(stateDir, "bot-settings", "arthur.json"));
        return read;
      }).pipe(Effect.provide(layer));
      assert.include(first, {
        permissions: "full-access",
        mergesAlone: true,
        createdAt: "2026-01-01T00:00:00.000Z",
      });
      assert.isUndefined(first.settingsNotice);

      // The next start never takes them from bot.json again.
      const second = yield* Effect.gen(function* () {
        return yield* (yield* Bots.Bots).get("arthur" as BotId);
      }).pipe(Effect.provide(layer));
      assert.include(second, { permissions: "approval-required", settingsNotice: "missing" });
    }).pipe(Effect.scoped),
  );

  it.effect("takes every bot's settings and rights in the end, across starts that fail", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-import-" });
      const database = SqlitePersistence.layerFromPath(path.join(base, "s.sqlite"));
      const start = BotAppAccess.layer.pipe(
        Layer.provideMerge(Bots.layer),
        Layer.provideMerge(Layer.fresh(ServerConfig.layerTest(process.cwd(), base))),
        Layer.provideMerge(database),
        Layer.provide(SecureRandom.layerWebCrypto),
      );
      const ids = Array.from({ length: 10 }, (_, index) => `bot${index}`);
      const fixture = (index: number) => ({
        permissions: index % 2 === 0 ? "full-access" : "auto-accept-edits",
        mergesAlone: index % 3 === 0,
        projects: [`project-${index}`],
        skills: [`skill-${index}`],
        createdAt: `2026-0${(index % 9) + 1}-01T00:00:00.000Z`,
      });
      const botJson = (index: number) =>
        JSON.stringify({
          id: ids[index],
          name: `Bot ${index}`,
          role: "",
          picture: { kind: "yunoo", color: "#38a8f5", accessory: "beret" },
          model: null,
          effort: null,
          updatedAt: "2026-01-01T00:00:00.000Z",
          ...fixture(index),
        });
      for (const [index, id] of ids.entries()) {
        yield* fs.makeDirectory(path.join(base, "bots", id), { recursive: true });
        yield* fs.writeFileString(
          path.join(base, "bots", id, "bot.json"),
          index === 3 ? "{ not json" : botJson(index),
        );
      }
      // Rights given by the version before, tied to each bot's creation date.
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        for (const [index, id] of ids.entries()) {
          yield* sql`INSERT INTO bot_generations (bot_id, generation, bot_created_at, created_at)
            VALUES (${id}, ${`g-${id}`}, ${fixture(index).createdAt}, '2026-01-01T00:00:00.000Z')`;
          yield* sql`INSERT INTO bot_app_access (bot_id, generation, account_id, access, granted_at)
            VALUES (${id}, ${`g-${id}`}, 'ca_gmail', 'read', '2026-01-01T00:00:00.000Z')`;
        }
      }).pipe(Effect.provide(database));
      // bot7's settings cannot be written: they point into a folder nobody may write.
      const settingsDir = path.join(base, "userdata", "bot-settings");
      const locked = path.join(base, "locked");
      yield* fs.makeDirectory(settingsDir, { recursive: true });
      yield* fs.makeDirectory(locked);
      yield* fs.chmod(locked, 0o555);
      yield* Effect.addFinalizer(() => fs.chmod(locked, 0o755).pipe(Effect.ignore));
      for (const id of ["bot7", "bot8", "bot9"]) {
        yield* fs.symlink(
          path.join(locked, "sub", `${id}.json`),
          path.join(settingsDir, `${id}.json`),
        );
      }

      // What the app reads at each start, before anything else.
      const look = Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const access = yield* BotAppAccess.BotAppAccess;
        const list = yield* bots.list;
        const rights = yield* Effect.forEach(list.bots, (bot) => access.of(bot.id));
        return { list, rights: rights.map((map) => map.size) };
      });

      const first = yield* Effect.gen(function* () {
        const seen = yield* look;
        // Once their settings can be written, a person sets bot8 and the server gives bot9 a
        // project: both start from their old settings.
        yield* fs.remove(path.join(settingsDir, "bot8.json"));
        yield* fs.remove(path.join(settingsDir, "bot9.json"));
        const bots = yield* Bots.Bots;
        yield* bots.update({ id: "bot8" as BotId, permissions: "auto" });
        yield* bots.update({ id: "bot9" as BotId, addProjects: [ProjectId.make("project-extra")] });
        return seen;
      }).pipe(Effect.provide(start));
      assert.deepStrictEqual(first.list.broken, [{ id: "bot3" }]);
      const seven = first.list.bots.find((bot) => bot.id === "bot7")!;
      assert.include(seven, { permissions: "approval-required", settingsNotice: "missing" });
      assert.strictEqual(first.rights[first.list.bots.indexOf(seven)], 0);

      // bot3's bot.json changes after the failure: it waits for the person.
      yield* fs.writeFileString(path.join(base, "bots", "bot3", "bot.json"), botJson(3));
      const second = yield* look.pipe(Effect.provide(start));
      assert.strictEqual(
        second.list.bots.find((bot) => bot.id === "bot3")!.settingsNotice,
        "changed",
      );
      assert.strictEqual(
        second.list.bots.find((bot) => bot.id === "bot7")!.settingsNotice,
        "missing",
      );

      yield* fs.remove(path.join(settingsDir, "bot7.json"));
      const third = yield* Effect.gen(function* () {
        const before = yield* look;
        const three = before.list.bots.find((bot) => bot.id === "bot3")!;
        assert.strictEqual(three.settingsNotice, "changed");
        // The person sees what would be taken; changed again since, it is refused.
        const shown = three.oldSettings!;
        const { createdAt: _date, ...settings } = fixture(3);
        assert.deepStrictEqual(
          {
            permissions: shown.permissions,
            mergesAlone: shown.mergesAlone,
            projects: [...shown.projects],
            skills: [...shown.skills],
          },
          settings,
        );
        assert.deepStrictEqual([shown.model, shown.effort], [null, null]);
        const bots = yield* Bots.Bots;
        const file = path.join(base, "bots", "bot3", "bot.json");
        yield* fs.writeFileString(
          file,
          JSON.stringify({ ...JSON.parse(botJson(3)), permissions: "auto" }),
        );
        assert.strictEqual(
          (yield* bots
            .update({ id: "bot3" as BotId, takeOldSettings: shown.hash })
            .pipe(Effect.flip))._tag,
          "BotSettingsDecisionError",
        );
        yield* fs.writeFileString(file, botJson(3));
        yield* bots.update({ id: "bot3" as BotId, takeOldSettings: shown.hash });
        return yield* look;
      }).pipe(Effect.provide(start));
      assert.deepStrictEqual(third.list.broken, []);
      const expected = (index: number) =>
        index === 8
          ? { ...fixture(8), permissions: "auto" }
          : index === 9
            ? { ...fixture(9), projects: ["project-9", "project-extra"] }
            : fixture(index);
      for (const [index, id] of ids.entries()) {
        const bot = third.list.bots.find((entry) => entry.id === id)!;
        assert.isUndefined(bot.settingsNotice, id);
        const { permissions, mergesAlone, projects, skills, createdAt } = bot;
        assert.deepStrictEqual(
          { permissions, mergesAlone, projects: [...projects], skills: [...skills], createdAt },
          expected(index),
          id,
        );
      }
      assert.deepStrictEqual(
        third.rights,
        ids.map(() => 1),
      );
      assert.deepStrictEqual(
        JSON.parse(yield* fs.readFileString(path.join(settingsDir, ".imported-from-bot-json")))
          .pending,
        [],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("sets aside the settings of a bot folder gone, and gives them back to it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-aside-" });
      const start = Bots.layer.pipe(
        Layer.provideMerge(Layer.fresh(ServerConfig.layerTest(process.cwd(), base))),
      );
      const get = (id: string) =>
        Effect.gen(function* () {
          return yield* (yield* Bots.Bots).get(id as BotId);
        }).pipe(Effect.provide(start));
      const bots = path.join(base, "bots");
      const settingsDir = path.join(base, "userdata", "bot-settings");
      yield* Effect.gen(function* () {
        yield* (yield* Bots.Bots).create({ name: "Arthur", permissions: "full-access" });
        yield* (yield* Bots.Bots).create({ name: "Thomas", permissions: "full-access" });
      }).pipe(Effect.provide(start));

      // The bots' folder missing or empty, as a disk not plugged in: nothing moves.
      yield* fs.rename(bots, `${bots}-away`);
      yield* Effect.provide(Effect.void, start);
      yield* fs.makeDirectory(bots);
      yield* Effect.provide(Effect.void, start);
      assert.isTrue(yield* fs.exists(path.join(settingsDir, "arthur.json")));
      yield* fs.remove(bots, { recursive: true });
      yield* fs.rename(`${bots}-away`, bots);

      // Arthur's folder away at a start: his settings are set aside, and a folder of another
      // bot under his name does not take them.
      yield* fs.rename(path.join(bots, "arthur"), path.join(base, "arthur-away"));
      yield* Effect.provide(Effect.void, start);
      yield* fs.makeDirectory(path.join(bots, "arthur"));
      const other = JSON.parse(
        yield* fs.readFileString(path.join(base, "arthur-away", "bot.json")),
      );
      yield* fs.writeFileString(
        path.join(bots, "arthur", "bot.json"),
        JSON.stringify({ ...other, createdAt: "2027-01-01T00:00:00.000Z" }),
      );
      yield* Effect.provide(Effect.void, start);
      assert.include(yield* get("arthur"), {
        permissions: "approval-required",
        settingsNotice: "missing",
      });

      // His own folder back: so are his settings, at the next start.
      yield* fs.remove(path.join(bots, "arthur"), { recursive: true });
      yield* fs.rename(path.join(base, "arthur-away"), path.join(bots, "arthur"));
      yield* Effect.provide(Effect.void, start);
      const arthur = yield* get("arthur");
      assert.isUndefined(arthur.settingsNotice);
      assert.strictEqual(arthur.permissions, "full-access");
      assert.isTrue(yield* fs.exists(path.join(settingsDir, "thomas.json")));
    }).pipe(Effect.scoped),
  );

  it.effect("sets an unreadable marker aside and takes the bots without settings again", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-marker-" });
      const start = Bots.layer.pipe(
        Layer.provideMerge(Layer.fresh(ServerConfig.layerTest(process.cwd(), base))),
      );
      const settingsDir = path.join(base, "userdata", "bot-settings");
      const marker = path.join(settingsDir, ".imported-from-bot-json");
      const bot = yield* Effect.gen(function* () {
        return yield* (yield* Bots.Bots).create({ name: "Arthur", permissions: "full-access" });
      }).pipe(Effect.provide(start));
      yield* fs.remove(path.join(settingsDir, "arthur.json"));
      yield* fs.writeFileString(marker, "{ not json");

      const read = yield* Effect.gen(function* () {
        return yield* (yield* Bots.Bots).get(bot.id);
      }).pipe(Effect.provide(start));
      assert.include(read, { permissions: "full-access" });
      assert.isUndefined(read.settingsNotice);
      assert.isTrue(
        (yield* fs.readDirectory(settingsDir)).some((name) =>
          name.startsWith(".imported-from-bot-json.damaged-"),
        ),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the bots still to take when the first bot is made on an empty folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-first-" });
      const settingsDir = path.join(base, "userdata", "bot-settings");
      const marker = path.join(settingsDir, ".imported-from-bot-json");
      yield* fs.makeDirectory(settingsDir, { recursive: true });
      const pending = JSON.stringify({
        at: "2026-01-01T00:00:00.000Z",
        pending: [{ id: "arthur", hash: "h" }],
      });
      yield* fs.writeFileString(marker, pending);
      yield* Effect.gen(function* () {
        yield* (yield* Bots.Bots).create({ name: "Thomas" });
      }).pipe(
        Effect.provide(
          Bots.layer.pipe(
            Layer.provideMerge(Layer.fresh(ServerConfig.layerTest(process.cwd(), base))),
          ),
        ),
      );
      assert.strictEqual(yield* fs.readFileString(marker), pending);
    }).pipe(Effect.scoped),
  );

  it.effect("waits for the person's choice about old settings that changed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bots-choice-" });
      // A home of its own: a new skill is shared there.
      const start = Bots.layer.pipe(
        Layer.provideMerge(Layer.fresh(ServerConfig.layerTest(process.cwd(), base))),
        Layer.provide(Layer.succeed(HostProcess.HomeDirectory, path.join(base, "home"))),
        Layer.provide(Layer.succeed(HostProcess.Environment, {})),
      );
      const settingsDir = path.join(base, "userdata", "bot-settings");
      const marker = path.join(settingsDir, ".imported-from-bot-json");
      for (const id of ["arthur", "max", "thomas", "zoe"]) {
        yield* fs.makeDirectory(path.join(base, "bots", id, "skills"), { recursive: true });
        yield* fs.writeFileString(
          path.join(base, "bots", id, "bot.json"),
          JSON.stringify({
            id,
            name: id,
            role: "",
            picture: { kind: "yunoo", color: "#38a8f5", accessory: "beret" },
            projects: ["project-1"],
            model: null,
            effort: null,
            permissions: "full-access",
            skills: ["review"],
            mergesAlone: true,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          }),
        );
      }
      // Thomas fails to be taken at the first start: his settings can't be written.
      const locked = path.join(base, "locked");
      yield* fs.makeDirectory(settingsDir, { recursive: true });
      yield* fs.makeDirectory(locked);
      yield* fs.chmod(locked, 0o555);
      yield* Effect.addFinalizer(() => fs.chmod(locked, 0o755).pipe(Effect.ignore));
      for (const id of ["max", "thomas"]) {
        yield* fs.symlink(
          path.join(locked, "sub", `${id}.json`),
          path.join(settingsDir, `${id}.json`),
        );
      }
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        // Thomas, still to take with the same old settings, gets a skill he already had.
        yield* fs.remove(path.join(settingsDir, "thomas.json"));
        yield* bots.createSkill({
          id: "thomas" as BotId,
          name: "review" as BotSkillName,
          description: "",
        });
        assert.deepStrictEqual((yield* bots.get("thomas" as BotId)).skills, ["review"]);
      }).pipe(Effect.provide(start));

      // Arthur and Zoe still to take, with old settings changed since Yunoo tried.
      yield* fs.remove(path.join(settingsDir, "arthur.json"));
      yield* fs.remove(path.join(settingsDir, "zoe.json"));
      yield* fs.writeFileString(
        marker,
        JSON.stringify({
          at: "2026-01-01T00:00:00.000Z",
          pending: [
            { id: "arthur", hash: "older" },
            { id: "zoe", hash: "older" },
            ...JSON.parse(yield* fs.readFileString(marker)).pending,
          ],
        }),
      );
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const arthur = yield* bots.get("arthur" as BotId);
        assert.strictEqual(arthur.settingsNotice, "changed");
        // A change, or a skill, does not choose for the person.
        assert.strictEqual(
          (yield* bots.update({ id: arthur.id, permissions: "auto" }).pipe(Effect.flip))._tag,
          "BotSettingsDecisionError",
        );
        assert.strictEqual(
          (yield* bots
            .createSkill({ id: arthur.id, name: "notes" as BotSkillName, description: "" })
            .pipe(Effect.flip))._tag,
          "BotSettingsDecisionError",
        );
        // A new skill for several bots goes to those who can take it, and names the one waiting.
        const saved = yield* bots.saveSkill({
          name: BotSkillName.make("standup"),
          description: "Sums up the day.",
          files: [{ path: "SKILL.md", content: "# Standup" }],
          target: { kind: "new", botIds: [arthur.id, "thomas" as BotId] },
          projectRoots: [],
        });
        assert.deepStrictEqual(saved.waiting, [{ id: arthur.id, name: "arthur" }]);
        assert.include((yield* bots.get("thomas" as BotId)).skills, "standup");
        // Starting over keeps the change on cautious settings.
        const fresh = yield* bots.update({ id: arthur.id, permissions: "auto", startOver: true });
        assert.include(fresh, { permissions: "auto", mergesAlone: false });
        assert.isUndefined(fresh.settingsNotice);
        assert.deepStrictEqual(fresh.projects, []);
        // Starting over never takes old settings, even unchanged ones.
        yield* fs.remove(path.join(settingsDir, "max.json"));
        const max = yield* bots.update({ id: "max" as BotId, startOver: true });
        assert.include(max, { permissions: "approval-required", mergesAlone: false });
        assert.deepStrictEqual(max.skills, []);
        // Deleting Zoe takes her off the bots still to take.
        yield* bots.remove("zoe" as BotId);
      }).pipe(Effect.provide(start));
      assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(marker)).pending, []);
    }).pipe(Effect.scoped),
  );
});
