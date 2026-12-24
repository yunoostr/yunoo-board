import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { blockedFor as blockedForAgent } from "./agentAccess.ts";
import * as BotAccount from "./BotAccount.ts";

const runs: Array<{ readonly command: string; readonly args: ReadonlyArray<string> }> = [];
let sudoWorks = true;
const runner = Layer.succeed(
  ProcessRunner.ProcessRunner,
  ProcessRunner.ProcessRunner.of({
    run: (input) =>
      Effect.sync(() => {
        runs.push({ command: input.command, args: input.args });
        return {
          stdout: "",
          stderr: sudoWorks ? "" : "sudo: a password is required",
          code: ChildProcessSpawner.ExitCode(sudoWorks ? 0 : 1),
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
      });
      assert.isTrue(account.bound("thread-1"));
      const launch = account.launch({
        threadId: "thread-1",
        name: "claude",
        command: "/usr/local/bin/claude",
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
      });
      // The launch script keeps those names alone, then starts the agent.
      assert.deepStrictEqual(launch.args.slice(-3), [
        "CLAUDE_CODE_TASK_LIST_ID LANG",
        "/usr/local/bin/claude",
        "--print",
      ]);
      assert.match(launch.unit, /^yunoo-bot-[0-9a-f]{12}-claude-[0-9a-f]{8}\.scope$/);
      assert.isTrue(launch.args.includes(launch.unit));
      // A terminal in the same thread stays the owner's.
      assert.isUndefined(
        account.launch({
          threadId: "thread-1",
          name: "terminal",
          command: "bash",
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
      assert.deepStrictEqual(runs[0]?.args.slice(0, 5), [
        "-n",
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

  it.effect("runs a command as the bots' account in their folders only", () =>
    Effect.gen(function* () {
      const account = yield* BotAccount.BotAccount;
      const inTheirs = yield* account.asBotsCommand({
        command: "git",
        args: ["status"],
        cwd: "/var/lib/yunoo-bots/work/p1-abc.git",
        env: { GIT_OPTIONAL_LOCKS: "0", HOME: "/home/owner", API_KEY: "kept-out" },
      });
      assert.deepStrictEqual(
        Option.map(inTheirs, ({ command, cwd }) => ({ command, cwd })),
        Option.some({ command: "sudo", cwd: "/" }),
      );
      assert.deepStrictEqual(
        Option.map(inTheirs, ({ args }) => args.slice(-4)),
        Option.some([
          "/var/lib/yunoo-bots/work/p1-abc.git",
          "GIT_OPTIONAL_LOCKS=0",
          "git",
          "status",
        ]),
      );
      // Yunoo pushes nothing from there, and says what to do instead.
      const push = yield* account.asBotsCommand({
        command: "git",
        args: ["-c", "core.hooksPath=/dev/null", "push", "origin", "main"],
        cwd: "/var/lib/yunoo-bots/work/p1-abc.git",
      });
      assert.deepStrictEqual(
        Option.map(push, ({ command, args }) => [command, args.at(-1)]),
        Option.some(["/bin/sh", BotAccount.BOTS_PUSH_REFUSED]),
      );
      // The owner's own folders stay the owner's.
      const inOwners = yield* account.asBotsCommand({
        command: "git",
        args: ["status"],
        cwd: process.cwd(),
      });
      assert.isTrue(Option.isNone(inOwners));
    }).pipe(Effect.provide(layer(true))),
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
      });
      // A later check that fails leaves the live agent protected.
      sudoWorks = false;
      yield* account
        .prepare({
          threadId: "bot",
          providerSessionId: "session-bot",
          botThread: true,
          driver: "claudeAgent",
        })
        .pipe(Effect.flip);
      assert.isTrue(account.bound("bot"));
      // A thread without a bot runs as the owner until its session ends.
      yield* account.prepare({
        threadId: "owner",
        providerSessionId: "session-owner",
        botThread: false,
        driver: "codex",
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
        })
        .pipe(Effect.flip);
      assert.include(other.message, "Claude Code and Codex only");
      // A thread without a bot runs as the owner.
      yield* account.prepare({
        threadId: "thread-3",
        providerSessionId: "session-thread-3",
        botThread: false,
        driver: "codex",
      });
      assert.isFalse(account.bound("thread-3"));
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
      });
      assert.isFalse(account.bound("thread-1"));
      assert.isUndefined(
        account.launch({
          threadId: "thread-1",
          name: "claude",
          command: "claude",
          args: [],
          env: {},
        }),
      );
    }).pipe(Effect.provide(layer(false))),
  );

  it.effect("finds where the bots' account can't reach an agent", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // Under /tmp, which every account may cross, unlike some systems' own temporary folders.
      const base = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "yunoo-protect-agent-",
      });
      yield* fs.chmod(base, 0o755);
      const open = path.join(base, "open");
      const home = path.join(base, "home");
      for (const dir of [open, home]) yield* fs.makeDirectory(dir);
      yield* fs.chmod(open, 0o755);
      yield* fs.chmod(home, 0o750);
      const agent = path.join(open, "claude");
      yield* fs.writeFileString(agent, `#!${path.join(home, "node")}\n`);
      yield* fs.chmod(agent, 0o755);
      yield* fs.writeFileString(path.join(home, "node"), "");
      yield* fs.chmod(path.join(home, "node"), 0o755);
      const read: Array<string> = [];
      const head = (file: string) =>
        fs.readFileString(file).pipe(
          Effect.map((text) => (read.push(file), text.slice(0, 256))),
          Effect.option,
        );
      const blockedFor = (file: string, env: NodeJS.ProcessEnv) => blockedForAgent(file, env, head);
      // Readable itself, but its interpreter lives in a home others can't enter.
      assert.deepStrictEqual(yield* blockedFor(agent, {}), Option.some(yield* fs.realPath(home)));
      // Only a regular file is read.
      read.length = 0;
      assert.deepStrictEqual(yield* blockedFor(open, {}), Option.some(yield* fs.realPath(open)));
      assert.deepStrictEqual(read, []);
      // An agent whose start can't be read is in the way, not let through.
      const unreadable = yield* blockedForAgent(agent, {}, () => Effect.succeedNone);
      assert.deepStrictEqual(unreadable, Option.some(yield* fs.realPath(agent)));
      yield* fs.writeFileString(agent, "binary");
      assert.deepStrictEqual(yield* blockedFor(agent, {}), Option.none());
      yield* fs.chmod(agent, 0o750);
      assert.deepStrictEqual(yield* blockedFor(agent, {}), Option.some(yield* fs.realPath(agent)));
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );
});
