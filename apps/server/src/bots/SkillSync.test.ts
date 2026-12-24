import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotSkillName, ThreadId } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as Bots from "./Bots.ts";
import * as SkillSync from "./SkillSync.ts";

/** The real bots, git and sync over a temporary home and data folder. */
const layerAt = (home: string, baseDir: string) =>
  SkillSync.layer.pipe(
    Layer.provideMerge(Bots.layer),
    Layer.provideMerge(GitVcsDriver.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
    Layer.provide(Layer.succeed(HostProcess.HomeDirectory, home)),
    Layer.provide(Layer.succeed(HostProcess.Environment, {})),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const review = BotSkillName.make("review");

it.layer(NodeServices.layer)("SkillSync", (it) => {
  it.effect("keeps one version everywhere, tells changes apart, and puts the old files back", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const windows = (yield* HostProcess.Platform) === "win32";
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const shop = path.join(home, "work", "shop");
      const kept = path.join(home, ".claude", "skills", "review");
      const codex = path.join(home, ".codex", "skills", "review");
      const project = path.join(shop, ".claude", "skills", "review");
      const write = (dir: string, files: Record<string, string>) =>
        Effect.forEach(Object.entries(files), ([name, content]) =>
          Effect.gen(function* () {
            yield* fs.makeDirectory(path.dirname(path.join(dir, name)), { recursive: true });
            yield* fs.writeFileString(path.join(dir, name), content);
          }),
        );
      yield* write(kept, {
        "SKILL.md": "---\nname: review\ndescription: Kept.\n---\n\nRead the diff.\n",
        "scripts/run.sh": "#!/bin/sh\necho kept\n",
      });
      if (!windows) yield* fs.chmod(path.join(kept, "scripts", "run.sh"), 0o755);
      yield* write(codex, {
        "SKILL.md": "---\nname: review\ndescription: Codex.\n---\n\nOne comment per problem.\n",
        "extra.md": "only here",
        ".git/HEAD": "ref: refs/heads/main\n",
      });
      yield* write(project, {
        "SKILL.md": "---\nname: review\ndescription: Project.\n---\n\nCheck the locks.\n",
      });
      // Every entry with its bytes, mode and modification date, links read as links.
      const snapshot = (dir: string) =>
        Effect.gen(function* () {
          const lines: Array<string> = [];
          for (const entry of (yield* fs.readDirectory(dir, { recursive: true })).toSorted()) {
            const full = path.join(dir, entry);
            const info = yield* fs.stat(full);
            lines.push(
              info.type === "Directory"
                ? `${entry}/`
                : `${entry} ${windows ? "" : (info.mode & 0o777).toString(8)} ${String(info.mtime._tag === "Some" ? Math.floor(info.mtime.value.getTime() / 1000) : 0)} ${Buffer.from(yield* fs.readFile(full)).toString("base64")}`,
            );
          }
          return lines;
        });
      const before = {
        kept: yield* snapshot(kept),
        codex: yield* snapshot(codex),
        project: yield* snapshot(project),
      };
      const baseDir = path.join(home, "yunoo");
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        const keep = path.join(kept, "SKILL.md");
        const plan = yield* sync.plan({ name: review, keep, projectRoots: [shop] });
        assert.deepStrictEqual(
          plan.copies.map((copy) => copy.path).toSorted(),
          [path.join(codex, "SKILL.md"), path.join(project, "SKILL.md")].toSorted(),
        );

        const applied = yield* sync.apply({ name: review, keep, skip: [], projectRoots: [shop] });
        assert.deepStrictEqual(applied.failed, []);
        for (const copy of [codex, project]) {
          assert.strictEqual(
            yield* fs.readFileString(path.join(copy, "SKILL.md")),
            yield* fs.readFileString(path.join(kept, "SKILL.md")),
          );
          assert.strictEqual(
            yield* fs.readFileString(path.join(copy, "scripts", "run.sh")),
            "#!/bin/sh\necho kept\n",
          );
          if (!windows) {
            assert.strictEqual(
              (yield* fs.stat(path.join(copy, "scripts", "run.sh"))).mode & 0o777,
              0o755,
            );
          }
        }
        // A visible file the kept version lacks goes; a hidden one stays.
        assert.isFalse(yield* fs.exists(path.join(codex, "extra.md")));
        assert.isTrue(yield* fs.exists(path.join(codex, ".git", "HEAD")));
        const synced = yield* sync.state({ name: review });
        assert.deepStrictEqual(
          [synced?.keptStatus, ...(synced?.copies ?? []).map((copy) => copy.status)],
          ["synced", "synced", "synced"],
        );

        // Changed elsewhere: said, never copied on its own. Line ends alone are no change.
        yield* fs.writeFileString(path.join(codex, "SKILL.md"), "changed by a bot\n");
        const lf = yield* fs.readFileString(path.join(project, "SKILL.md"));
        yield* fs.writeFileString(path.join(project, "SKILL.md"), lf.replaceAll("\n", "\r\n"));
        const modified = yield* sync.state({ name: review });
        assert.deepStrictEqual(
          (modified?.copies ?? []).map((copy) => [copy.path, copy.status]).toSorted(),
          [
            [path.join(codex, "SKILL.md"), "modified"],
            [path.join(project, "SKILL.md"), "synced"],
          ].toSorted(),
        );
        assert.notInclude(
          yield* fs.readFileString(path.join(kept, "SKILL.md")),
          "changed by a bot",
        );

        // Put back: the kept version again.
        yield* sync.restore({ name: review });
        assert.include(yield* fs.readFileString(path.join(codex, "SKILL.md")), "Read the diff.");

        // An edit in the Atelier reaches every copy.
        yield* fs.writeFileString(
          path.join(kept, "SKILL.md"),
          "---\nname: review\ndescription: Kept.\n---\n\nRead the diff twice.\n",
        );
        yield* sync.afterEdit(path.join(kept, "SKILL.md"));
        assert.include(yield* fs.readFileString(path.join(codex, "SKILL.md")), "twice");
        assert.include(yield* fs.readFileString(path.join(project, "SKILL.md")), "twice");

        // Revert says what it puts back: each copy's own original.
        const revertPlan = yield* sync.revertPlan({ name: review });
        assert.deepStrictEqual(
          revertPlan.folders.map((folder) => [folder.path, folder.restorable]).toSorted(),
          [
            [path.join(codex, "SKILL.md"), true],
            [path.join(project, "SKILL.md"), true],
          ].toSorted(),
        );
        // Then every copy is as it was before Yunoo first replaced it, to the byte. The kept
        // version was never replaced: it keeps the edit made in the Atelier.
        const reverted = yield* sync.revert({ name: review });
        assert.deepStrictEqual(reverted.failed, []);
        assert.deepStrictEqual(
          { codex: yield* snapshot(codex), project: yield* snapshot(project) },
          { codex: before.codex, project: before.project },
        );
        assert.include(yield* fs.readFileString(path.join(kept, "SKILL.md")), "twice");
        assert.isNull(yield* sync.state({ name: review }));
      }).pipe(Effect.provide(layerAt(home, baseDir)));
    }).pipe(Effect.scoped),
  );

  it.effect("names a copy it cannot write and writes the others", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      if ((yield* HostProcess.Platform) === "win32" || (yield* HostProcess.Username) === "root") {
        return;
      }
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const kept = path.join(home, ".claude", "skills", "review");
      const codex = path.join(home, ".codex", "skills", "review");
      const shared = path.join(home, ".agents", "skills", "review");
      for (const [dir, text] of [
        [kept, "Kept"],
        [codex, "Codex"],
        [shared, "Shared"],
      ] as const) {
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.writeFileString(path.join(dir, "SKILL.md"), `---\nname: review\n---\n${text}\n`);
      }
      yield* fs.chmod(codex, 0o555);
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        const result = yield* sync.apply({
          name: review,
          keep: path.join(kept, "SKILL.md"),
          skip: [],
          projectRoots: [],
        });
        assert.deepStrictEqual(
          result.failed.map((copy) => copy.path),
          [path.join(codex, "SKILL.md")],
        );
        assert.include(yield* fs.readFileString(path.join(shared, "SKILL.md")), "Kept");
        assert.include(yield* fs.readFileString(path.join(codex, "SKILL.md")), "Codex");
      }).pipe(Effect.provide(layerAt(home, path.join(home, "yunoo"))));
      yield* fs.chmod(codex, 0o755);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a bot's draft as the one version, writing nothing before", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-merge-" });
      const kept = path.join(home, ".claude", "skills", "review");
      const codex = path.join(home, ".codex", "skills", "review");
      for (const [dir, text] of [
        [kept, "Kept"],
        [codex, "Codex"],
      ] as const) {
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.writeFileString(path.join(dir, "SKILL.md"), `---\nname: review\n---\n${text}\n`);
      }
      const read = (dir: string) => fs.readFileString(path.join(dir, "SKILL.md"));
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const sync = yield* SkillSync.SkillSync;
        const bot = yield* bots.create({ name: "Juno" });
        const ref = { botId: bot.id, id: "6f0d2c1a-7d8f-4e3b-9a6c-1f2d3e4c5b6a" };
        const { folder } = yield* bots.createSkillDraft({
          ...ref,
          request: "",
          threadId: ThreadId.make("merge"),
          merge: { name: review },
        });
        yield* fs.writeFileString(path.join(folder, "SKILL.md"), "---\nname: review\n---\nBoth\n");
        const keep = path.join(kept, "SKILL.md");
        // The plan names the kept folder too, and writes nothing.
        const plan = yield* sync.plan({ name: review, keep, from: ref, projectRoots: [] });
        assert.deepStrictEqual(
          plan.copies.map((copy) => copy.path),
          [keep, path.join(codex, "SKILL.md")],
        );
        assert.include(yield* read(kept), "Kept");
        // A draft that is gone empties nothing.
        const gone = yield* sync
          .apply({
            name: review,
            keep,
            skip: [],
            from: { ...ref, id: "00000000-0000-4000-8000-000000000000" },
            projectRoots: [],
          })
          .pipe(Effect.flip);
        assert.strictEqual(gone._tag, "BotSkillRejectedError");
        assert.include(yield* read(kept), "Kept");
        const result = yield* sync.apply({
          name: review,
          keep,
          skip: [],
          from: ref,
          projectRoots: [],
        });
        assert.deepStrictEqual(result.failed, []);
        assert.include(yield* read(kept), "Both");
        assert.include(yield* read(codex), "Both");
        // Back to where they were.
        yield* sync.revert({ name: review });
        assert.include(yield* read(kept), "Kept");
        assert.include(yield* read(codex), "Codex");
      }).pipe(Effect.provide(layerAt(home, path.join(home, "yunoo"))));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sets aside a copy it cannot read, brings back missing folders, and clears only old backups",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const posix =
          (yield* HostProcess.Platform) !== "win32" && (yield* HostProcess.Username) !== "root";
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
        const kept = path.join(home, ".claude", "skills", "review");
        const codex = path.join(home, ".codex", "skills", "review");
        const shared = path.join(home, ".agents", "skills", "review");
        for (const [dir, text] of [
          [kept, "Kept"],
          [codex, "Codex"],
          [shared, "Shared"],
        ] as const) {
          yield* fs.makeDirectory(dir, { recursive: true });
          yield* fs.writeFileString(
            path.join(dir, "SKILL.md"),
            `---\nname: review\n---\n${text}\n`,
          );
        }
        if (posix) {
          yield* fs.writeFileString(path.join(codex, "private.md"), "locked");
          yield* fs.chmod(path.join(codex, "private.md"), 0o000);
        }
        yield* Effect.gen(function* () {
          const sync = yield* SkillSync.SkillSync;
          const keep = path.join(kept, "SKILL.md");
          if (posix) {
            // A file it cannot read: the copy stays as it is, named, and the others go on.
            const plan = yield* sync.plan({ name: review, keep, projectRoots: [] });
            assert.deepStrictEqual(plan.leftAside, [
              { path: path.join(codex, "SKILL.md"), reason: "unreadable" },
            ]);
            yield* fs.chmod(path.join(codex, "private.md"), 0o644);
          }
          yield* sync.apply({ name: review, keep, skip: [], projectRoots: [] });
          assert.include(yield* fs.readFileString(path.join(shared, "SKILL.md")), "Kept");
          // A few edits make old backups; clearing them keeps every original.
          for (const round of [1, 2, 3]) {
            yield* fs.writeFileString(
              path.join(kept, "SKILL.md"),
              `---\nname: review\n---\nKept ${round}\n`,
            );
            yield* sync.afterEdit(path.join(kept, "SKILL.md"));
          }
          const before = yield* sync.backups({ name: review });
          assert.isAbove(before.oldBytes, 0);
          const after = yield* sync.prune({ name: review });
          assert.strictEqual(after.oldBytes, 0);
          assert.isBelow(after.count, before.count);
          // The whole skills folder gone: "go back" makes it again while the home folder is there.
          yield* fs.remove(path.join(home, ".agents", "skills"), { recursive: true });
          const reverted = yield* sync.revert({ name: review });
          assert.deepStrictEqual(reverted.failed, []);
          assert.include(yield* fs.readFileString(path.join(shared, "SKILL.md")), "Shared");
          assert.include(yield* fs.readFileString(path.join(codex, "SKILL.md")), "Codex");
        }).pipe(Effect.provide(layerAt(home, path.join(home, "yunoo"))));
      }).pipe(Effect.scoped),
  );
});
