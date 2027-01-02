// A bot that makes another, through the tool its agent calls, on the real engine and real files.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotGroupId,
  type BotId,
  BotSkillName,
  type BotUpdateInput,
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2RuntimeRequest,
  ProjectId,
  ProviderInstanceId,
  ProviderTurnId,
  RuntimeMode,
  RuntimeRequestId,
  ScheduledTaskId,
  type ServerProvider,
  THREAD_GIVEN_SUMMARY,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as ProviderContinuationRequests from "@yunoo/provider-core/server/ProviderContinuationRequests";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { McpSchema, McpServer } from "effect/ai";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecoveryService from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as RestartContinuation from "../orchestration-v2/RestartContinuation.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../orchestration-v2/testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotCreations from "./BotCreations.ts";
import * as Bots from "./Bots.ts";
import * as Spaces from "./Spaces.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = makeCapturingCodexAdapter(Ref.makeUnsafe<ReadonlyArray<CapturedTurn>>([]), {
  response: "Done.",
  modelSelection,
});
const codex = {
  instanceId,
  driver: adapter.driver,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-31T00:00:00.000Z",
  models: [
    {
      slug: modelSelection.model,
      name: "GPT-5.1 Codex",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            type: "select",
            id: "reasoningEffort",
            label: "Effort",
            role: "reasoning",
            options: [{ id: "high", label: "High" }],
          },
        ],
      },
    },
  ],
  slashCommands: [],
  skills: [],
} satisfies ServerProvider;

const main = ThreadId.make("bot-main:hugo:1");
const [shop, garden, secret] = ["shop", "garden", "secret"].map((id) => ProjectId.make(id)) as [
  ProjectId,
  ProjectId,
  ProjectId,
];

const layerDatabase = SqlitePersistence.layerMemory;
const layerBots = Spaces.layer.pipe(
  Layer.provideMerge(Bots.layer),
  Layer.provide(
    Layer.mock(ServerEnvironment.ServerEnvironment)({
      getDescriptor: Effect.succeed({ label: "Poterie" } as never),
    }),
  ),
  Layer.provide(layerDatabase),
);
const layerTest = McpHttpServer.layerCreateBotToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(BotCreations.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([codex]) }),
      Layer.mock(ProjectService.ProjectService)({ listShells: () => Effect.succeed([]) }),
      ProviderRuntimeRecoveryService.layer.pipe(Layer.provide(IdAllocator.layer)),
    ),
  ),
  Layer.provideMerge(ThreadManagementService.layer),
  Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(
    Layer.mergeAll(
      layerDatabase,
      ProjectionStore.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(layerDatabase),
      ),
      ProviderReplayHarness.layerWithRegistry(
        { name: "bot-creations" },
        ProviderAdapterRegistry.layerFromAdapters([adapter]),
        { databaseLayer: layerDatabase, runEffectWorker: false, runContinuationWorker: true },
      ),
      ProviderContinuationRequests.layer,
      layerBots,
    ),
  ),
  // No skill of the machine the test runs on.
  Layer.provide(
    Layer.effect(
      HostProcess.HomeDirectory,
      Effect.map(ServerConfig.ServerConfig, ({ baseDir }) => `${baseDir}/home`),
    ),
  ),
  Layer.provideMerge(
    Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-bot-creations-" })),
  ),
  Layer.provide(Layer.succeed(HostProcess.Environment, {})),
  Layer.provideMerge(Layer.mergeAll(SecureRandom.layerWebCrypto, NodeCrypto.layer)),
  Layer.provideMerge(NodeServices.layer),
);

let sent = 0;
const dispatch = (command: OrchestrationV2Command) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) => orchestrator.dispatch(command));
type Dispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;
/** The owner writes to a thread, unless `more` says who. */
const say = (threadId: ThreadId, more: Partial<Dispatch> = {}) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    sent += 1;
    yield* dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`say:${sent}`),
      threadId,
      messageId: MessageId.make(`said:${sent}`),
      text: "Work",
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "web",
      ...more,
    });
  });
type Create = Extract<OrchestrationV2Command, { readonly type: "thread.create" }>;
const open = (threadId: ThreadId, botId: BotId, more: Partial<Create> = {}) =>
  dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${threadId}`),
    threadId,
    projectId: ProjectId.make("project:scratch"),
    title: "Work",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    botId,
    createdBy: "user",
    creationSource: "web",
    ...more,
  });
const liveRun = (threadId: ThreadId) =>
  Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
    projections.getThreadRecords(threadId, ["runs"]),
  ).pipe(Effect.map(({ runs }) => runs.find((run) => run.status === "starting")!));
const play = (...events: ReadonlyArray<OrchestrationV2DomainEvent>) =>
  Effect.flatMap(EventSink.EventSinkV2, (sink) => sink.write({ events }));
/** Ends the turn under way; the next message in line is taken. */
const endTurn = (threadId: ThreadId) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const run = yield* liveRun(threadId);
    const now = yield* DateTime.now;
    yield* play({
      id: EventId.make(`event:${run.id}:completed`),
      type: "run.updated",
      threadId,
      runId: run.id,
      occurredAt: now,
      payload: { ...run, status: "completed", completedAt: now },
    });
    sent += 1;
    yield* dispatch({
      type: "queue.resume",
      commandId: CommandId.make(`resume:${sent}`),
      threadId,
    });
  });
/** The agent asks the owner something, in the turn under way, and goes on without the answer. */
const ask = (threadId: ThreadId) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const run = yield* liveRun(threadId);
    const now = yield* DateTime.now;
    const id = RuntimeRequestId.make(`request:${run.id}`);
    const common = { threadId, runId: run.id, nodeId: run.rootNodeId!, occurredAt: now };
    const request = {
      id,
      nodeId: run.rootNodeId!,
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input",
      status: "pending",
      responseCapability: { type: "message" },
      createdAt: now,
      resolvedAt: null,
    } satisfies OrchestrationV2RuntimeRequest;
    yield* play(
      {
        ...common,
        id: EventId.make(`event:${id}`),
        type: "runtime-request.updated",
        payload: request,
      },
      {
        ...common,
        id: EventId.make(`event:${id}:card`),
        type: "turn-item.updated",
        payload: {
          id: TurnItemId.make(`item:${id}`),
          threadId,
          runId: run.id,
          nodeId: run.rootNodeId!,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "pending",
          title: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          requestId: id,
          type: "user_input_request",
          questions: [{ id: "one", header: "One", question: "Which one?", options: [] }],
        },
      },
    );
    return id;
  });
/** Answers in the app, or as the agent of a thread; time goes by meanwhile, as it really does. */
const answer = (threadId: ThreadId, requestId: RuntimeRequestId, from?: ThreadId | null) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const clock = yield* Clock.Clock;
    const start = clock.currentTimeMillisUnsafe();
    let reads = 0;
    const next = () => start + (reads += 1);
    sent += 1;
    yield* dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make(`answer:${sent}`),
      threadId,
      requestId,
      answers: { one: "This one" },
      ...(from === undefined ? {} : { answeredFromThreadId: from }),
    }).pipe(
      Effect.provideService(Clock.Clock, {
        currentTimeMillisUnsafe: next,
        currentTimeMillis: Effect.sync(next),
        currentTimeNanosUnsafe: () => BigInt(next()) * 1_000_000n,
        currentTimeNanos: Effect.sync(() => BigInt(next()) * 1_000_000n),
        monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: clock.monotonicTimeNanos,
        sleep: (duration) => clock.sleep(duration),
      }),
    );
    yield* TestClock.adjust("1 minute");
  });
/** Yunoo restarts in the middle of the turn, and goes on with it in another. */
const restart = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const { activeAttemptId, id, rootNodeId, ...run } = yield* liveRun(threadId);
    const now = yield* DateTime.now;
    const { providerThreads } = yield* (yield* Orchestrator.OrchestratorV2).getThreadProjection(
      threadId,
    );
    const common = { threadId, runId: id, occurredAt: now };
    yield* play(
      {
        ...common,
        id: EventId.make(`event:${id}:started`),
        type: "run.updated",
        payload: { ...run, activeAttemptId, id, rootNodeId, startedAt: now },
      },
      {
        ...common,
        id: EventId.make(`event:${id}:provider-turn`),
        type: "provider-turn.updated",
        payload: {
          id: ProviderTurnId.make(`provider-turn:${id}`),
          providerThreadId: providerThreads[0]!.id,
          nodeId: rootNodeId!,
          runAttemptId: activeAttemptId,
          nativeTurnRef: null,
          ordinal: 1,
          status: "running",
          startedAt: now,
          completedAt: null,
        },
      },
    );
    yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).recover;
    yield* RestartContinuation.continueRestartedRun({ threadId, sourceRunId: id });
    assert.notStrictEqual((yield* liveRun(threadId)).id, id);
  });

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "bot-creations", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "bot-creations", version: "1" },
  },
  getClient: Effect.die("unused"),
});
const Answer = Schema.Struct({
  createdBot: Schema.Struct({ botId: Schema.String, name: Schema.String }),
  permissions: RuntimeMode,
  alreadyCreated: Schema.Boolean,
  notes: Schema.Array(Schema.String),
});
const isAnswer = Schema.is(Answer);
type Scope = Partial<McpInvocationContext.McpInvocationContext["Service"]>;
/** Calls the tool as the agent of a thread; a refusal is its text. */
const call = (
  input: Record<string, string | ReadonlyArray<string>>,
  from: ThreadId = main,
  scope: Scope = {},
) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const result = yield* server
      .callTool({
        name: "create_bot",
        arguments: { name: "Rosa", role: "Gardener", instructions: "Water the plants.", ...input },
      })
      .pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("here"),
          requestNamespace: from,
          thread: { threadId: from, providerSessionId: from, providerInstanceId: instanceId },
          client: undefined,
          capabilities: new Set(["orchestration", "bot-memory"] as const),
          issuedAt: 0,
          ...scope,
        }),
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
      );
    return result.isError === true || !isAnswer(result.structuredContent)
      ? JSON.stringify(result.content)
      : result.structuredContent;
  });
const made = (...input: Parameters<typeof call>) =>
  Effect.map(call(...input), (answer) =>
    typeof answer === "string" ? assert.fail(answer) : answer,
  );
const refused = (...input: Parameters<typeof call>) =>
  Effect.map(call(...input), (answer) =>
    typeof answer === "string" ? answer : assert.fail(`Made ${answer.createdBot.name}`),
  );
const names = Effect.flatMap(Bots.Bots, (bots) => bots.list).pipe(
  Effect.map(({ bots }) => bots.map(({ name }) => name).toSorted()),
);
const set = (id: BotId, change: Omit<BotUpdateInput, "id">) =>
  Effect.flatMap(Bots.Bots, (bots) => bots.update({ id, ...change }));

/** Hugo, who may create bots, and his main chat, where the owner has just written. */
const hugoAsked = (change: Omit<BotUpdateInput, "id"> = {}) =>
  Effect.gen(function* () {
    const hugo = yield* (yield* Spaces.Spaces).createBot({ name: "Hugo", projects: [shop] });
    yield* set(hugo.id, { createsBots: true, ...change });
    yield* open(main, hugo.id);
    yield* say(main);
    return hugo;
  });
const inTest = <A, E>(test: Effect.Effect<A, E, Layer.Success<typeof layerTest>>) =>
  test.pipe(Effect.provide(layerTest));

it.effect("follows the setting at once, in a conversation already open", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* hugoAsked();
      yield* set(hugo.id, { createsBots: false });
      const off = yield* refused({});
      assert.include(off, "Can create bots");
      assert.include(off, "Settings");
      assert.deepStrictEqual(yield* names, ["Hugo"]);
      // The same turn of the same conversation.
      yield* set(hugo.id, { createsBots: true });
      assert.strictEqual((yield* made({})).createdBot.name, "Rosa");
      yield* set(hugo.id, { createsBots: false });
      assert.include(yield* refused({ name: "Lila" }), "Can create bots");
      assert.deepStrictEqual(yield* names, ["Hugo", "Rosa"]);
    }),
  ),
);

it.effect("refuses a bot that never had the setting", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* (yield* Spaces.Spaces).createBot({ name: "Hugo" });
      assert.isUndefined(hugo.createsBots);
      yield* open(main, hugo.id);
      yield* say(main);
      assert.include(yield* refused({}), "Can create bots");
    }),
  ),
);

it.effect("makes what was asked, in the space of the bot that makes it, with no right", () =>
  inTest(
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const bots = yield* Bots.Bots;
      const hugo = yield* hugoAsked({ mergesAlone: true });
      const kiln = yield* spaces.create({
        name: "Four",
        color: "#3fb8a1",
        icon: null,
        addBots: [hugo.id],
      });
      const { createdBot, notes } = yield* made({
        shape: "round",
        color: "meadow",
        accessory: "glasses",
        projects: [shop],
        model: "GPT-5.1-codex",
        effort: "high",
        permissions: "approval-required",
      });
      assert.deepStrictEqual(notes, []);
      const rosa = yield* bots.get(createdBot.botId as BotId);
      assert.deepInclude(rosa, {
        name: "Rosa",
        role: "Gardener",
        instructions: "Water the plants.",
        projects: [shop],
        model: modelSelection,
        effort: "high",
        permissions: "approval-required",
        mergesAlone: false,
      });
      assert.isTrue(rosa.createsBots !== true);
      assert.isTrue(rosa.picture.kind === "yunoo" && rosa.picture.color === "#6cbf5c");
      assert.strictEqual(yield* spaces.ofBot(rosa.id), kiln.id);
      // It starts nothing by itself.
      const { threads } = yield* (yield* ProjectionStore.ProjectionStoreV2).getShellSnapshot();
      assert.deepStrictEqual(
        threads.filter(({ botId }) => botId === rosa.id),
        [],
      );
    }),
  ),
);

it.effect("never gives more than the bot has now, and says what it left out", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* hugoAsked({ permissions: "auto-accept-edits" });
      const { notes, permissions } = yield* made({
        permissions: "full-access",
        projects: [shop, garden, secret],
      });
      assert.strictEqual(permissions, "auto-accept-edits");
      const { bots } = yield* (yield* Bots.Bots).list;
      assert.deepStrictEqual(bots.find(({ name }) => name === "Rosa")?.projects, [shop]);
      assert.lengthOf(notes, 2);
      assert.include(notes[0], "Auto-accept edits");
      assert.include(notes[1], "2 projects");
      assert.notInclude(notes.join(" "), "secret");
      // The conversation itself, then the machine, may allow less than the bot.
      yield* set(hugo.id, { permissions: "full-access" });
      const ceiling = { runtimeModeCeiling: "auto-accept-edits" } as const;
      assert.strictEqual(
        (yield* made({ name: "Lila" }, main, ceiling)).permissions,
        ceiling.runtimeModeCeiling,
      );
      const quiet = ThreadId.make("thread:quiet");
      yield* open(quiet, hugo.id, { runtimeMode: "approval-required" });
      yield* say(quiet);
      assert.strictEqual((yield* made({ name: "Milo" }, quiet)).permissions, "approval-required");
    }),
  ),
);

it.effect("makes one bot when the same call comes again, also after a restart", () =>
  inTest(
    Effect.gen(function* () {
      yield* hugoAsked();
      const first = yield* made({ projects: [garden] });
      assert.isFalse(first.alreadyCreated);
      const again = yield* Effect.all([made({ name: " rosa " }), made({})], {
        concurrency: "unbounded",
      });
      yield* restart(main);
      for (const same of [...again, yield* made({})]) {
        assert.deepStrictEqual(same, { ...first, alreadyCreated: true });
      }
      assert.deepStrictEqual(yield* names, ["Hugo", "Rosa"]);
      // Deleted by the owner: the same request does not bring it back, a new one does.
      yield* (yield* Bots.Bots).remove(first.createdBot.botId as BotId);
      assert.include(yield* refused({}), "deleted since");
      yield* endTurn(main);
      yield* say(main);
      const next = yield* made({});
      assert.notStrictEqual(next.createdBot.botId, first.createdBot.botId);
    }),
  ),
);

it.effect("makes the bot a stop of the server left out, and no second one", () =>
  inTest(
    Effect.gen(function* () {
      yield* hugoAsked();
      const sql = yield* SqlClient.SqlClient;
      const bots = yield* Bots.Bots;
      const { createdBot } = yield* made({});
      // It stopped once the bot was there, before noting so.
      yield* sql`UPDATE bot_creations SET done = 0`;
      assert.isTrue((yield* made({})).alreadyCreated);
      yield* bots.remove(createdBot.botId as BotId);
      assert.include(yield* refused({}), "deleted since");
      // It stopped before the bot was there.
      yield* sql`UPDATE bot_creations SET done = 0`;
      assert.isFalse((yield* made({})).alreadyCreated);
      assert.deepStrictEqual(yield* names, ["Hugo", "Rosa"]);
    }),
  ),
);

it.effect("makes five bots at most for a request, a restart included", () =>
  inTest(
    Effect.gen(function* () {
      yield* hugoAsked();
      for (const name of ["A", "B", "C"]) yield* made({ name });
      yield* restart(main);
      for (const name of ["D", "E"]) yield* made({ name });
      assert.include(yield* refused({ name: "F" }), "5 bots");
      assert.lengthOf(yield* names, 6);
      // One already made is still answered.
      assert.isTrue((yield* made({ name: "A" })).alreadyCreated);
      yield* endTurn(main);
      yield* say(main);
      yield* made({ name: "F" });
    }),
  ),
);

/** "Hugo" to the eye: characters that show nothing, wide letters, spaces around. */
const UNSEEN = [
  "Hu\u200bgo",
  "\u202eHugo",
  "Hugo\u2060\ufe0f",
  "\ufeffHugo",
  "H\u00adugo",
  "Hu\u3164go",
  "Hugo\u00a0",
  "\uff28ugo",
];
it.effect("refuses a name another bot has, whatever its capitals", () =>
  inTest(
    Effect.gen(function* () {
      yield* hugoAsked();
      yield* (yield* Spaces.Spaces).createBot({ name: "Étienne" });
      for (const name of [" \n ", "\u200b", "\u3164\u2800"]) {
        assert.include(yield* refused({ name }), "give it a name");
      }
      for (const name of ["Étienne", "éTIENNE ", "E\u0301tienne", "hugo", ...UNSEEN]) {
        assert.include(yield* refused({ name }), "already called");
      }
      assert.deepStrictEqual(yield* names, ["Hugo", "Étienne"]);
    }),
  ),
);

it.effect("makes nothing with a model, an effort or a skill there is not", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* hugoAsked();
      yield* (yield* Bots.Bots).createSkill({
        id: hugo.id,
        name: BotSkillName.make("diary"),
        description: "Hugo's own.",
      });
      assert.include(yield* refused({ model: "none" }), modelSelection.model);
      assert.include(yield* refused({ effort: "high" }), "choose a model");
      assert.include(yield* refused({ model: modelSelection.model, effort: "huge" }), "huge");
      assert.include(yield* refused({ skills: ["nope"] }), "nope");
      // A skill of the bot's own folder is its own.
      assert.include(yield* refused({ skills: ["diary"] }), "diary");
      assert.deepStrictEqual(yield* names, ["Hugo"]);
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(yield* sql`SELECT * FROM bot_creations`, []);
    }),
  ),
);

it.effect("gives a skill of the library, which its maker does not have, and says so", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* hugoAsked();
      const fs = yield* FileSystem.FileSystem;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const folder = `${baseDir}/home/.agents/skills/repot`;
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* fs.writeFileString(
        `${folder}/SKILL.md`,
        "---\nname: repot\ndescription: Repot a plant.\n---\nWith care.\n",
      );
      assert.deepStrictEqual(hugo.skills, []);
      const { createdBot, notes } = yield* made({ skills: ["repot"] });
      assert.deepStrictEqual(notes, ["It was given these skills: repot."]);
      const rosa = yield* (yield* Bots.Bots).get(createdBot.botId as BotId);
      assert.deepStrictEqual(rosa.skills, ["repot"]);
    }),
  ),
);

it.effect("gives an id nothing remembers", () =>
  inTest(
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const bots = yield* Bots.Bots;
      yield* hugoAsked();
      const old = yield* spaces.createBot({ name: "Rosa" });
      yield* bots.remove(old.id);
      const { createdBot } = yield* made({});
      assert.notStrictEqual(createdBot.botId, old.id);
      // Nothing of it is left on the disk, but a conversation and a place in the bar name it.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { botsDir } = yield* ServerConfig.ServerConfig;
      const lila = yield* spaces.createBot({ name: "Lila" });
      yield* open(ThreadId.make("thread:lila"), lila.id);
      const milo = yield* spaces.createBot({ name: "Milo" });
      yield* bots.setLayout({
        ungrouped: [],
        groups: [{ id: BotGroupId.make("team"), name: "Team", botIds: [milo.id] }],
      });
      for (const { id } of [lila, milo]) {
        yield* bots.remove(id);
      }
      yield* fs.remove(path.join(botsDir, ".trash"), { recursive: true });
      assert.notStrictEqual((yield* made({ name: "Lila" })).createdBot.botId, lila.id);
    }),
  ),
);

const AGENT = { createdBy: "agent", creationSource: "mcp" } as const;
const SCHEDULED = { ...AGENT, scheduledTaskId: ScheduledTaskId.make("task") };
const OTHERS: ReadonlyArray<{ readonly who: string; readonly by: Partial<Dispatch> }> = [
  { who: "another bot", by: { ...AGENT, senderThreadId: ThreadId.make("thread:other") } },
  { who: "an automation", by: SCHEDULED },
  { who: "a workflow", by: { ...AGENT, fromWorkflow: true } },
  {
    who: "a watched pull request",
    by: {
      createdBy: "agent",
      creationSource: "server",
      notification: {
        source: { kind: "monitor" },
        outcome: "updated",
        summary: "It changed",
      },
    },
  },
  {
    who: "a thread given to the bot",
    by: {
      createdBy: "agent",
      creationSource: "server",
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: THREAD_GIVEN_SUMMARY,
      },
    },
  },
  {
    who: "Yunoo itself",
    by: {
      createdBy: "agent",
      creationSource: "server",
      messageId: MessageId.make(`${OWN_MESSAGE.limitResume}1`),
    },
  },
];
it.effect.each(OTHERS)("creates nothing in a turn $who opened", ({ by, who }) =>
  inTest(
    Effect.gen(function* () {
      yield* hugoAsked();
      yield* endTurn(main);
      yield* say(main, by);
      const why = yield* refused({});
      assert.include(why, "ask", who);
      assert.deepStrictEqual(yield* names, ["Hugo"]);
      yield* endTurn(main);
      yield* say(main);
      yield* made({});
    }),
  ),
);

it.effect("asks to be asked again when another bot wrote in the owner's turn", () =>
  inTest(
    Effect.gen(function* () {
      yield* hugoAsked();
      // It joins the turn under way, as a message sent to steer it does.
      const run = yield* liveRun(main);
      const now = yield* DateTime.now;
      yield* play({
        id: EventId.make("event:joined"),
        type: "message.updated",
        threadId: main,
        runId: run.id,
        occurredAt: now,
        payload: {
          ...AGENT,
          senderThreadId: ThreadId.make("thread:other"),
          id: MessageId.make("said:joined"),
          threadId: main,
          runId: run.id,
          nodeId: run.rootNodeId,
          role: "user",
          text: "Work",
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
        },
      });
      assert.include(yield* refused({}), "ask you again here");
      assert.deepStrictEqual(yield* names, ["Hugo"]);
      yield* endTurn(main);
      yield* say(main);
      yield* made({});
    }),
  ),
);

it.effect("reads who answered a question from the question itself", () =>
  inTest(
    Effect.gen(function* () {
      yield* hugoAsked();
      const sql = yield* SqlClient.SqlClient;
      // Another bot, which the owner has just written to.
      const lila = yield* (yield* Spaces.Spaces).createBot({ name: "Lila" });
      const other = ThreadId.make("thread:other");
      yield* open(other, lila.id);
      yield* say(other);
      /** A turn that only an answer opened. */
      const answered = (from?: ThreadId | null) =>
        Effect.gen(function* () {
          const request = yield* ask(main);
          yield* endTurn(main);
          yield* answer(main, request, from);
          const run = yield* liveRun(main);
          assert.strictEqual(run.userMessageId, `${OWN_MESSAGE.answer}${request}`);
          return { request, run };
        });
      for (const from of [other, null]) {
        const { request, run } = yield* answered(from);
        const [row] = yield* sql<{ readonly at: string }>`
          SELECT json_extract(payload_json, '$.answeredFrom.at') AS at
          FROM orchestration_v2_projection_runtime_requests WHERE runtime_request_id = ${request}
        `;
        // As on a real clock; the two at the same time would prove nothing.
        assert.isBelow(Date.parse(row!.at), DateTime.toEpochMillis(run.requestedAt));
        assert.include(yield* refused({}), "did not write to you");
        yield* endTurn(main);
        yield* say(main);
      }
      const { request } = yield* answered();
      yield* made({});
      // A question that does not read, then one that is gone: who answered is not known.
      yield* sql`
        UPDATE orchestration_v2_projection_runtime_requests SET payload_json = '{}'
        WHERE runtime_request_id = ${request}
      `;
      yield* refused({ name: "Milo" });
      yield* sql`
        DELETE FROM orchestration_v2_projection_runtime_requests
        WHERE runtime_request_id = ${request}
      `;
      yield* refused({ name: "Milo" });
      assert.deepStrictEqual(yield* names, ["Hugo", "Lila", "Rosa"]);
    }),
  ),
);

it.effect("sends the owner to the main chat from a conversation an automation opened", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* hugoAsked();
      const opened = ThreadId.make("thread:scheduled");
      yield* open(opened, hugo.id, { createdBy: "agent", creationSource: "server" });
      yield* say(opened, SCHEDULED);
      yield* endTurn(opened);
      yield* say(opened);
      assert.include(yield* refused({}, opened), "main conversation");
      yield* made({});
    }),
  ),
);

it.effect("creates in the main chat, also when an automation was the first to write there", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* (yield* Spaces.Spaces).createBot({ name: "Hugo" });
      yield* set(hugo.id, { createsBots: true });
      yield* open(main, hugo.id);
      yield* (yield* Bots.Bots).setMainThread(hugo.id, main);
      yield* say(main, SCHEDULED);
      yield* refused({});
      yield* endTurn(main);
      yield* say(main);
      yield* made({});
    }),
  ),
);

it.effect("answers only the bot's own conversation", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* hugoAsked();
      const run = yield* liveRun(main);
      yield* dispatch({
        type: "delegated_task.request",
        ...AGENT,
        commandId: CommandId.make("delegate"),
        parentThreadId: main,
        parentRunId: run.id,
        parentNodeId: run.rootNodeId!,
        task: "Work",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      const { subagents } = yield* (yield* Orchestrator.OrchestratorV2).getThreadProjection(main);
      yield* refused({}, subagents[0]!.childThreadId!);
      // A skill on trial, and a conversation of no bot.
      const trial = { capabilities: new Set(["orchestration"] as const) };
      assert.include(String(yield* Effect.flip(call({}, main, trial))), "not found");
      const plan = ThreadId.make("thread:plan");
      yield* open(plan, hugo.id, { interactionMode: "plan" });
      yield* say(plan);
      assert.include(yield* refused({}, plan), "plan mode");
      assert.deepStrictEqual(yield* names, ["Hugo"]);
    }),
  ),
);

it.effect("leaves no trace of a bot whose files could not be written", () =>
  inTest(
    Effect.gen(function* () {
      const hugo = yield* hugoAsked();
      const sql = yield* SqlClient.SqlClient;
      // The last step before the bot is there fails.
      yield* (yield* Spaces.Spaces).create({
        name: "Four",
        color: "#3fb8a1",
        icon: null,
        addBots: [hugo.id],
      });
      yield* sql`
        CREATE TRIGGER broken BEFORE INSERT ON space_bots BEGIN SELECT RAISE(ABORT, 'full'); END
      `;
      assert.include(yield* refused({}), "Try once more");
      assert.deepStrictEqual(yield* names, ["Hugo"]);
      yield* sql`DROP TRIGGER broken`;
      const rosa = yield* made({});
      assert.isFalse(rosa.alreadyCreated);
      assert.strictEqual(rosa.createdBot.botId, "rosa");
      assert.deepStrictEqual(yield* names, ["Hugo", "Rosa"]);
    }),
  ),
);
