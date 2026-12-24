import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotSkillName } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Random from "effect/Random";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as Bots from "./Bots.ts";
import * as SkillSync from "./SkillSync.ts";

/**
 * Random runs of syncs, hand edits, restores, edits in the Atelier, reverts and stops halfway.
 * After each run, every content a folder held before Yunoo acted is still in a folder or a
 * backup, and "go back" puts each folder's original back to the byte.
 */
const SEQUENCES = 100;
/** Run first every time, so each launch also covers the same known runs. */
const FIXED_SEEDS = [1, 42, 4_242, 31_337, 900_001];
const review = BotSkillName.make("review");

/** Small and seeded, so a failing run can be played again from its seed. */
const random = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let next = state;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/** The file system of the server, which fails every write once `budget` runs out: a stop. */
const failingFileSystem = (base: FileSystem.FileSystem, budget: { left: number | null }) => {
  const crash = PlatformError.systemError({
    _tag: "Unknown",
    module: "FileSystem",
    method: "write",
    description: "Stopped halfway.",
  });
  const guard = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.suspend((): Effect.Effect<A, E | PlatformError.PlatformError, R> => {
      if (budget.left === null) return effect;
      if (budget.left <= 0) return Effect.fail(crash);
      budget.left -= 1;
      return effect;
    });
  return FileSystem.FileSystem.of({
    ...base,
    // The write that stops leaves its file half written, as a crash would.
    writeFile: (...[path, data, options]: Parameters<typeof base.writeFile>) =>
      budget.left === 0
        ? base
            .writeFile(path, data.subarray(0, Math.floor(data.length / 2)), options)
            .pipe(Effect.ignore, Effect.andThen(Effect.fail(crash)))
        : guard(base.writeFile(path, data, options)),
    writeFileString: (...[path, data, options]: Parameters<typeof base.writeFileString>) =>
      budget.left === 0
        ? base
            .writeFileString(path, data.slice(0, Math.floor(data.length / 2)), options)
            .pipe(Effect.ignore, Effect.andThen(Effect.fail(crash)))
        : guard(base.writeFileString(path, data, options)),
    rename: (...args: Parameters<typeof base.rename>) => guard(base.rename(...args)),
    remove: (...args: Parameters<typeof base.remove>) => guard(base.remove(...args)),
    makeDirectory: (...args: Parameters<typeof base.makeDirectory>) =>
      guard(base.makeDirectory(...args)),
    symlink: (...args: Parameters<typeof base.symlink>) => guard(base.symlink(...args)),
    chmod: (...args: Parameters<typeof base.chmod>) => guard(base.chmod(...args)),
    utimes: (...args: Parameters<typeof base.utimes>) => guard(base.utimes(...args)),
    open: (...args: Parameters<typeof base.open>) => guard(base.open(...args)),
    copy: (...args: Parameters<typeof base.copy>) => guard(base.copy(...args)),
    copyFile: (...args: Parameters<typeof base.copyFile>) => guard(base.copyFile(...args)),
  });
};

it.layer(NodeServices.layer)("SkillSync at random", (it) => {
  it.effect("loses no content and puts every original back, run after run", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const windows = (yield* HostProcess.Platform) === "win32";
      // The seeds run from this one: a failure names its own, to play it again.
      const firstSeed = yield* Random.nextIntBetween(0, 1_000_000);
      yield* Effect.log(`Skill sync random runs from seed ${firstSeed}.`);
      const seeds = [
        ...FIXED_SEEDS,
        ...Array.from({ length: SEQUENCES }, (_, run) => firstSeed + run),
      ];
      for (const seed of seeds) {
        yield* Effect.scoped(oneRun(seed)).pipe(
          Effect.tapCause(() => Effect.logError(`The run with seed ${seed} failed.`)),
        );
      }

      function oneRun(seed: number) {
        return Effect.gen(function* () {
          const next = random(seed);
          const pick = <T>(items: ReadonlyArray<T>): T => items[Math.floor(next() * items.length)]!;
          const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-random-" });
          const shop = path.join(home, "work", "shop");
          const folders = [
            path.join(home, ".claude", "skills", "review"),
            path.join(home, ".codex", "skills", "review"),
            path.join(shop, ".claude", "skills", "review"),
          ];
          const bytes = () => Uint8Array.from({ length: 8 }, () => Math.floor(next() * 256));
          for (const [index, dir] of folders.entries()) {
            yield* fs.makeDirectory(path.join(dir, "scripts"), { recursive: true });
            yield* fs.writeFileString(
              path.join(dir, "SKILL.md"),
              `---\nname: review\n---\nversion ${index} ${next()}\n`,
            );
            yield* fs.writeFileString(path.join(dir, ".hidden"), `hidden ${index} ${next()}`);
            yield* fs.writeFileString(path.join(dir, "scripts", "run.sh"), `echo ${next()}\n`);
            if (!windows) yield* fs.chmod(path.join(dir, "scripts", "run.sh"), 0o755);
            yield* fs.writeFile(path.join(dir, "data.bin"), bytes());
            // Sometimes a copy has a link in it: it is left aside, and its link never followed.
            if (!windows && index === 2 && next() < 0.3) {
              yield* fs.symlink("SKILL.md", path.join(dir, "same.md"));
            }
          }
          const budget: { left: number | null } = { left: null };
          const layer = SkillSync.layer.pipe(
            Layer.provideMerge(Bots.layer),
            Layer.provideMerge(GitVcsDriver.layer),
            Layer.provideMerge(ServerConfig.layerTest(process.cwd(), path.join(home, "yunoo"))),
            Layer.provide(Layer.succeed(HostProcess.HomeDirectory, home)),
            Layer.provide(Layer.succeed(HostProcess.Environment, {})),
            Layer.provide(Layer.succeed(FileSystem.FileSystem, failingFileSystem(fs, budget))),
            Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          );

          /** Every entry of a folder: kind, mode and bytes, links with their target. */
          const snapshot = (dir: string) =>
            Effect.gen(function* () {
              if (!(yield* fs.exists(dir))) return "missing";
              const lines: Array<string> = [];
              for (const entry of (yield* fs.readDirectory(dir, {
                recursive: true,
              })).toSorted()) {
                const full = path.join(dir, entry);
                const info = yield* fs.lstat(full);
                if (info.type === "SymbolicLink")
                  lines.push(`${entry} -> ${yield* fs.readLink(full)}`);
                else if (info.type === "Directory") lines.push(`${entry}/`);
                else {
                  const mode = windows ? "" : (info.mode & 0o777).toString(8);
                  lines.push(
                    `${entry} ${mode} ${Buffer.from(yield* fs.readFile(full)).toString("base64")}`,
                  );
                }
              }
              return lines.join("\n");
            });
          /** The contents a folder holds: each file's bytes, each link's target. */
          const contents = (dir: string) =>
            Effect.gen(function* () {
              const found: Array<string> = [];
              if (!(yield* fs.exists(dir))) return found;
              for (const entry of yield* fs.readDirectory(dir, { recursive: true })) {
                // A backup a stop left halfway is not one; the next start removes it.
                if (entry.split(/[\\/]/)[0]?.endsWith(".partial")) continue;
                const full = path.join(dir, entry);
                const info = yield* fs.lstat(full);
                if (info.type === "SymbolicLink") found.push(`link ${yield* fs.readLink(full)}`);
                else if (info.type === "File") {
                  found.push(Buffer.from(yield* fs.readFile(full)).toString("base64"));
                }
              }
              return found;
            });

          const backups = path.join(home, "yunoo", "skill-sync", "review", "backups");
          /** Everything the folders and the backups hold now. */
          const everywhere = Effect.gen(function* () {
            const found = new Set<string>();
            for (const dir of [...folders, backups]) {
              for (const content of yield* contents(dir)) found.add(content);
            }
            return found;
          });
          // Every content a backup ever held: backups are never removed.
          const backedUp = new Set<string>();
          // Each folder's content just before Yunoo first changed it: what "go back" restores.
          const originals = new Map<string, string>();
          const steps: Array<string> = [];
          const yunoo = <A, E>(
            label: string,
            run: (sync: SkillSync.SkillSync["Service"]) => Effect.Effect<A, E>,
          ) =>
            Effect.gen(function* () {
              const before = new Map<string, string>();
              const held = new Set<string>();
              const heldBy = new Map<string, ReadonlyArray<string>>();
              for (const dir of folders) {
                before.set(dir, yield* snapshot(dir));
                const found = yield* contents(dir);
                heldBy.set(dir, found);
                for (const content of found) held.add(content);
              }
              // A stop somewhere, now and then: the next run starts the service again.
              // Anywhere in the action: a sync writes about 150 times.
              budget.left = next() < 0.3 ? Math.floor(next() * 200) : null;
              steps.push(
                `${label}${budget.left === null ? "" : ` (stops after ${budget.left} writes)`}`,
              );
              yield* Effect.flatMap(SkillSync.SkillSync, run).pipe(
                Effect.provide(layer),
                Effect.exit,
              );
              const stopped = budget.left !== null;
              budget.left = null;
              // A server that stops starts again at once, before anyone touches a folder.
              if (stopped) yield* Effect.provide(Effect.void, layer);
              // Nothing the folders held before Yunoo acted is gone, even after a stop; and what
              // Yunoo replaced in a folder is in a backup, not merely somewhere.
              const after = yield* everywhere;
              const inBackups = new Set(yield* contents(backups));
              for (const content of held) {
                assert.isTrue(
                  after.has(content),
                  `seed ${seed}, ${label}\n${steps.join("\n")}\nlost: ${content}`,
                );
              }
              for (const dir of folders) {
                if ((yield* snapshot(dir)) === before.get(dir)) continue;
                for (const content of heldBy.get(dir) ?? []) {
                  assert.isTrue(
                    inBackups.has(content),
                    `seed ${seed}, ${label}\n${steps.join("\n")}\nnot backed up from ${dir}: ${content}`,
                  );
                }
              }
              for (const content of yield* contents(backups)) backedUp.add(content);
              for (const dir of folders) {
                if (originals.has(dir)) continue;
                const now = yield* snapshot(dir);
                // A folder Yunoo makes again where there was none replaced nothing.
                if (now !== before.get(dir) && before.get(dir) !== "missing") {
                  originals.set(dir, before.get(dir)!);
                }
              }
            });

          for (let step = 0; step < 10; step++) {
            const roll = next();
            const dir = pick(folders);
            if (roll < 0.25) {
              const keep = path.join(pick(folders), "SKILL.md");
              yield* yunoo(`apply ${keep}`, (sync) =>
                sync.apply({ name: review, keep, skip: [], projectRoots: [shop] }),
              );
            } else if (roll < 0.35) {
              yield* yunoo("restore", (sync) => sync.restore({ name: review }));
            } else if (roll < 0.45) {
              yield* yunoo("revert", (sync) => sync.revert({ name: review }));
            } else if (roll < 0.55 && (yield* fs.exists(dir))) {
              yield* fs.writeFileString(
                path.join(dir, "SKILL.md"),
                `---\nname: review\n---\nedited in the Atelier ${next()}\n`,
              );
              yield* yunoo(`afterEdit ${dir}`, (sync) =>
                sync.afterEdit(path.join(dir, "SKILL.md")),
              );
            } else if (roll < 0.97 && (yield* fs.exists(dir))) {
              // By hand: a file changed, added or taken out.
              const action = pick(["change", "add", "remove"] as const);
              steps.push(`hand ${action} ${dir}`);
              if (action === "change") {
                yield* fs.writeFileString(path.join(dir, "notes.md"), `notes ${next()}`);
              } else if (action === "add") {
                yield* fs.writeFile(path.join(dir, `added-${step}.bin`), bytes());
              } else {
                yield* fs.remove(path.join(dir, "data.bin")).pipe(Effect.ignore);
              }
            } else if (dir === folders[1]) {
              steps.push(`hand remove the folder ${dir}`);
              yield* fs.remove(dir, { recursive: true }).pipe(Effect.ignore);
            }
          }
          // The end: go back, with nothing stopping it.
          const reverted = yield* Effect.flatMap(SkillSync.SkillSync, (sync) =>
            sync.revert({ name: review }),
          ).pipe(Effect.provide(layer));
          const context = `seed ${seed}, steps:\n${steps.join("\n")}`;
          assert.deepStrictEqual(
            reverted.failed,
            [],
            `${context}\n${JSON.stringify(reverted.failed)}`,
          );
          const stillBackedUp = new Set(yield* contents(backups));
          for (const content of backedUp) {
            assert.isTrue(stillBackedUp.has(content), `${context}\nbackup gone: ${content}`);
          }
          for (const [dir, original] of originals) {
            const now = yield* snapshot(dir);
            assert.strictEqual(now, original, `${context}\nnot back: ${dir}`);
          }
        });
      }
    }),
  );
});
