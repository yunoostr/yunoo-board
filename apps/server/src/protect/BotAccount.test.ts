// @effect-diagnostics nodeBuiltinImport:off -- a folder of the owner's that is there.
import * as NodeOS from "node:os";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderDriverKind, type ProviderInstanceConfig } from "@yunoo/contracts";
import { AgentScope } from "@yunoo/shared/AgentScope";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import { makeCodexAppServerSpawnCommand } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as AgentScopes from "../process/agentScope.ts";
import * as ProviderProcesses from "../process/providerProcesses.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as BotAccount from "./BotAccount.ts";
import { givenRoot, givenServerRoot } from "./botFolders.ts";
import { BOTS_GIVEN } from "./scripts.ts";

const runs: Array<{ readonly command: string; readonly args: ReadonlyArray<string> }> = [];
let sudoWorks = true;
let missingAgent = false;
let branchTaken = false;
let answered = "";
const runner = Layer.succeed(
  ProcessRunner.ProcessRunner,
  ProcessRunner.ProcessRunner.of({
    run: (input) =>
      Effect.sync(() => {
        runs.push({ command: input.command, args: input.args });
        return {
          stdout: answered,
          stderr: sudoWorks ? "" : "sudo: a password is required",
          code: ChildProcessSpawner.ExitCode(
            !sudoWorks
              ? 1
              : (missingAgent && input.args.some((arg) => arg.includes("-x"))) || branchTaken
                ? 3
                : 0,
          ),
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        };
      }),
  }),
);

const layer = (protectedState: boolean) =>
  Layer.effect(
    BotAccount.BotAccount,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(stateDir, { recursive: true });
      if (protectedState) {
        yield* fs.writeFileString(
          path.join(stateDir, BotAccount.PROTECT_FILE),
          BotAccount.protectStateJson({
            account: "yunoo-bots",
            owner: "anna",
            systemd: false,
            since: "2026-12-23T00:00:00.000Z",
          }),
        );
      }
      return yield* BotAccount.make;
    }),
  ).pipe(
    Layer.provide(runner),
    Layer.provideMerge(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-protect-" })),
    ),
    Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
    Layer.provide(
      Layer.succeed(HostProcess.Environment, {
        PATH: "/usr/bin:/bin",
        HOME: "/home/anna",
        TOKEN: "x",
      }),
    ),
  );

// Where a protected bot works: a folder of the bots'.
const botsFolder = "/var/lib/yunoo-bots/work/p1-abc-tasks/t1";

it.layer(NodeServices.layer)("BotAccount", (it) => {
  it.effect("runs a bot's agent under the bots' account, with only the variables Yunoo set", () =>
    Effect.gen(function* () {
      sudoWorks = true;
      const account = yield* BotAccount.BotAccount;
      yield* account.prepare({
        threadId: "thread-1",
        providerSessionId: "session-thread-1",
        botThread: true,
        driver: "claudeAgent",
        cwd: botsFolder,
      });
      assert.isTrue(account.bound("thread-1"));
      const launch = account.launch({
        threadId: "thread-1",
        name: "claude",
        args: ["--print"],
        env: {
          PATH: "/usr/bin:/bin",
          HOME: "/home/anna",
          // The owner's own variable passes on to nobody; the ones Yunoo set do, by name.
          TOKEN: "x",
          CLAUDE_CODE_TASK_LIST_ID: "secret-value",
          LANG: "fr_FR.UTF-8",
        },
      })!;
      // A key the owner gave the bot passes, even when Yunoo itself runs with the same one.
      const withKey = account.launch({
        threadId: "thread-1",
        name: "claude",
        args: [],
        env: { HOME: "/home/anna", TOKEN: "x" },
        given: ["TOKEN"],
      });
      assert.deepStrictEqual(withKey?.env, { TOKEN: "x", DISABLE_AUTOUPDATER: "1" });
      assert.strictEqual(launch.command, "sudo");
      // sudo keeps the descriptor the values come on, and passes no variable itself.
      assert.deepStrictEqual(launch.args.slice(0, 7), [
        "-n",
        "-H",
        "-C",
        "6",
        "-u",
        "yunoo-bots",
        "--",
      ]);
      assert.notInclude(launch.args.join(" "), "secret-value");
      assert.deepStrictEqual(launch.env, {
        CLAUDE_CODE_TASK_LIST_ID: "secret-value",
        LANG: "fr_FR.UTF-8",
        DISABLE_AUTOUPDATER: "1",
      });
      // The launch script keeps those names alone, then starts the bots' own agent.
      assert.deepStrictEqual(launch.args.slice(-3), [
        "CLAUDE_CODE_TASK_LIST_ID LANG DISABLE_AUTOUPDATER",
        "/var/lib/yunoo-bots.agents/claude/current/claude",
        "--print",
      ]);
      assert.match(launch.unit, /^yunoo-bot-[0-9a-f]{12}-claude-[0-9a-f]{8}\.scope$/);
      assert.isTrue(launch.args.includes(launch.unit));
      // A terminal in the same thread stays the owner's.
      assert.isUndefined(
        account.launch({
          threadId: "thread-1",
          name: "terminal",
          args: [],
          env: {},
        }),
      );
      // Stopping the run goes through the bots' account.
      runs.length = 0;
      assert.isTrue(yield* account.stop(launch.unit));
      assert.strictEqual(runs[0]?.command, "sudo");
      assert.include(runs[0]!.args, launch.unit);
      assert.isFalse(yield* account.stop(launch.unit));
      // A file the bot names is read as the bots' account, and no further than asked.
      runs.length = 0;
      assert.strictEqual(yield* account.read("thread-1", "/srv/page.html", 10), "");
      assert.deepStrictEqual(runs[0]?.args.slice(0, 6), [
        "-n",
        "-H",
        "-u",
        "yunoo-bots",
        "--",
        "/bin/sh",
      ]);
      assert.deepStrictEqual(runs[0]?.args.slice(-2), ["/srv/page.html", "11"]);
    }).pipe(Effect.provide(layer(true))),
  );

  it("moves settings and MCP configuration off a bot's command line", () => {
    const unit = "yunoo-bot-abc-claude-1.scope";
    const moved = BotAccount.valuesAsFiles(
      [
        "--settings",
        '{"env":{"API_KEY":"secret-value"}}',
        '--mcp-config={"mcpServers":{}}',
        "--mcp-config",
        "/home/anna/mcp.json",
        '{"mcpServers":{"b":{}}}',
        // A user's own argument that looks like a mark stays as it is.
        "@yunoo-bot-file:1",
      ],
      unit,
    )!;
    assert.deepStrictEqual(moved.args, [
      "--settings",
      `@yunoo-bot-file:${unit}:1`,
      `--mcp-config=@yunoo-bot-file:${unit}:2`,
      "--mcp-config",
      "/home/anna/mcp.json",
      `@yunoo-bot-file:${unit}:3`,
      "@yunoo-bot-file:1",
    ]);
    assert.deepStrictEqual(moved.files, [
      '{"env":{"API_KEY":"secret-value"}}',
      '{"mcpServers":{}}',
      '{"mcpServers":{"b":{}}}',
    ]);
    // More values than the launch has slots for: it must not start.
    assert.isUndefined(
      BotAccount.valuesAsFiles(
        ["1", "2", "3", "4"].flatMap((n) => ["--settings", `{"n":${n}}`]),
        unit,
      ),
    );
    // Quoted for the launch script, which reads it from its input descriptor.
    assert.strictEqual(
      BotAccount.botInput({ NOTE: "it's" }, moved.files),
      `yunoo_env_NOTE='it'\\''s'\nyunoo_file_1='{"env":{"API_KEY":"secret-value"}}'\nyunoo_file_2='{"mcpServers":{}}'\nyunoo_file_3='{"mcpServers":{"b":{}}}'\n`,
    );
  });

  it("hands the bots no credential, and gives each project a copy of its own", () => {
    assert.strictEqual(
      BotAccount.withoutCredentials("https://ghp_FAKE123:x-oauth@github.com/anna/app.git"),
      "https://github.com/anna/app.git",
    );
    assert.strictEqual(
      BotAccount.withoutCredentials("https://anna@gitlab.example/app.git"),
      "https://gitlab.example/app.git",
    );
    assert.strictEqual(
      BotAccount.withoutCredentials("https://github.com/anna/app.git?access_token=FAKE#frag"),
      "https://github.com/anna/app.git",
    );
    assert.strictEqual(
      BotAccount.withoutCredentials("git@github.com:anna/app.git"),
      "git@github.com:anna/app.git",
    );
    assert.strictEqual(
      BotAccount.withoutCredentials("ssh://git:FAKE@github.com/anna/app.git"),
      "ssh://git@github.com/anna/app.git",
    );
    // An address that doesn't read removes the old one rather than pass along.
    assert.strictEqual(BotAccount.withoutCredentials("https://[broken"), "");
    // Folders named alike, or ids that clean up alike, still get copies of their own.
    assert.notStrictEqual(
      BotAccount.copyPath("project:my.app"),
      BotAccount.copyPath("project:my-app"),
    );
    assert.match(BotAccount.copyPath("p1"), /^\/var\/lib\/yunoo-bots\/work\/p1-[0-9a-f]{12}\.git$/);
  });

  it.effect("starts a protected bot only in a folder of the bots', and says why otherwise", () =>
    Effect.gen(function* () {
      sudoWorks = true;
      const account = yield* BotAccount.BotAccount;
      const prepare = (threadId: string, cwd: string) =>
        account
          .prepare({
            threadId,
            providerSessionId: `session-${threadId}`,
            botThread: true,
            driver: "claudeAgent",
            cwd,
          })
          .pipe(
            Effect.match({
              onSuccess: () => "started",
              // The folder tells a client to say it in its own words.
              onFailure: (error) =>
                error.ownersFolder === cwd ? error.reason : `no folder: ${error.reason}`,
            }),
          );
      const owners = process.cwd();
      // A bot's main thread, a worktree of the owner's it was given back, and a thread made
      // before protection was on all open in a folder of the owner's.
      for (const thread of ["main-thread", "reused-owners", "before-activation"]) {
        assert.strictEqual(yield* prepare(thread, owners), BotAccount.ownersFolderRefusal(owners));
        assert.isFalse(account.bound(thread));
      }
      // With no folder its agent would start where the server did: refused too.
      assert.strictEqual(
        yield* account
          .prepare({
            threadId: "no-folder",
            providerSessionId: "session-no-folder",
            botThread: true,
            driver: "claudeAgent",
            cwd: null,
          })
          .pipe(Effect.match({ onSuccess: () => "started", onFailure: (error) => error.reason })),
        BotAccount.ownersFolderRefusal(),
      );
      assert.isFalse(account.bound("no-folder"));
      // A worktree of the bots' copy given back keeps working.
      assert.strictEqual(
        yield* prepare("reused-bots", "/var/lib/yunoo-bots/work/p1-abc-tasks/t1"),
        "started",
      );
      assert.isTrue(account.bound("reused-bots"));
    }).pipe(Effect.provide(layer(true))),
  );

  it.effect("gives a bot its files at each turn, and takes back a skill no live thread has", () =>
    Effect.gen(function* () {
      sudoWorks = true;
      const fs = yield* FileSystem.FileSystem;
      const { botsDir, stateDir } = yield* ServerConfig.ServerConfig;
      // The machine has no /var/lib/yunoo-bots.given: a folder of the test's stands for it.
      const stand = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-given-" });
      const at = (file: string) =>
        file.startsWith(BOTS_GIVEN) ? stand + file.slice(BOTS_GIVEN.length) : file;
      const standing = FileSystem.FileSystem.of({
        ...fs,
        exists: (file) => fs.exists(at(file)),
        stat: (file) => fs.stat(at(file)),
        chmod: (file, mode) => fs.chmod(at(file), mode),
        remove: (file, options) => fs.remove(at(file), options),
        makeDirectory: (file, options) => fs.makeDirectory(at(file), options),
        readDirectory: (file, options) => fs.readDirectory(at(file), options),
        writeFileString: (file, text, options) => fs.writeFileString(at(file), text, options),
        copyFile: (from, to) => fs.copyFile(at(from), at(to)),
        rename: (from, to) => fs.rename(at(from), at(to)),
        utimes: (file, atime, mtime) => fs.utimes(at(file), atime, mtime),
      });
      const account = yield* BotAccount.make.pipe(
        Effect.provideService(FileSystem.FileSystem, standing),
        Effect.provide(runner),
        Effect.provideService(HostProcess.Platform, "linux"),
      );
      const bot = `${botsDir}/gojo`;
      const root = givenRoot(stateDir, "gojo");
      const skill = (name: string) => ({
        from: `${bot}/skills/${name}`,
        to: `${root}/skills/${name}`,
        within: bot,
        skill: true as const,
      });
      for (const name of ["review", "write"]) {
        yield* fs.makeDirectory(`${bot}/skills/${name}`, { recursive: true });
        yield* fs.writeFileString(`${bot}/skills/${name}/SKILL.md`, name);
      }
      const turn = Effect.fnUntraced(function* (threadId: string, names: ReadonlyArray<string>) {
        yield* account.ready(threadId, { botId: "gojo", given: names.map(skill) });
        yield* account.prepare({
          threadId,
          providerSessionId: `session-${threadId}`,
          botThread: true,
          driver: "claudeAgent",
          cwd: botsFolder,
        });
        return (yield* fs.readDirectory(at(`${root}/skills`))).toSorted();
      });
      assert.deepStrictEqual(yield* turn("one", ["review", "write"]), ["review", "write"]);
      // `write` is taken from the bot: thread one was told about it and still runs.
      assert.deepStrictEqual(yield* turn("two", ["review"]), ["review", "write"]);
      account.release("session-one");
      assert.deepStrictEqual(yield* turn("two", ["review"]), ["review"]);
      assert.strictEqual(
        yield* fs.readFileString(at(`${givenServerRoot(stateDir)}/bots-dir`)),
        `${botsDir}\n`,
      );
      // Turned off between the plan of a turn and its start: said, and nothing given.
      yield* fs.remove(`${stateDir}/${BotAccount.PROTECT_FILE}`);
      const off = yield* Effect.flip(account.ready("two", { botId: "gojo", given: [] }));
      assert.include(off.reason, "just turned off");
    }).pipe(Effect.provide(layer(true))),
  );

  it.effect("leaves a bot's thread where it is with protection off", () =>
    Effect.gen(function* () {
      const account = yield* BotAccount.BotAccount;
      yield* account.prepare({
        threadId: "off",
        providerSessionId: "session-off",
        botThread: true,
        driver: "claudeAgent",
        cwd: process.cwd(),
      });
      assert.isFalse(account.bound("off"));
    }).pipe(Effect.provide(layer(false))),
  );

  it.effect("knows each live session's account, and never drops a protected one early", () =>
    Effect.gen(function* () {
      const account = yield* BotAccount.BotAccount;
      sudoWorks = true;
      yield* account.prepare({
        threadId: "bot",
        providerSessionId: "session-bot",
        botThread: true,
        driver: "claudeAgent",
        cwd: botsFolder,
      });
      // A later check that fails leaves the live agent protected.
      sudoWorks = false;
      yield* account
        .prepare({
          threadId: "bot",
          providerSessionId: "session-bot",
          botThread: true,
          driver: "claudeAgent",
          cwd: botsFolder,
        })
        .pipe(Effect.flip);
      assert.isTrue(account.bound("bot"));
      // A thread without a bot runs as the owner until its session ends.
      yield* account.prepare({
        threadId: "owner",
        providerSessionId: "session-owner",
        botThread: false,
        driver: "codex",
        cwd: NodeOS.tmpdir(),
      });
      assert.isTrue(account.runsAsOwner("owner"));
      assert.isFalse(account.runsAsOwner("bot"));
      account.release("session-owner");
      account.release("session-bot");
      assert.isFalse(account.runsAsOwner("owner"));
      assert.isFalse(account.bound("bot"));
      sudoWorks = true;
    }).pipe(Effect.provide(layer(true))),
  );

  it.effect("stops an agent process two threads share with its session, not with one of them", () =>
    Effect.gen(function* () {
      sudoWorks = true;
      const account = yield* BotAccount.BotAccount;
      const scope = yield* AgentScopes.make.pipe(
        Effect.provide(runner),
        Effect.provideService(ProviderProcesses.ProviderProcesses, { hasOtherLiveOwner: false }),
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.Environment, { PATH: "/usr/bin:/bin" }),
      );
      const providerSessionId = "session-shared";
      const prepare = (threadId: string, driver: "claudeAgent" | "codex") =>
        account.prepare({ threadId, providerSessionId, botThread: true, driver, cwd: botsFolder });
      const launch = (threadId: string) =>
        makeCodexAppServerSpawnCommand({ command: "codex", args: ["app-server"], threadId }).pipe(
          Effect.provideService(AgentScope, scope),
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.map(({ unit }) => unit!),
        );
      const stopped = (unit: string) => runs.some(({ args }) => args.includes(unit));

      yield* prepare("opener", "codex");
      yield* prepare("other", "codex");
      const shared = yield* launch("opener");
      runs.length = 0;
      assert.isFalse(yield* scope.kill("opener"));
      assert.isFalse(yield* scope.kill("other"));
      assert.isFalse(stopped(shared), "the other thread lost its agent");
      // The thread that opened it leaves, then the session closes late.
      account.release(providerSessionId, "opener");
      yield* account.killSession(providerSessionId);
      assert.isTrue(stopped(shared), "the process outlived its session");

      // As the adapter's close does.
      yield* prepare("opener", "codex");
      const next = yield* launch("opener");
      runs.length = 0;
      yield* scope.stop(next);
      assert.isTrue(stopped(next));

      // A process of its own still ends with its thread.
      yield* prepare("own", "claudeAgent");
      const own = yield* scope.wrap({
        command: "claude",
        args: [],
        name: "claude",
        threadId: "own",
      });
      runs.length = 0;
      assert.isTrue(yield* scope.kill("own"));
      assert.isTrue(stopped(own.unit!));
    }).pipe(Effect.scoped, Effect.provide(layer(true))),
  );

  it.effect("fails a bot's task rather than run it as the owner", () =>
    Effect.gen(function* () {
      const account = yield* BotAccount.BotAccount;
      sudoWorks = false;
      const refused = yield* account
        .prepare({
          threadId: "thread-1",
          providerSessionId: "session-thread-1",
          botThread: true,
          driver: "codex",
          cwd: botsFolder,
        })
        .pipe(Effect.flip);
      assert.include(refused.message, "can't start as yunoo-bots");
      assert.isFalse(account.bound("thread-1"));
      sudoWorks = true;
      const other = yield* account
        .prepare({
          threadId: "thread-2",
          providerSessionId: "session-thread-2",
          botThread: true,
          driver: "omp",
          cwd: botsFolder,
        })
        .pipe(Effect.flip);
      assert.include(other.message, "Claude Code and Codex only");
      // A thread without a bot runs as the owner.
      yield* account.prepare({
        threadId: "thread-3",
        providerSessionId: "session-thread-3",
        botThread: false,
        driver: "codex",
        cwd: NodeOS.tmpdir(),
      });
      assert.isFalse(account.bound("thread-3"));
    }).pipe(Effect.provide(layer(true))),
  );

  it.effect("asks as the bots which commit a name is in their copy", () =>
    Effect.gen(function* () {
      const account = yield* BotAccount.BotAccount;
      const commit = "a".repeat(40);
      const asked = { folder: botsFolder, ref: "HEAD" };
      sudoWorks = true;
      answered = `${commit}\n`;
      assert.deepStrictEqual(yield* account.commitOf(asked), Option.some(commit));
      const { command, args } = runs.at(-1)!;
      assert.deepStrictEqual(
        [command, args.slice(0, 5), args.slice(-2)],
        ["sudo", ["-n", "-H", "-u", "yunoo-bots", "--"], [botsFolder, "HEAD"]],
      );
      // Nothing, or anything else than a commit, is no commit.
      for (const other of ["", "main\n"]) {
        answered = other;
        assert.deepStrictEqual(yield* account.commitOf(asked), Option.none());
      }
      answered = "";
      sudoWorks = false;
      assert.include((yield* Effect.flip(account.commitOf(asked))).message, "could not be read");
      sudoWorks = true;
    }).pipe(Effect.provide(layer(true))),
  );

  it.effect(
    "makes and removes a task's worktree as the bots, and says when a branch is taken",
    () =>
      Effect.gen(function* () {
        const account = yield* BotAccount.BotAccount;
        const copy = "/var/lib/yunoo-bots/work/p1-abc.git";
        const tree = { copy, path: botsFolder };
        sudoWorks = true;
        yield* account.addWorktree({ ...tree, branch: "fix", base: "main" });
        assert.deepStrictEqual(runs.at(-1)?.args.slice(-4), [copy, botsFolder, "fix", "main"]);
        yield* account.removeWorktree(tree);
        const { command, args } = runs.at(-1)!;
        assert.deepStrictEqual(
          [command, args.slice(0, 5), args.slice(-2)],
          ["sudo", ["-n", "-H", "-u", "yunoo-bots", "--"], [copy, botsFolder]],
        );
        branchTaken = true;
        const taken = yield* Effect.flip(
          account.addWorktree({ ...tree, branch: "fix", base: "main" }),
        );
        branchTaken = false;
        assert.include(taken.message, 'already have a branch "fix"');
        sudoWorks = false;
        assert.include(
          (yield* Effect.flip(account.removeWorktree(tree))).message,
          "could not be removed",
        );
        sudoWorks = true;
      }).pipe(Effect.provide(layer(true))),
  );

  it.effect("leaves every thread to the owner while protection is off", () =>
    Effect.gen(function* () {
      sudoWorks = true;
      const account = yield* BotAccount.BotAccount;
      yield* account.prepare({
        threadId: "thread-1",
        providerSessionId: "session-thread-1",
        botThread: true,
        driver: "claudeAgent",
        cwd: NodeOS.tmpdir(),
      });
      assert.isFalse(account.bound("thread-1"));
      assert.isUndefined(
        account.launch({
          threadId: "thread-1",
          name: "claude",
          args: [],
          env: {},
        }),
      );
      // But never in a folder of the bots', whose settings the owner's agent would obey.
      const refused = yield* Effect.flip(
        account.prepare({
          threadId: "thread-2",
          providerSessionId: "session-thread-2",
          botThread: true,
          driver: "claudeAgent",
          cwd: botsFolder,
        }),
      );
      assert.include(refused.message, "a folder of the protected bots");
    }).pipe(Effect.provide(layer(false))),
  );

  it.effect("says why when the bots' own agent is missing, or their provider signs in", () =>
    Effect.gen(function* () {
      const account = yield* BotAccount.BotAccount;
      const prepare = (instance?: ProviderInstanceConfig) =>
        account.prepare({
          threadId: "thread-1",
          providerSessionId: "session-thread-1",
          botThread: true,
          driver: "claudeAgent",
          instance,
          cwd: botsFolder,
        });
      const claude = { driver: ProviderDriverKind.make("claudeAgent") };
      const key = { name: "ANTHROPIC_API_KEY", value: "sk-fake", sensitive: true };
      const refused = yield* prepare({ ...claude, environment: [key] }).pipe(Effect.flip);
      assert.include(refused.message, "ANTHROPIC_API_KEY");
      assert.notInclude(refused.message, "sk-fake");
      assert.isFalse(account.bound("thread-1"));
      missingAgent = true;
      const missing = yield* prepare().pipe(Effect.flip);
      assert.include(missing.message, "Run `yunoo protect` again");
      assert.isFalse(account.bound("thread-1"));
      missingAgent = false;
      yield* prepare({ ...claude, environment: [{ ...key, name: "MY_SETTING" }] });
      assert.isTrue(account.bound("thread-1"));
      // Whatever reached the launch, a sign-in or a folder of the owner's stays the owner's.
      const launch = account.launch({
        threadId: "thread-1",
        name: "codex",
        args: [],
        env: {
          OPENAI_API_KEY: "sk-fake",
          CODEX_HOME: "/home/anna/.codex",
          CLAUDE_CONFIG_DIR: "/home/anna/.claude",
          CLAUDE_CODE_OAUTH_TOKEN: "sk-fake",
          MY_SETTING: "1",
        },
      })!;
      assert.deepStrictEqual(launch.env, { MY_SETTING: "1" });
      assert.include(launch.args, "/var/lib/yunoo-bots.agents/codex/current/bin/codex");
    }).pipe(Effect.provide(layer(true))),
  );
});
