import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { type Given, give } from "./botFolders.ts";

it.layer(NodeServices.layer)("give", (it) => {
  const setup = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-give-" }));
    const bot = `${root}/bots/gojo`;
    const out = `${root}/given`;
    const write = (file: string, text: string) =>
      fs
        .makeDirectory(file.slice(0, file.lastIndexOf("/")), { recursive: true })
        .pipe(Effect.andThen(fs.writeFileString(file, text)));
    const files: ReadonlyArray<Given> = [
      { from: `${bot}/SOUL.md`, to: `${out}/SOUL.md`, within: bot },
      { from: `${bot}/memory`, to: `${out}/memory`, within: bot },
      { from: `${bot}/skills/review`, to: `${out}/skills/review`, within: bot, skill: true },
    ];
    return { fs, root, bot, out, write, files };
  });

  it.effect("copies what the bot reads, and leaves nothing of what its owner took away", () =>
    Effect.gen(function* () {
      const { fs, bot, out, write, files } = yield* setup;
      yield* write(`${bot}/SOUL.md`, "Be kind.");
      yield* write(`${bot}/memory/old.md`, "old");
      yield* write(`${bot}/memory/kept.md`, "kept");
      yield* write(`${bot}/skills/review/SKILL.md`, "review");
      yield* write(`${bot}/skills/review/scripts/run.sh`, "run");
      yield* fs.chmod(`${bot}/SOUL.md`, 0o600);
      yield* fs.chmod(`${bot}/skills/review/scripts/run.sh`, 0o700);
      yield* give(files);
      assert.strictEqual(yield* fs.readFileString(`${out}/SOUL.md`), "Be kind.");
      // Read by the bots, written by nobody but the owner, whatever the owner's own modes.
      const mode = (file: string) => Effect.map(fs.stat(file), (info) => info.mode & 0o777);
      assert.strictEqual(yield* mode(`${out}/SOUL.md`), 0o644);
      assert.strictEqual(yield* mode(`${out}/memory`), 0o755);
      assert.strictEqual(yield* mode(`${out}/skills/review/scripts/run.sh`), 0o755);

      yield* write(`${bot}/SOUL.md`, "Be nice.");
      yield* fs.remove(`${bot}/memory/old.md`);
      yield* fs.remove(`${bot}/skills/review/scripts`, { recursive: true });
      yield* give(files);
      assert.strictEqual(yield* fs.readFileString(`${out}/SOUL.md`), "Be nice.");
      assert.deepStrictEqual(yield* fs.readDirectory(`${out}/memory`), ["kept.md"]);
      assert.deepStrictEqual(yield* fs.readDirectory(`${out}/skills/review`), ["SKILL.md"]);

      yield* fs.remove(`${bot}/SOUL.md`);
      yield* fs.remove(`${bot}/skills/review`, { recursive: true });
      yield* give(files);
      assert.isFalse(yield* fs.exists(`${out}/SOUL.md`));
      assert.isFalse(yield* fs.exists(`${out}/skills/review`));
    }),
  );

  it.effect("gives nothing a link leads to, nor a hidden file", () =>
    Effect.gen(function* () {
      const { fs, root, bot, out, write, files } = yield* setup;
      yield* write(`${root}/secret/key`, "secret");
      yield* write(`${bot}/memory/note.md`, "note");
      yield* write(`${bot}/memory/.env`, "TOKEN=1");
      yield* fs.symlink(`${root}/secret/key`, `${bot}/memory/key.md`);
      yield* fs.symlink(`${root}/secret`, `${bot}/memory/folder`);
      yield* fs.symlink(`${root}/secret/key`, `${bot}/SOUL.md`);
      yield* write(`${out}/SOUL.md`, "an earlier copy");
      yield* give(files);
      assert.deepStrictEqual(yield* fs.readDirectory(out), ["memory"]);
      assert.deepStrictEqual(yield* fs.readDirectory(`${out}/memory`), ["note.md"]);
    }),
  );
});
