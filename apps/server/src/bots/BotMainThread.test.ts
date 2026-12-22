import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings as Settings,
  type ThreadId,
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
const gemini = ProviderInstanceId.make("gemini");
const codex = ProviderInstanceId.make("codex");
const scratch = ProjectId.make("project:scratch");
const hugo = BotId.make("hugo");
const haiku: ModelSelection = { instanceId: claude, model: "claude-haiku-4-5" };

const provider = (instanceId: ProviderInstanceId, driver: string): ServerProvider => ({
  instanceId,
  driver: ProviderDriverKind.make(driver),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-21T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [],
});
const claudeProvider = provider(claude, "claudeAgent");

/**
 * A fake server: one bot in memory and an orchestrator that keeps thread shells and applies the
 * commands the service sends. `slow` launches wait on the test clock, so a second open made
 * meanwhile would launch a second thread; it runs on an in-memory file system, as a real one would
 * let the clock move first.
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
  let settings: Settings = DEFAULT_SERVER_SETTINGS;
  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>();
  const launches: Array<ThreadLaunchService.ThreadLaunchInput> = [];
  const commands: Array<OrchestrationV2ServerCommand> = [];
  const fail = { launch: false, afterLaunch: false, keepUnsettled: false };
  let providers: ReadonlyArray<ServerProvider> = [
    provider(gemini, "gemini"),
    claudeProvider,
    provider(codex, "codex"),
  ];
  const update = (threadId: ThreadId, patch: Partial<OrchestrationV2ThreadShell>) => {
    const shell = shells.get(threadId);
    if (shell !== undefined) shells.set(threadId, { ...shell, ...patch });
  };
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
          getThreadShell: (threadId) => Effect.sync(() => shells.get(threadId) ?? null),
          dispatch: (command) =>
            Effect.suspend(() => {
              if (command.type === "thread.auto-settle.set" && fail.keepUnsettled) {
                return Effect.die("cut short");
              }
              commands.push(command);
              if (command.type === "thread.unarchive") {
                update(command.threadId, { archivedAt: null });
              } else if (command.type === "thread.auto-settle.set") {
                update(command.threadId, {
                  autoSettleDisabledAt: command.enabled ? null : DateTime.makeUnsafe(0),
                });
              }
              return Effect.succeed({ sequence: commands.length, storedEvents: [] });
            }),
        }),
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({
          launch: (input) =>
            (slow ? Effect.sleep("10 millis") : Effect.void).pipe(
              Effect.andThen(() => {
                if (fail.launch) return Effect.die("cut short");
                launches.push(input);
                const threadId = input.threadId;
                if (threadId === undefined) return Effect.die("the main thread names its id");
                shells.set(threadId, {
                  ...liveThreadShell(threadId),
                  projectId: input.projectId,
                  botId: hugo,
                  worktreePath:
                    input.workspaceStrategy.type === "existing_worktree"
                      ? input.workspaceStrategy.worktreePath
                      : null,
                  modelSelection: input.modelSelection,
                  runtimeMode: input.runtimeMode,
                  autoSettleDisabledAt: null,
                });
                // The server stops right after the launch, before anything else.
                if (fail.afterLaunch) return Effect.die("cut short");
                return Effect.succeed({ threadId, projection: {} as never, resumed: false });
              }),
            ),
        }),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          ensureScratchProject: Effect.succeed({ projectId: scratch }),
          namedProjectsRoot: "/home/me/.yunoo/projects",
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.sync(() => providers),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.sync(() => settings),
        }),
        SecureRandom.layerWebCrypto,
        slow
          ? Layer.merge(FileSystem.layerNoop({ makeDirectory: () => Effect.void }), Path.layer)
          : NodeServices.layer,
      ),
    ),
  );
  return {
    layer,
    folder,
    launches,
    commands,
    shells,
    fail,
    update,
    bot: () => bot,
    setBot: (patch: Partial<BotDetails>) => {
      bot = { ...bot, ...patch };
    },
    setSettings: (next: Settings) => {
      settings = next;
    },
    setProviders: (next: ReadonlyArray<ServerProvider>) => {
      providers = next;
    },
  };
}

type Setup = ReturnType<typeof setup>;

/** Runs `body` against a bot whose folder is a real temporary one, holding its bot.json. */
const withBot = <A, E>(
  body: (test: Setup) => Effect.Effect<A, E, BotMainThread.BotMainThread | FileSystem.FileSystem>,
  model: BotDetails["model"] = haiku,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bot-main-thread-" });
    yield* fs.writeFileString(`${folder}/bot.json`, "{}\n");
    const test = setup(folder, model);
    return yield* body(test).pipe(Effect.provide(test.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const open = BotMainThread.BotMainThread.use((service) => service.open(hugo));
const typesOf = (commands: ReadonlyArray<OrchestrationV2ServerCommand>) =>
  commands.map((command) => command.type);

it.effect("creates the main thread in chat/ of the bot's folder, then reopens it", () =>
  withBot((test) =>
    Effect.gen(function* () {
      const first = yield* open;
      assert.strictEqual(test.bot().mainThreadId, first);
      const launch = test.launches[0];
      assert.strictEqual(launch?.threadId, first);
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
  ),
);

it.effect("never lets the main thread settle by itself", () =>
  withBot((test) =>
    Effect.gen(function* () {
      const first = yield* open;
      assert.deepStrictEqual(typesOf(test.commands), ["thread.auto-settle.set"]);
      assert.isNotNull(test.shells.get(first)?.autoSettleDisabledAt ?? null);
      // A chat whose auto-settle was turned back on gets it off again at the next open.
      test.update(first, { autoSettleDisabledAt: null });
      yield* open;
      assert.isNotNull(test.shells.get(first)?.autoSettleDisabledAt ?? null);
    }),
  ),
);

it.effect("opens one thread for two clicks at once", () => {
  const test = setup("/bots/hugo", haiku, true);
  return Effect.gen(function* () {
    const a = yield* Effect.forkChild(open);
    const b = yield* Effect.forkChild(open);
    yield* TestClock.adjust("1 second");
    assert.strictEqual(yield* Fiber.join(a), yield* Fiber.join(b));
    assert.lengthOf(test.launches, 1);
  }).pipe(Effect.provide(test.layer));
});

it.effect("unarchives an archived main thread", () =>
  withBot((test) =>
    Effect.gen(function* () {
      const first = yield* open;
      test.update(first, { archivedAt: DateTime.makeUnsafe(0) });
      assert.strictEqual(yield* open, first);
      assert.isNull(test.shells.get(first)?.archivedAt);
      assert.lengthOf(test.launches, 1);
    }),
  ),
);

it.effect("leaves the chat's own permissions and model alone when it opens", () =>
  withBot((test) =>
    Effect.gen(function* () {
      const first = yield* open;
      // Only an update of the bot changes them (see BotMainThread.orchestrator.test.ts).
      test.setBot({ permissions: "approval-required", model: null });
      assert.strictEqual(yield* open, first);
      assert.strictEqual(test.shells.get(first)?.runtimeMode, "auto-accept-edits");
      assert.strictEqual(test.shells.get(first)?.modelSelection.model, "claude-haiku-4-5");
      assert.deepStrictEqual(typesOf(test.commands), ["thread.auto-settle.set"]);
    }),
  ),
);

it.effect(
  "opens a new main thread once the old one is deleted, given to another bot or moved",
  () =>
    withBot((test) =>
      Effect.gen(function* () {
        const first = yield* open;
        test.shells.delete(first);
        const second = yield* open;
        assert.notStrictEqual(second, first);
        assert.strictEqual(test.bot().mainThreadId, second);

        test.update(second, { botId: BotId.make("camille") });
        const third = yield* open;
        assert.notStrictEqual(third, second);
        assert.strictEqual(test.bot().mainThreadId, third);

        test.update(third, { projectId: ProjectId.make("project:app"), worktreePath: "/work/app" });
        const fourth = yield* open;
        assert.notStrictEqual(fourth, third);
        assert.strictEqual(test.bot().mainThreadId, fourth);
        assert.lengthOf(test.launches, 4);
      }),
    ),
);

it.effect("makes no second thread when an open is cut short after the launch", () =>
  withBot((test) =>
    Effect.gen(function* () {
      test.fail.afterLaunch = true;
      yield* open.pipe(Effect.exit);
      assert.lengthOf(test.launches, 1);
      test.fail.afterLaunch = false;
      assert.strictEqual(yield* open, test.launches[0]?.threadId);
      assert.lengthOf(test.launches, 1);

      // A launch that never happened leaves a name with no thread: the next open makes one.
      test.shells.clear();
      test.fail.launch = true;
      yield* open.pipe(Effect.exit);
      test.fail.launch = false;
      const replaced = yield* open;
      assert.strictEqual(test.bot().mainThreadId, replaced);
      assert.isTrue(test.shells.has(replaced));
    }),
  ),
);

it.effect("opens the chat even when it can't be kept unsettled", () =>
  withBot((test) =>
    Effect.gen(function* () {
      test.fail.keepUnsettled = true;
      const first = yield* open;
      assert.strictEqual(yield* open, first);
      assert.lengthOf(test.launches, 1);
    }),
  ),
);

it.effect("gives a bot with no model a provider it runs on when no default model is set", () =>
  withBot(
    (test) =>
      Effect.gen(function* () {
        yield* open;
        assert.strictEqual(test.launches[0]?.modelSelection.instanceId, claude);
        assert.strictEqual(
          test.launches[0]?.modelSelection.model,
          DEFAULT_MODEL_BY_PROVIDER[claudeProvider.driver],
        );
      }),
    null,
  ),
);

it.effect("gives a bot with no model its provider's default model, but never a custom one", () =>
  withBot(
    (test) =>
      Effect.gen(function* () {
        const model = (slug: string, flags: { isDefault?: true; isCustom?: true } = {}) => ({
          slug,
          name: slug,
          isCustom: flags.isCustom ?? false,
          ...(flags.isDefault ? { isDefault: true } : {}),
          capabilities: null,
        });
        const withModels = (models: ServerProvider["models"]) =>
          test.setProviders([{ ...claudeProvider, models }]);

        withModels([
          model("claude-synthetic-first"),
          model("claude-synthetic-default", { isDefault: true }),
        ]);
        yield* open;
        assert.strictEqual(test.launches[0]?.modelSelection.model, "claude-synthetic-default");

        test.shells.clear();
        withModels([model("claude-synthetic-first"), model("claude-synthetic-second")]);
        yield* open;
        assert.strictEqual(
          test.launches[1]?.modelSelection.model,
          DEFAULT_MODEL_BY_PROVIDER[claudeProvider.driver],
        );

        test.shells.clear();
        withModels([
          model("claude-synthetic-first"),
          model("claude-synthetic-custom", { isDefault: true, isCustom: true }),
        ]);
        yield* open;
        assert.strictEqual(
          test.launches[2]?.modelSelection.model,
          DEFAULT_MODEL_BY_PROVIDER[claudeProvider.driver],
        );
      }),
    null,
  ),
);

it.effect("skips a default model no bot runs on, and keeps one a bot runs on", () =>
  withBot(
    (test) =>
      Effect.gen(function* () {
        test.setSettings({
          ...DEFAULT_SERVER_SETTINGS,
          defaultModelSelection: { instanceId: gemini, model: "gemini-3-pro" },
        });
        yield* open;
        assert.strictEqual(test.launches[0]?.modelSelection.instanceId, claude);

        test.shells.clear();
        test.setSettings({
          ...DEFAULT_SERVER_SETTINGS,
          defaultModelSelection: { instanceId: claude, model: "claude-sonnet-5-5" },
        });
        yield* open;
        assert.strictEqual(test.launches[1]?.modelSelection.model, "claude-sonnet-5-5");
      }),
    null,
  ),
);

it.effect("keeps the default model only when its provider is enabled and ready", () =>
  withBot(
    (test) =>
      Effect.gen(function* () {
        test.setSettings({
          ...DEFAULT_SERVER_SETTINGS,
          defaultModelSelection: { instanceId: claude, model: "claude-sonnet-5-5" },
        });
        test.setProviders([{ ...claudeProvider, enabled: false }, provider(codex, "codex")]);
        yield* open;
        assert.strictEqual(test.launches[0]?.modelSelection.instanceId, codex);

        test.shells.clear();
        test.setProviders([{ ...claudeProvider, status: "error" }, provider(codex, "codex")]);
        yield* open;
        assert.strictEqual(test.launches[1]?.modelSelection.instanceId, codex);

        test.shells.clear();
        test.setProviders([claudeProvider, provider(codex, "codex")]);
        yield* open;
        assert.strictEqual(test.launches[2]?.modelSelection.model, "claude-sonnet-5-5");
      }),
    null,
  ),
);
