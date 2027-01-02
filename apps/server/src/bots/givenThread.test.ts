import { assert, it } from "@effect/vitest";
import {
  BotId,
  CommandId,
  EventId,
  MessageId,
  type OrchestrationV2Command,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  THREAD_GIVEN_SUMMARY,
  ThreadId,
} from "@yunoo/contracts";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { ClaudeProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { GIVEN_THREAD_PROMPT, startGivenThread } from "./givenThread.ts";

const claude = ProviderInstanceId.make("claude");
const modelSelection = { instanceId: claude, model: "claude-haiku-4-5" };
const hugo = BotId.make("hugo");
const lea = BotId.make("lea");
const threadId = ThreadId.make("thread:given");

const adapter = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  getCapabilities: () => Effect.succeed(ClaudeProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed to start a turn"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

const ready: ServerProvider = {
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

const layerEngine = ProviderReplayHarness.layerWithRegistry(
  { name: "given-thread" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
);
type Dispatched = ReturnType<typeof dispatch>;

// The orchestrator's own reads and writes, as ThreadManagementService passes them on.
/** `before` lands once the server decided to start the bot, just ahead of its message. */
const layerThreads = (before?: Dispatched) =>
  Layer.unwrap(
    Effect.map(Orchestrator.OrchestratorV2, (orchestrator) => {
      const first =
        before === undefined
          ? Effect.void
          : before.pipe(Effect.provideService(Orchestrator.OrchestratorV2, orchestrator));
      return Layer.mock(ThreadManagementService.ThreadManagementService)({
        dispatch: (command) =>
          first.pipe(Effect.orDie, Effect.andThen(orchestrator.dispatch(command))),
        getThreadRecords: orchestrator.getThreadRecords,
      });
    }),
  );
const layerTest = (provider: ServerProvider = ready, before?: Dispatched) =>
  Layer.mergeAll(
    layerThreads(before),
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([provider]) }),
  ).pipe(Layer.provideMerge(layerEngine));

const dispatch = (command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0]) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) => orchestrator.dispatch(command));

const projection = Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
  orchestrator.getThreadProjection(threadId),
);

const say = (id: string) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(id),
      threadId,
      messageId: MessageId.make(`message:${id}`),
      text: "Fix the login page",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    }),
  );

/** A thread without a bot, whose only turn is over unless it is `empty`. */
const setup = Effect.fn(function* (empty = false) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create"),
    threadId,
    projectId: ProjectId.make("project:given"),
    title: "Login page",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  if (empty) return;
  yield* say("first");
  const run = (yield* projection).runs[0]!;
  const now = yield* DateTime.now;
  yield* (yield* EventSink.EventSinkV2).write({
    events: [
      {
        id: EventId.make("event:first:completed"),
        type: "run.updated",
        threadId,
        runId: run.id,
        occurredAt: now,
        payload: { ...run, status: "completed", startedAt: now, completedAt: now },
      },
    ],
  });
});

type Give = Extract<OrchestrationV2Command, { readonly type: "thread.bot.set" }>;

/** What the server does with a bot picked in the thread's menu, or elsewhere without `start`. */
const give = Effect.fn(function* (id: string, botId: BotId | null, start?: false) {
  const command: Give = {
    type: "thread.bot.set",
    commandId: CommandId.make(id),
    threadId,
    botId,
    ...(start === false ? {} : { start: true }),
  };
  yield* dispatch(command);
  return yield* startGivenThread(command).pipe(Effect.forkChild);
});

const archive = dispatch({
  type: "thread.archive",
  commandId: CommandId.make("archive"),
  threadId,
});

const settle = (...given: ReadonlyArray<Effect.Success<ReturnType<typeof give>>>) =>
  TestClock.adjust("2 seconds").pipe(Effect.andThen(Fiber.joinAll(given)));

const wakes = Effect.map(projection, ({ messages }) =>
  messages.filter((message) => message.notification?.summary === THREAD_GIVEN_SUMMARY),
);

it.effect("starts the bot once, with a message that is not the person's", () =>
  Effect.gen(function* () {
    yield* setup();
    const given = yield* give("give", hugo);
    assert.lengthOf(yield* wakes, 0);
    // The command is sent again after a lost connection.
    const again = yield* give("give", hugo);
    yield* settle(given, again);
    const [wake, ...others] = yield* wakes;
    assert.lengthOf(others, 0);
    assert.deepInclude(wake, {
      text: GIVEN_THREAD_PROMPT,
      createdBy: "agent",
      creationSource: "server",
    });
    const { runs } = yield* projection;
    assert.lengthOf(runs, 2);
    assert.equal(runs[1]?.userMessageId, wake?.id);
  }).pipe(Effect.provide(layerTest())),
);

it.effect("starts only the last of two bots picked in a row", () =>
  Effect.gen(function* () {
    yield* setup();
    const first = yield* give("give-hugo", hugo);
    const last = yield* give("give-lea", lea);
    yield* settle(first, last);
    assert.deepEqual(
      (yield* wakes).map(({ id }) => String(id)),
      ["message:thread-given:give-lea"],
    );
    assert.equal((yield* projection).thread.botId, lea);
  }).pipe(Effect.provide(layerTest())),
);

it.effect.each<{
  readonly what: string;
  readonly empty?: true;
  readonly provider?: ServerProvider;
  readonly from?: "composer";
  readonly since?: ReturnType<typeof give> | Dispatched;
}>([
  { what: "the bot was picked in the composer, or by an older client", from: "composer" },
  { what: "the thread has no message", empty: true },
  {
    what: "the bot's provider is signed out",
    provider: { ...ready, auth: { status: "unauthenticated" } },
  },
  { what: "the bot's provider is off", provider: { ...ready, enabled: false } },
  { what: "the person wrote since", since: say("since") },
  { what: "the person took the bot off since", since: give("no-bot", null) },
  {
    what: "another bot was picked in the composer since",
    since: give("composer", lea, false),
  },
  { what: "the thread was archived since", since: archive },
])("starts nothing when $what", ({ empty, provider, from, since }) =>
  Effect.gen(function* () {
    yield* setup(empty);
    const given = yield* give("give", hugo, from === undefined ? undefined : false);
    if (since !== undefined) yield* since;
    yield* settle(given);
    assert.lengthOf(yield* wakes, 0);
  }).pipe(Effect.provide(layerTest(provider))),
);

it.effect.each<{ readonly what: string; readonly before: Dispatched; readonly runs: number }>([
  { what: "the person writes", before: say("same-moment"), runs: 2 },
  { what: "the person archives the thread", before: archive, runs: 1 },
])("starts nothing when $what at the very moment it would", ({ before, runs }) =>
  Effect.gen(function* () {
    yield* setup();
    yield* settle(yield* give("give", hugo));
    assert.lengthOf(yield* wakes, 0);
    assert.lengthOf((yield* projection).runs, runs);
  }).pipe(Effect.provide(layerTest(ready, before))),
);

it.effect("counts the bot's turn from its own start, not from the person's last message", () =>
  Effect.gen(function* () {
    yield* setup();
    yield* TestClock.adjust("2 days");
    yield* settle(yield* give("give", hugo));
    const { runs } = yield* projection;
    assert.lengthOf(runs, 2);
    assert.isUndefined(runs[1]?.workStartedAt);
  }).pipe(Effect.provide(layerTest())),
);
