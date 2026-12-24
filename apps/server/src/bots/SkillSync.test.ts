import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotSkillName, ThreadId } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as Bots from "./Bots.ts";
import * as SkillSync from "./SkillSync.ts";

/** The real bots, git and sync over a temporary home and data folder. */
const layerAt = (home: string, baseDir: string, files?: FileSystem.FileSystem) =>
  SkillSync.layer.pipe(
    files === undefined
      ? Layer.provide(Layer.empty)
      : Layer.provide(Layer.succeed(FileSystem.FileSystem, files)),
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
          revertPlan.folders.map((folder) => [folder.path, folder.problem === null]).toSorted(),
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
          ...(plan.draftPrint === undefined ? {} : { draftPrint: plan.draftPrint }),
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

  it.effect("writes only the proposal that was read, from a draft of this skill", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const posix = (yield* HostProcess.Platform) !== "win32";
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
        const draftOf = Effect.fnUntraced(function* (id: string, merge: string | null) {
          const ref = { botId: bot.id, id };
          const { folder } = yield* bots.createSkillDraft({
            ...ref,
            request: "",
            threadId: ThreadId.make(`merge-${id}`),
            ...(merge === null ? {} : { merge: { name: BotSkillName.make(merge) } }),
          });
          yield* fs.writeFileString(
            path.join(folder, "SKILL.md"),
            "---\nname: review\n---\nBoth\n",
          );
          return { ref, folder };
        });
        const { ref, folder } = yield* draftOf("6f0d2c1a-7d8f-4e3b-9a6c-1f2d3e4c5b6a", "review");
        const keep = path.join(kept, "SKILL.md");
        const reason = <A, E extends { readonly _tag: string }, R>(
          effect: Effect.Effect<A, E, R>,
        ) =>
          effect.pipe(
            Effect.flip,
            Effect.map((error) => ("reason" in error ? String(error.reason) : error._tag)),
          );
        const planned = (draftToken: string) =>
          sync.plan({ name: review, keep, from: ref, draftToken, projectRoots: [] });
        const applied = (draftPrint: string | undefined) =>
          sync.apply({
            name: review,
            keep,
            skip: [],
            from: ref,
            ...(draftPrint === undefined ? {} : { draftPrint }),
            projectRoots: [],
          });
        const token = (yield* bots.readSkillDraft(ref)).token;
        const plan = yield* planned(token);
        assert.isString(plan.draftPrint);
        // The bot writes again after the proposal was read: nothing is written.
        yield* fs.writeFileString(path.join(folder, "SKILL.md"), "---\nname: review\n---\nMore\n");
        assert.strictEqual(yield* reason(planned(token)), "draft-changed");
        assert.strictEqual(yield* reason(applied(plan.draftPrint)), "draft-changed");
        assert.strictEqual(yield* reason(applied(undefined)), "draft-changed");
        assert.include(yield* read(kept), "Kept");
        // A header naming another skill, or a draft that is not this skill's merge.
        yield* fs.writeFileString(path.join(folder, "SKILL.md"), "---\nname: other\n---\nBoth\n");
        const renamed = yield* planned((yield* bots.readSkillDraft(ref)).token).pipe(
          Effect.map((found) => found.draftPrint),
          Effect.orElseSucceed(() => undefined),
        );
        assert.strictEqual(yield* reason(applied(renamed)), "draft-mismatch");
        const plain = yield* draftOf("7a1e3d2b-8e9f-4f4c-8b7d-2e3f4a5b6c7d", null);
        assert.strictEqual(
          yield* reason(
            sync.apply({ name: review, keep, skip: [], from: plain.ref, projectRoots: [] }),
          ),
          "draft-mismatch",
        );
        yield* fs.writeFileString(path.join(folder, "SKILL.md"), "---\nname: review\n---\nBoth\n");
        if (posix) {
          // A link in the draft: refused, even pointing inside it.
          yield* fs.symlink("SKILL.md", path.join(folder, "notes.md"));
          const linked = (yield* planned((yield* bots.readSkillDraft(ref)).token).pipe(
            Effect.option,
          )).pipe((found) => (found._tag === "Some" ? found.value.draftPrint : undefined));
          assert.strictEqual(yield* reason(applied(linked)), "unsafe-link");
          yield* fs.remove(path.join(folder, "notes.md"));
        }
        assert.include(yield* read(kept), "Kept");
        const fresh = yield* planned((yield* bots.readSkillDraft(ref)).token);
        const result = yield* applied(fresh.draftPrint);
        assert.deepStrictEqual(result.failed, []);
        assert.include(yield* read(codex), "Both");
      }).pipe(Effect.provide(layerAt(home, path.join(home, "yunoo"))));
    }).pipe(Effect.scoped),
  );

  it.effect("takes no original from a folder a failed write never touched", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      if ((yield* HostProcess.Platform) === "win32" || (yield* HostProcess.Username) === "root") {
        return;
      }
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const kept = path.join(home, ".claude", "skills", "review");
      const codex = path.join(home, ".codex", "skills", "review");
      for (const [dir, text] of [
        [kept, "Kept"],
        [codex, "Codex"],
      ] as const) {
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.writeFileString(path.join(dir, "SKILL.md"), `---\nname: review\n---\n${text}\n`);
      }
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        const keep = path.join(kept, "SKILL.md");
        yield* fs.chmod(codex, 0o555);
        const first = yield* sync.apply({ name: review, keep, skip: [], projectRoots: [] });
        assert.deepStrictEqual(
          first.failed.map((copy) => copy.path),
          [path.join(codex, "SKILL.md")],
        );
        yield* fs.chmod(codex, 0o755);
        // Changed by hand, then kept again: "go back" brings the hand change back.
        yield* fs.writeFileString(
          path.join(codex, "SKILL.md"),
          "---\nname: review\n---\nBy hand\n",
        );
        const second = yield* sync.apply({ name: review, keep, skip: [], projectRoots: [] });
        assert.deepStrictEqual(second.failed, []);
        assert.include(yield* fs.readFileString(path.join(codex, "SKILL.md")), "Kept");
        const reverted = yield* sync.revert({ name: review });
        assert.deepStrictEqual(reverted.failed, []);
        assert.include(yield* fs.readFileString(path.join(codex, "SKILL.md")), "By hand");
      }).pipe(Effect.provide(layerAt(home, path.join(home, "yunoo"))));
    }).pipe(Effect.scoped),
  );

  it.effect("writes through no link, at any level, and says so before", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // Links need rights on Windows; the check is the same there.
      if ((yield* HostProcess.Platform) === "win32") return;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const kept = path.join(home, ".claude", "skills", "review");
      const shared = path.join(home, ".agents", "skills", "review");
      for (const [dir, text] of [
        [kept, "Kept"],
        [shared, "Shared"],
      ] as const) {
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.writeFileString(path.join(dir, "SKILL.md"), `---\nname: review\n---\n${text}\n`);
      }
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        const keep = path.join(kept, "SKILL.md");
        yield* sync.apply({ name: review, keep, skip: [], projectRoots: [] });
        // `.agents` becomes a link to another folder: the noted path now leads elsewhere.
        const elsewhere = path.join(home, "elsewhere");
        yield* fs.rename(path.join(home, ".agents"), elsewhere);
        yield* fs.symlink(elsewhere, path.join(home, ".agents"));
        const through = path.join(elsewhere, "skills", "review", "SKILL.md");
        yield* fs.writeFileString(through, "---\nname: review\n---\nElsewhere\n");
        const restored = yield* sync.restore({ name: review });
        assert.deepStrictEqual(
          restored.failed.map((copy) => copy.reason),
          ["link"],
        );
        assert.include(yield* fs.readFileString(through), "Elsewhere");
        const plan = yield* sync.revertPlan({ name: review });
        assert.deepStrictEqual(
          plan.folders.filter((folder) => folder.problem !== null).map((folder) => folder.problem),
          ["link"],
        );
        // Gone under the link: nothing is made there either.
        yield* fs.remove(path.join(elsewhere, "skills"), { recursive: true });
        const reverted = yield* sync.revert({ name: review });
        assert.deepStrictEqual(
          reverted.failed.map((copy) => copy.reason),
          ["link"],
        );
        assert.isFalse(yield* fs.exists(path.join(elsewhere, "skills")));
      }).pipe(Effect.provide(layerAt(home, path.join(home, "yunoo"))));
    }).pipe(Effect.scoped),
  );

  it.effect("clears nothing in doubt, and says when an original's backup is missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const kept = path.join(home, ".claude", "skills", "review");
      const shared = path.join(home, ".agents", "skills", "review");
      for (const [dir, text] of [
        [kept, "Kept"],
        [shared, "Shared"],
      ] as const) {
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.writeFileString(path.join(dir, "SKILL.md"), `---\nname: review\n---\n${text}\n`);
      }
      const baseDir = path.join(home, "yunoo");
      const records = path.join(baseDir, "skill-sync", "review");
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        const keep = path.join(kept, "SKILL.md");
        yield* sync.apply({ name: review, keep, skip: [], projectRoots: [] });
        for (const round of [1, 2]) {
          yield* fs.writeFileString(keep, `---\nname: review\n---\nKept ${round}\n`);
          yield* sync.afterEdit(keep);
        }
        const before = yield* sync.backups({ name: review });
        assert.isAbove(before.oldCount, 0);
        // The originals or the state unreadable: refused, nothing removed.
        for (const file of ["originals.json", "state.json"]) {
          const text = yield* fs.readFileString(path.join(records, file));
          yield* fs.writeFileString(path.join(records, file), "{ not json");
          const refused = yield* sync.prune({ name: review }).pipe(Effect.flip);
          assert.strictEqual(refused._tag, "SkillSyncRecordsError");
          yield* fs.writeFileString(path.join(records, file), text);
          assert.strictEqual((yield* sync.backups({ name: review })).count, before.count);
        }
        // An original's backup gone: "go back" says so, and leaves the folder as it is.
        const originals = yield* fs.readFileString(path.join(records, "originals.json"));
        const sharedId = Object.entries(
          JSON.parse(originals) as Record<string, { readonly id: string }>,
        ).find(([dir]) => dir.includes(".agents"))?.[1].id;
        assert.isDefined(sharedId);
        yield* fs.remove(path.join(records, "backups", sharedId ?? ""), { recursive: true });
        const plan = yield* sync.revertPlan({ name: review });
        assert.deepStrictEqual(
          plan.folders.map((folder) => folder.problem),
          ["no-backup"],
        );
        const reverted = yield* sync.revert({ name: review });
        assert.deepStrictEqual(
          reverted.failed.map((copy) => copy.reason),
          ["no-backup"],
        );
        assert.include(yield* fs.readFileString(path.join(shared, "SKILL.md")), "Kept 2");
      }).pipe(Effect.provide(layerAt(home, baseDir)));
    }).pipe(Effect.scoped),
  );

  it.effect("stops at a list of originals that does not read, and rewrites none of it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const baseDir = path.join(home, "yunoo");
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
      const records = path.join(baseDir, "skill-sync", "review");
      const list = path.join(records, "originals.json");
      const keep = path.join(kept, "SKILL.md");
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        yield* sync.apply({ name: review, keep, skip: [], projectRoots: [] });
        const whole = yield* fs.readFileString(list);
        assert.strictEqual(Object.keys(JSON.parse(whole) as object).length, 2);
        // Cut short: every action stops before writing, and the list stays as it is.
        const cut = whole.slice(0, Math.floor(whole.length / 2));
        yield* fs.writeFileString(list, cut);
        yield* fs.writeFileString(
          path.join(codex, "SKILL.md"),
          "---\nname: review\n---\nBy hand\n",
        );
        const count = (yield* fs.readDirectory(path.join(records, "backups"))).length;
        for (const action of [
          sync.apply({ name: review, keep, skip: [], projectRoots: [] }).pipe(Effect.asVoid),
          sync.restore({ name: review }).pipe(Effect.asVoid),
          sync.prune({ name: review }).pipe(Effect.asVoid),
          sync.revert({ name: review }).pipe(Effect.asVoid),
          sync.revertPlan({ name: review }).pipe(Effect.asVoid),
        ]) {
          const refused = yield* Effect.flip(action);
          assert.strictEqual(refused._tag, "SkillSyncRecordsError");
          assert.include(refused.message, records);
        }
        assert.strictEqual(yield* fs.readFileString(list), cut);
        // The page says so by itself, through what it reads of the backups.
        assert.strictEqual((yield* sync.backups({ name: review })).unreadable, records);
        assert.include(yield* fs.readFileString(path.join(codex, "SKILL.md")), "By hand");
        assert.strictEqual((yield* fs.readDirectory(path.join(records, "backups"))).length, count);
        assert.isTrue(yield* fs.exists(path.join(records, "state.json")));
        // Read again, "go back" brings both originals back.
        yield* fs.writeFileString(list, whole);
        assert.isNull((yield* sync.backups({ name: review })).unreadable);
        const reverted = yield* sync.revert({ name: review });
        assert.deepStrictEqual(reverted.failed, []);
        assert.include(yield* fs.readFileString(path.join(shared, "SKILL.md")), "Shared");
        assert.include(yield* fs.readFileString(path.join(codex, "SKILL.md")), "Codex");
      }).pipe(Effect.provide(layerAt(home, baseDir)));
    }).pipe(Effect.scoped),
  );

  it.effect("starts with a skill whose list does not read, and the others work", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const baseDir = path.join(home, "yunoo");
      const other = BotSkillName.make("deploy");
      for (const name of ["review", "deploy"]) {
        for (const [root, text] of [
          [".claude", "Kept"],
          [".agents", "Shared"],
        ] as const) {
          const dir = path.join(home, root, "skills", name);
          yield* fs.makeDirectory(dir, { recursive: true });
          yield* fs.writeFileString(
            path.join(dir, "SKILL.md"),
            `---\nname: ${name}\n---\n${text}\n`,
          );
        }
      }
      const keepOf = (name: string) => path.join(home, ".claude", "skills", name, "SKILL.md");
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        yield* sync.apply({ name: review, keep: keepOf("review"), skip: [], projectRoots: [] });
        yield* sync.apply({ name: other, keep: keepOf("deploy"), skip: [], projectRoots: [] });
      }).pipe(Effect.provide(layerAt(home, baseDir)));
      const list = path.join(baseDir, "skill-sync", "review", "originals.json");
      yield* fs.writeFileString(list, "{");
      // Started again: the broken list is left as it is, and the other skill goes back.
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        assert.strictEqual(yield* fs.readFileString(list), "{");
        const reverted = yield* sync.revert({ name: other });
        assert.deepStrictEqual(reverted.failed, []);
        assert.include(
          yield* fs.readFileString(path.join(home, ".agents", "skills", "deploy", "SKILL.md")),
          "Shared",
        );
      }).pipe(Effect.provide(layerAt(home, baseDir)));
    }).pipe(Effect.scoped),
  );
  it.effect("brings back Oh My Pi's skills folder, never a deleted bot's", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const baseDir = path.join(home, "yunoo");
      const kept = path.join(home, ".claude", "skills", "review");
      const omp = path.join(home, ".omp", "agent", "skills", "review");
      yield* Effect.gen(function* () {
        const bots = yield* Bots.Bots;
        const sync = yield* SkillSync.SkillSync;
        const bot = yield* bots.create({ name: "Juno" });
        const own = path.join(baseDir, "bots", bot.id, "skills", "review");
        for (const [dir, text] of [
          [kept, "Kept"],
          [omp, "Omp"],
          [own, "Own"],
        ] as const) {
          yield* fs.makeDirectory(dir, { recursive: true });
          yield* fs.writeFileString(
            path.join(dir, "SKILL.md"),
            `---\nname: review\n---\n${text}\n`,
          );
        }
        const keep = path.join(kept, "SKILL.md");
        const applied = yield* sync.apply({ name: review, keep, skip: [], projectRoots: [] });
        assert.deepStrictEqual(applied.failed, []);
        // Oh My Pi gone from the home folder, and the bot deleted with its folder.
        yield* fs.remove(path.join(home, ".omp"), { recursive: true });
        yield* fs.remove(path.join(baseDir, "bots", bot.id), { recursive: true });
        const plan = yield* sync.revertPlan({ name: review });
        assert.deepStrictEqual(
          plan.folders.map((folder) => [folder.path.includes(".omp"), folder.problem]).toSorted(),
          [
            [false, "missing-parent"],
            [true, null],
          ],
        );
        yield* sync.revert({ name: review });
        assert.include(yield* fs.readFileString(path.join(omp, "SKILL.md")), "Omp");
        assert.isFalse(yield* fs.exists(path.join(baseDir, "bots", bot.id)));
      }).pipe(Effect.provide(layerAt(home, baseDir)));
    }).pipe(Effect.scoped),
  );

  it.effect("puts a folder back by swapping it in whole, even after a stop halfway", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
      const baseDir = path.join(home, "yunoo");
      const kept = path.join(home, ".claude", "skills", "review");
      const shared = path.join(home, ".agents", "skills", "review");
      for (const [dir, text] of [
        [kept, "Kept"],
        [shared, "Shared"],
      ] as const) {
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.writeFileString(path.join(dir, "SKILL.md"), `---\nname: review\n---\n${text}\n`);
      }
      const skills = path.join(home, ".agents", "skills");
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        yield* sync.apply({
          name: review,
          keep: path.join(kept, "SKILL.md"),
          skip: [],
          projectRoots: [],
        });
      }).pipe(Effect.provide(layerAt(home, baseDir)));
      // A stop between the two renames: the folder is beside, under its hidden name.
      yield* fs.rename(shared, path.join(skills, ".yunoo-review.old"));
      yield* fs.makeDirectory(path.join(skills, ".yunoo-review.new"));
      yield* Effect.gen(function* () {
        const sync = yield* SkillSync.SkillSync;
        assert.include(yield* fs.readFileString(path.join(shared, "SKILL.md")), "Kept");
        assert.deepStrictEqual(yield* fs.readDirectory(skills), ["review"]);
        const reverted = yield* sync.revert({ name: review });
        assert.deepStrictEqual(reverted.failed, []);
        assert.include(yield* fs.readFileString(path.join(shared, "SKILL.md")), "Shared");
        assert.deepStrictEqual(yield* fs.readDirectory(skills), ["review"]);
      }).pipe(Effect.provide(layerAt(home, baseDir)));
    }).pipe(Effect.scoped),
  );

  it.effect("puts the folder back at once whichever step of a swap fails", () =>
    Effect.gen(function* () {
      const base = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // The swap's steps: writing the copy beside, the first rename, the second, the cleanup.
      const steps = [
        (method: string, at: string) => method === "writeFileString" && at.includes(".yunoo-"),
        // The folder is named by its real path, which may differ from the temporary one.
        (method: string, at: string, folder: string) =>
          method === "rename" && at.endsWith(folder.slice(folder.indexOf(".agents"))),
        (method: string, at: string) => method === "rename" && at.includes(".yunoo-review.new"),
        (method: string, at: string) => method === "remove" && at.includes(".yunoo-review.old"),
      ];
      for (const [index, fails] of steps.entries()) {
        const home = yield* base.makeTempDirectoryScoped({ prefix: "yunoo-skill-sync-" });
        const baseDir = path.join(home, "yunoo");
        const kept = path.join(home, ".claude", "skills", "review");
        const shared = path.join(home, ".agents", "skills", "review");
        for (const [dir, text] of [
          [kept, "Kept"],
          [shared, "Shared"],
        ] as const) {
          yield* base.makeDirectory(dir, { recursive: true });
          yield* base.writeFileString(
            path.join(dir, "SKILL.md"),
            `---\nname: review\n---\n${text}\n`,
          );
        }
        const armed = { on: false };
        const crash = PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "swap",
          description: `Failed at step ${index}.`,
        });
        const once = (method: string, at: string) => {
          if (!armed.on || !fails(method, at, shared)) return false;
          armed.on = false;
          return true;
        };
        const files = FileSystem.FileSystem.of({
          ...base,
          writeFileString: (...args: Parameters<typeof base.writeFileString>) =>
            once("writeFileString", args[0]) ? Effect.fail(crash) : base.writeFileString(...args),
          writeFile: (...args: Parameters<typeof base.writeFile>) =>
            once("writeFileString", args[0]) ? Effect.fail(crash) : base.writeFile(...args),
          rename: (...args: Parameters<typeof base.rename>) =>
            once("rename", args[0]) ? Effect.fail(crash) : base.rename(...args),
          remove: (...args: Parameters<typeof base.remove>) =>
            once("remove", args[0]) ? Effect.fail(crash) : base.remove(...args),
        });
        yield* Effect.gen(function* () {
          const sync = yield* SkillSync.SkillSync;
          yield* sync.apply({
            name: review,
            keep: path.join(kept, "SKILL.md"),
            skip: [],
            projectRoots: [],
          });
          armed.on = true;
          yield* sync.revert({ name: review });
          // Whatever failed, the folder is whole right away: the version before, or the one after.
          const now = yield* base.readFileString(path.join(shared, "SKILL.md"));
          assert.isTrue(now.includes("Kept") || now.includes("Shared"), `step ${index}: ${now}`);
          assert.isFalse(armed.on, `step ${index} was reached`);
          // Asked again, it goes through and leaves nothing beside.
          const again = yield* sync.revert({ name: review });
          assert.deepStrictEqual(again.failed, [], `step ${index}`);
          assert.include(yield* base.readFileString(path.join(shared, "SKILL.md")), "Shared");
          assert.deepStrictEqual(
            yield* base.readDirectory(path.join(home, ".agents", "skills")),
            ["review"],
            `step ${index}`,
          );
        }).pipe(Effect.provide(layerAt(home, baseDir, files)));
      }
    }).pipe(Effect.scoped),
  );
});
