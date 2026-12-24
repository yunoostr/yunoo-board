import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeZlib from "node:zlib";

import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as Bots from "./Bots.ts";
import { readTar } from "./githubTar.ts";
import * as SkillGithub from "./SkillGithub.ts";
import * as SkillSync from "./SkillSync.ts";

type Entry = { readonly content: string; readonly mode?: number; readonly link?: string };
type Commit = { readonly sha: string; readonly files: Readonly<Record<string, Entry>> };

/** A ustar archive of `files`, each under `prefix/`, as GitHub serves them. */
const tarOf = (prefix: string, files: Readonly<Record<string, Entry>>) => {
  const blocks: Array<Uint8Array> = [];
  const field = (header: Uint8Array, offset: number, length: number, value: string) =>
    header.set(new TextEncoder().encode(value).subarray(0, length), offset);
  for (const [name, entry] of Object.entries(files)) {
    const data = new TextEncoder().encode(entry.link === undefined ? entry.content : "");
    const header = new Uint8Array(512);
    field(header, 0, 100, `${prefix}/${name}`);
    field(header, 100, 8, `${(entry.mode ?? 0o644).toString(8).padStart(7, "0")}\0`);
    field(header, 124, 12, `${data.length.toString(8).padStart(11, "0")}\0`);
    field(header, 156, 1, entry.link === undefined ? "0" : "2");
    if (entry.link !== undefined) field(header, 157, 100, entry.link);
    field(header, 257, 6, "ustar\0");
    field(header, 263, 2, "00");
    header.fill(0x20, 148, 156);
    const sum = header.reduce((total, byte) => total + byte, 0);
    field(header, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
    blocks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024));
  return NodeZlib.gzipSync(Buffer.concat(blocks));
};

/** A GitHub that serves `repos`, counting downloads; `limited` answers as when out of reads. */
const fakeGithub = (state: {
  repos: Record<string, ReadonlyArray<Commit>>;
  downloads: number;
  limited: boolean;
}) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const reply = (
          status: number,
          body: string | Uint8Array | null,
          headers: Record<string, string> = {},
        ) => HttpClientResponse.fromWeb(request, new Response(body, { status, headers }));
        if (state.limited) {
          return reply(403, "{}", {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": "1800000000",
          });
        }
        const url = new URL(request.url);
        const parts = url.pathname.split("/").filter(Boolean);
        if (url.host === "api.github.com") {
          const commits = state.repos[`${parts[1]}/${parts[2]}`];
          if (commits === undefined) return reply(404, "{}");
          const head = commits.at(-1)!;
          if (parts[4] === undefined) return reply(200, JSON.stringify([{ sha: head.sha }]));
          const ref = decodeURIComponent(parts[4]);
          const found =
            ref === "HEAD" || ref === "main" ? head : commits.find((commit) => commit.sha === ref);
          return found === undefined
            ? reply(404, "{}")
            : reply(200, JSON.stringify({ sha: found.sha }));
        }
        const commits = state.repos[`${parts[0]}/${parts[1]}`];
        const found = commits?.find((commit) => commit.sha === parts[3]);
        if (found === undefined) return reply(404, null);
        state.downloads += 1;
        return reply(200, tarOf(`${parts[1]}-${found.sha}`, found.files));
      }),
    ),
  );

const sha = (digit: string) => digit.repeat(40);
const skill = (description: string) =>
  `---\nname: db-migration\ndescription: ${description}\nallowed-tools: Read, Grep\n---\n\n# Migration\n\nRun:\n\n\`\`\`bash\npsql -f up.sql\n\`\`\`\n\nSee https://docs.example.com/migrations.\n`;

it.layer(NodeServices.layer)("SkillGithub", (it) => {
  it.effect(
    "reads a public skill at one commit, installs what was read, and only says when it moves",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-skill-github-" });
        const state = {
          downloads: 0,
          limited: false,
          repos: {
            "acme/db-migration": [
              {
                sha: sha("a"),
                files: {
                  "SKILL.md": { content: skill("Writes a migration.") },
                  "references/checklist.md": { content: "- back it up\n" },
                  "scripts/fetch-schema.sh": {
                    content: "#!/bin/sh\ncurl https://api.example.com\n",
                    mode: 0o755,
                  },
                },
              },
            ] as Array<Commit>,
            "acme/kit": [
              {
                sha: sha("b"),
                files: {
                  "one/SKILL.md": { content: "---\nname: one\n---\n" },
                  "two/SKILL.md": { content: "---\nname: two\n---\n" },
                },
              },
            ],
            "acme/empty": [{ sha: sha("c"), files: { "README.md": { content: "hi" } } }],
            "acme/escape": [
              {
                sha: sha("d"),
                files: {
                  "SKILL.md": { content: "---\nname: escape\n---\n" },
                  "secret.md": { content: "", link: "../../../etc/passwd" },
                },
              },
            ],
          } as Record<string, Array<Commit>>,
        };
        const layer = SkillGithub.layer.pipe(
          Layer.provideMerge(SkillSync.layer),
          Layer.provideMerge(Bots.layer),
          Layer.provideMerge(GitVcsDriver.layer),
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), path.join(home, "yunoo"))),
          Layer.provide(Layer.succeed(HostProcess.HomeDirectory, home)),
          Layer.provide(Layer.succeed(HostProcess.Environment, {})),
          Layer.provide(fakeGithub(state)),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        );
        yield* Effect.gen(function* () {
          const github = yield* SkillGithub.SkillGithub;
          const bots = yield* Bots.Bots;
          const installed = path.join(home, ".agents", "skills", "db-migration");

          // The reading: every file, what each could do, the exact commit; nothing written.
          const read = yield* github.preview("https://github.com/acme/db-migration");
          assert.deepStrictEqual(
            [read.owner, read.repo, read.commit, read.path],
            ["acme", "db-migration", sha("a"), ""],
          );
          assert.deepStrictEqual(
            read.files.map((file) => [file.path, file.script, file.commands, file.addresses]),
            [
              ["SKILL.md", false, true, ["docs.example.com"]],
              ["references/checklist.md", false, false, []],
              ["scripts/fetch-schema.sh", true, false, ["api.example.com"]],
            ],
          );
          assert.isFalse(yield* fs.exists(installed));

          // Installed as read, header and all, to no bot, without a second download.
          const bot = yield* bots.create({ name: "Juno" });
          yield* github.install({ id: read.id, botIds: [], projectRoots: [] });
          assert.strictEqual(state.downloads, 1);
          assert.strictEqual(
            yield* fs.readFileString(path.join(installed, "SKILL.md")),
            skill("Writes a migration."),
          );
          assert.isFalse((yield* bots.get(bot.id)).skills.includes("db-migration"));
          // A reading installs once.
          const again = yield* github
            .install({ id: read.id, botIds: [], projectRoots: [] })
            .pipe(Effect.flip);
          assert.strictEqual(again._tag === "SkillGithubError" && again.reason, "expired");

          // GitHub moves on: the installed skill does not change; the next day says so.
          state.repos["acme/db-migration"]!.push({
            sha: sha("e"),
            files: {
              "SKILL.md": { content: skill("Writes a safer migration.") },
              "references/checklist.md": { content: "- back it up\n" },
            },
          });
          assert.isNull((yield* github.update("db-migration"))?.newer);
          yield* TestClock.adjust("25 hours");
          assert.strictEqual((yield* github.update("db-migration"))?.newer, sha("e"));
          assert.include(
            yield* fs.readFileString(path.join(installed, "SKILL.md")),
            "Writes a migration.",
          );
          // Reviewed file by file, then installed: the old script goes.
          const next = yield* github.updatePreview("db-migration");
          assert.deepStrictEqual(
            next.files.map((file) => [file.path, file.change]),
            [
              ["SKILL.md", "changed"],
              ["references/checklist.md", "same"],
              ["scripts/fetch-schema.sh", "removed"],
            ],
          );
          yield* github.install({ id: next.id, botIds: [], projectRoots: [] });
          assert.include(yield* fs.readFileString(path.join(installed, "SKILL.md")), "safer");
          assert.isFalse(yield* fs.exists(path.join(installed, "scripts", "fetch-schema.sh")));
          assert.isNull((yield* github.update("db-migration"))?.newer);

          // Edited here: no update is offered over the edit.
          state.repos["acme/db-migration"]!.push({
            sha: sha("f"),
            files: { "SKILL.md": { content: skill("Another one.") } },
          });
          yield* fs.writeFileString(path.join(installed, "notes.md"), "mine");
          yield* TestClock.adjust("25 hours");
          assert.isNull((yield* github.update("db-migration"))?.newer);

          // Clear refusals.
          const reasonOf = (address: string) =>
            github.preview(address).pipe(
              Effect.flip,
              Effect.map((error) =>
                error._tag === "SkillGithubError" ? error.reason : error._tag,
              ),
            );
          assert.strictEqual(yield* reasonOf("acme/private"), "not-found");
          assert.strictEqual(yield* reasonOf("acme/empty"), "no-skill");
          assert.strictEqual(yield* reasonOf("acme/escape"), "unsafe-path");
          assert.strictEqual(yield* reasonOf("not a repo"), "invalid-address");
          // A look-alike owner is not a GitHub name: refused, not looked up.
          assert.strictEqual(yield* reasonOf("аcme/db-migration"), "invalid-address");
          // Several skills: their folders, to pick one; a folder address reads it.
          assert.deepStrictEqual((yield* github.preview("acme/kit")).candidates, ["one", "two"]);
          assert.strictEqual(
            (yield* github.preview("https://github.com/acme/kit/tree/main/two")).name,
            "two",
          );
          state.limited = true;
          const limited = yield* github.preview("acme/kit").pipe(Effect.flip);
          assert.strictEqual(
            limited._tag === "SkillGithubError" && limited.retryAt,
            "2027-01-15T08:00:00.000Z",
          );
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
  );

  it("reads long names, links and files from a tar archive", () => {
    const archive = NodeZlib.gunzipSync(
      tarOf("repo-x", { "a.md": { content: "A" }, b: { content: "", link: "a.md" } }),
    );
    assert.deepStrictEqual(
      readTar(new Uint8Array(archive)).map((entry) => [entry.path, entry.kind]),
      [
        ["repo-x/a.md", "file"],
        ["repo-x/b", "link"],
      ],
    );
  });

  it("takes the addresses people paste", () => {
    const parse = (address: string) => SkillGithub.parseGithubAddress(address);
    const root = parse("acme/kit");
    assert.deepStrictEqual(root._tag === "Some" && root.value, {
      owner: "acme",
      repo: "kit",
      ref: "HEAD",
      path: "",
    });
    const deep = parse("https://github.com/acme/kit.git/");
    assert.strictEqual(deep._tag === "Some" && deep.value.repo, "kit");
    const folder = parse("github.com/acme/kit/blob/v2/skills/two/SKILL.md");
    assert.deepStrictEqual(folder._tag === "Some" && [folder.value.ref, folder.value.path], [
      "v2",
      "skills/two",
    ]);
    assert.strictEqual(SkillGithub.visibleAscii("а-b"), "\\u{430}-b");
  });
});
