import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_SERVER_SETTINGS,
  type OrchestrationV2ServerCommand,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotMainThread from "./BotMainThread.ts";
import * as Bots from "./Bots.ts";

const claude = ProviderInstanceId.make("claude");
const scratch = ProjectId.make("project:scratch");
const hugo = BotId.make("hugo");

const provider: ServerProvider = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-21T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [],
};

/**
 * A fake server: one bot in memory, threads that exist or not, launches and commands recorded.
 * `slow` launches wait on the test clock, so a second open made meanwhile would launch a second
 * thread; it runs on an in-memory file system, as a real one would let the clock move first.
 */
function setup(folder: string, model: BotDetails["model"], slow = false) {
  let bot: BotDetails = {
    id: hugo,
    name: "Hugo",
    role: "Team lead",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [],
    model,
    effort: null,
    permissions: "auto-accept-edits",
    skills: [],
    mergesAlone: false,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    instructions: "",
    folder,
  };
  const shells = new Map<ThreadId, { readonly archived: boolean }>();
  const launches: Array<ThreadLaunchService.ThreadLaunchInput> = [];
  const commands: Array<OrchestrationV2ServerCommand> = [];
  const layer = BotMainThread.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(Bots.Bots)({
          get: () => Effect.succeed(bot),
          setMainThread: (_id, threadId) =>
            Effect.sync(() => {
              bot = { ...bot, mainThreadId: threadId };
              return bot;
            }),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (threadId) =>
            Effect.sync(() => {
              const shell = shells.get(threadId);
              return shell === undefined
                ? null
                : {
                    ...liveThreadShell(threadId),
                    archivedAt: shell.archived ? DateTime.makeUnsafe(0) : null,
                  };
            }),
          dispatch: (command) =>
            Effect.sync(() => {
              commands.push(command);
              return { sequence: commands.length, storedEvents: [] };
            }),
        }),
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({
          launch: (input) =>
            (slow ? Effect.sleep("10 millis") : Effect.void).pipe(
              Effect.andThen(() => {
                launches.push(input);
                const threadId = ThreadId.make(`main:${launches.length}`);
                shells.set(threadId, { archived: false });
                return Effect.succeed({ threadId, projection: {} as never, resumed: false });
              }),
            ),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          ensureScratchProject: Effect.succeed({ projectId: scratch }),
          namedProjectsRoot: "/home/me/.yunoo/projects",
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([provider]),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        }),
        SecureRandom.layerWebCrypto,
        slow
          ? Layer.merge(FileSystem.layerNoop({ makeDirectory: () => Effect.void }), Path.layer)
          : NodeServices.layer,
      ),
    ),
  );
  return { layer, folder, launches, commands, shells, bot: () => bot };
}

type Setup = ReturnType<typeof setup>;

/** Runs `body` against a bot whose folder is a real temporary one, holding its bot.json. */
const withBot = <A, E>(
  body: (test: Setup) => Effect.Effect<A, E, BotMainThread.BotMainThread | FileSystem.FileSystem>,
  model: BotDetails["model"] = { instanceId: claude, model: "claude-haiku-4-5" },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bot-main-thread-" });
    yield* fs.writeFileString(`${folder}/bot.json`, "{}\n");
    const test = setup(folder, model);
    return yield* body(test).pipe(Effect.provide(test.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const open = BotMainThread.BotMainThread.use((service) => service.open(hugo));

it.effect("creates the main thread in chat/ of the bot's folder, then reopens it", () => {
  return withBot((test) =>
    Effect.gen(function* () {
      const first = yield* open;
      assert.strictEqual(test.bot().mainThreadId, first);
      const launch = test.launches[0];
      assert.strictEqual(launch?.projectId, scratch);
      // bot.json sets the bot's rights: the chat's own folder must not hold it.
      const chat = `${test.folder}/chat`;
      assert.deepStrictEqual(launch?.workspaceStrategy, {
        type: "existing_worktree",
        worktreePath: chat,
      });
      const fs = yield* FileSystem.FileSystem;
      assert.deepStrictEqual(yield* fs.readDirectory(chat), []);
      assert.strictEqual(launch?.botId, hugo);
      assert.strictEqual(launch?.title, "Hugo");
      assert.strictEqual(launch?.runtimeMode, "auto-accept-edits");
      assert.strictEqual(launch?.modelSelection.model, "claude-haiku-4-5");
      assert.isUndefined(launch?.initialMessage);

      assert.strictEqual(yield* open, first);
      assert.lengthOf(test.launches, 1);
    }),
  );
});

it.effect("opens one thread for two clicks at once", () => {
  const test = setup("/bots/hugo", { instanceId: claude, model: "claude-haiku-4-5" }, true);
  return Effect.gen(function* () {
    const a = yield* Effect.forkChild(open);
    const b = yield* Effect.forkChild(open);
    yield* TestClock.adjust("1 second");
    assert.strictEqual(yield* Fiber.join(a), yield* Fiber.join(b));
    assert.lengthOf(test.launches, 1);
  }).pipe(Effect.provide(test.layer));
});

it.effect("unarchives an archived main thread", () => {
  return withBot((test) =>
    Effect.gen(function* () {
      const first = yield* open;
      test.shells.set(first, { archived: true });
      assert.strictEqual(yield* open, first);
      assert.deepStrictEqual(
        test.commands.map((command) => [command.type, "threadId" in command && command.threadId]),
        [["thread.unarchive", first]],
      );
      assert.lengthOf(test.launches, 1);
    }),
  );
});

it.effect("opens a new thread once the main one is deleted", () => {
  return withBot((test) =>
    Effect.gen(function* () {
      const first = yield* open;
      test.shells.delete(first);
      const second = yield* open;
      assert.notStrictEqual(second, first);
      assert.strictEqual(test.bot().mainThreadId, second);
      assert.lengthOf(test.launches, 2);
    }),
  );
});

it.effect("gives a bot with no model a provider it runs on when no default model is set", () => {
  return withBot(
    (test) =>
      Effect.gen(function* () {
        yield* open;
        assert.strictEqual(test.launches[0]?.modelSelection.instanceId, claude);
        assert.strictEqual(
          test.launches[0]?.modelSelection.model,
          DEFAULT_MODEL_BY_PROVIDER[provider.driver],
        );
      }),
    null,
  );
});
