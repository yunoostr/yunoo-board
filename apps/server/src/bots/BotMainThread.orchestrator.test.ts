import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ClaudeProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadQueue from "../orchestration-v2/ThreadQueue.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotMainThread from "./BotMainThread.ts";
import * as Bots from "./Bots.ts";

// The bot's settings reach its main chat through the real orchestrator, whose `thread.bot.set`
// does nothing for a thread that already has the bot.

const claude = ProviderInstanceId.make("claude");
const scratch = ProjectId.make("project:scratch");
const hugo = BotId.make("hugo");
const main = ThreadId.make("bot-main:hugo:1");
const folder = "/home/me/.yunoo/bots/hugo";

const adapter = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  getCapabilities: () => Effect.succeed(ClaudeProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for settings"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

const claudeProvider: ServerProvider = {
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

let bot: BotDetails;
let providers: ReadonlyArray<ServerProvider>;

const layerDatabase = SqlitePersistence.layerMemory;
const layerOrchestrator = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "bot-main-thread" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);
// The orchestrator's own reads and writes, as ThreadManagementService passes them on.
const layerThreads = Layer.unwrap(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return Layer.mock(ThreadManagementService.ThreadManagementService)({
      dispatch: (command) => orchestrator.dispatch(command),
      getThreadShell: (threadId) => orchestrator.getThreadShell(threadId),
    });
  }),
);
const layerTest = BotMainThread.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerThreads,
      Layer.mock(Bots.Bots)({
        skillDraftThread: () => Effect.succeed(null),
        get: () => Effect.sync(() => bot),
        update: (input) =>
          Effect.sync(() => {
            const { id: _id, addProjects: _add, removeProjects: _remove, ...fields } = input;
            bot = { ...bot, ...fields };
            return bot;
          }),
      }),
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
      Layer.mock(ThreadQueue.ThreadQueue)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
        ensureScratchProject: Effect.succeed({ projectId: scratch }),
        namedProjectsRoot: "/home/me/.yunoo/projects",
      }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.sync(() => providers),
      }),
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
      }),
      SecureRandom.layerWebCrypto,
      FileSystem.layerNoop({ makeDirectory: () => Effect.void }),
      Path.layer,
    ),
  ),
  Layer.provideMerge(layerOrchestrator),
);

/** Hugo, and his main chat as the orchestrator holds it, in his chat folder. */
const setup = Effect.gen(function* () {
  bot = {
    id: hugo,
    name: "Hugo",
    role: "Team lead",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [],
    model: { instanceId: claude, model: "claude-haiku-4-5" },
    effort: null,
    permissions: "auto-accept-edits",
    skills: [],
    mergesAlone: false,
    mainThreadId: main,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    instructions: "",
    folder,
  };
  providers = [claudeProvider];
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create:main"),
    threadId: main,
    projectId: scratch,
    title: "Hugo",
    modelSelection: { instanceId: claude, model: "claude-haiku-4-5" },
    runtimeMode: "auto-accept-edits",
    interactionMode: "default",
    branch: null,
    worktreePath: `${folder}/chat`,
    botId: hugo,
    createdBy: "user",
    creationSource: "server",
  });
  return orchestrator;
});

const service = BotMainThread.BotMainThread;

it.effect("gives the main chat the bot's new permissions and model, not on other changes", () =>
  Effect.gen(function* () {
    const orchestrator = yield* setup;
    const shell = () => orchestrator.getThreadShell(main);
    const { open, updateBot } = yield* service;

    // A stricter mode picked by hand in the chat stays through opens and a rename.
    yield* orchestrator.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make("by-hand"),
      threadId: main,
      runtimeMode: "approval-required",
    });
    assert.strictEqual(yield* open(hugo), main);
    yield* updateBot({ id: hugo, name: "Hugo B." });
    assert.strictEqual((yield* shell())?.runtimeMode, "approval-required");

    yield* updateBot({ id: hugo, permissions: "auto" });
    assert.strictEqual((yield* shell())?.runtimeMode, "auto");
    yield* updateBot({ id: hugo, model: { instanceId: claude, model: "claude-sonnet-5-5" } });
    const after = yield* shell();
    assert.strictEqual(after?.modelSelection.model, "claude-sonnet-5-5");
    // Still the same bot.
    assert.strictEqual(after?.botId, hugo);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("updates the bot and opens its chat when its settings can't reach the chat", () =>
  Effect.gen(function* () {
    const orchestrator = yield* setup;
    const { open, updateBot } = yield* service;
    // The bot's provider was removed: its model can't be applied to the chat.
    providers = [];
    const updated = yield* updateBot({
      id: hugo,
      permissions: "auto",
      model: { instanceId: claude, model: "claude-sonnet-5-5" },
    });
    assert.strictEqual(updated.permissions, "auto");
    const shell = yield* orchestrator.getThreadShell(main);
    assert.strictEqual(shell?.runtimeMode, "auto");
    assert.strictEqual(shell?.modelSelection.model, "claude-haiku-4-5");
    assert.strictEqual(yield* open(hugo), main);
  }).pipe(Effect.provide(layerTest)),
);
