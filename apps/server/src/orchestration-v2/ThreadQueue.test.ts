import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  BotId,
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  type RunId,
  ThreadId,
  type ThreadPullRequestSnapshot,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadQueueHold,
} from "@yunoo/contracts";
import { makeProviderFailure } from "@yunoo/provider-core/server/failure";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as Bots from "../bots/Bots.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import { type CapturedTurn, makeCapturingCodexAdapter } from "./testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadQueue from "./ThreadQueue.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" };
const hugo = BotId.make("hugo");
const projectId = ProjectId.make("project:queue");
const opener = ThreadId.make("thread:opener");
const thread = (name: string) => ThreadId.make(`thread:${name}`);

/** What outlives the server: its database, the prompts the provider got, the workspaces begun. */
interface World {
  databasePath: string;
  readonly turns: Ref.Ref<ReadonlyArray<CapturedTurn>>;
  readonly prepared: Array<RunId>;
  limit: number | undefined;
  /** Whether the server goes on with the turns its restart cut. */
  continues: boolean;
  /** Keeps every turn open, as an agent at work does. */
  isBusy: boolean;
  /** Runs inside each preparation, before it ends. */
  whilePreparing: Effect.Effect<void>;
}

const makeWorld = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "thread-queue-" });
  return {
    databasePath: path.join(directory, "state.sqlite"),
    turns: yield* Ref.make<ReadonlyArray<CapturedTurn>>([]),
    prepared: [],
    limit: undefined,
    continues: false,
    isBusy: false,
    whilePreparing: Effect.void,
  } satisfies World as World;
});

/** One run of the server on the world's database. Closing it is a stop with nothing tidied up. */
const layerServer = (world: World, workspace: "ready" | "never-ready" | "refused" = "ready") => {
  const layerDatabase = SqlitePersistence.layerFromPath(world.databasePath).pipe(
    Layer.provide(NodeServices.layer),
  );
  const adapters = ProviderAdapterRegistry.layerFromAdapters([
    makeCapturingCodexAdapter(world.turns, {
      response: "Done.",
      modelSelection,
      ...(world.isBusy ? { holdTurn: Effect.never } : {}),
    }),
  ]);
  const layerLaunches = Layer.unwrap(
    Effect.map(ThreadManagementService.ThreadManagementService, (threads) =>
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({
        prepareRun: ({ commandId, threadId, runId }) =>
          Effect.gen(function* () {
            world.prepared.push(runId);
            yield* world.whilePreparing;
            if (workspace === "never-ready") return;
            yield* threads.dispatch(
              workspace === "ready"
                ? { type: "prepared-run.release", commandId, threadId, runId }
                : {
                    type: "prepared-run.fail",
                    commandId,
                    threadId,
                    runId,
                    failure: makeProviderFailure({
                      cause: "The base branch is gone.",
                      message: "The base branch is gone.",
                      class: "validation_error",
                      retryable: false,
                    }),
                  },
            );
          }).pipe(Effect.orDie),
      }),
    ),
  );
  return Layer.mergeAll(
    ThreadQueue.layer,
    ProviderRuntimeRecoveryService.layer.pipe(Layer.provide(IdAllocator.layer)),
  ).pipe(
    Layer.provideMerge(layerLaunches),
    Layer.provideMerge(ThreadManagementService.layer),
    Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(
      ServerSettings.layerTest({ continueThreadsAfterServerUpdate: world.continues }),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        ProjectionStore.layer.pipe(
          Layer.provide(NodeCrypto.layerDigest),
          Layer.provide(layerDatabase),
        ),
        ProviderReplayHarness.layerWithRegistry({ name: "thread-queue" }, adapters, {
          databaseLayer: layerDatabase,
          runEffectWorker: false,
          continueThreadsAfterServerUpdate: world.continues,
        }),
        Layer.mock(Bots.Bots)({
          events: Stream.never,
          get: (id) =>
            Effect.succeed({
              id,
              name: "Hugo",
              role: "Developer",
              picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
              projects: [],
              model: null,
              effort: null,
              permissions: "full-access",
              skills: [],
              mergesAlone: false,
              mainThreadId: ThreadId.make("bot-main:hugo:1"),
              ...(world.limit === undefined ? {} : { threadsAtOnce: world.limit }),
              createdAt: "2026-12-21T00:00:00.000Z",
              updatedAt: "2026-12-21T00:00:00.000Z",
              instructions: "",
              folder: "/home/user/.yunoo/bots/hugo",
            }),
        }),
      ),
    ),
    Layer.provide(SecureRandom.layerWebCrypto),
  );
};

let commands = 0;
const commandId = () => CommandId.make(`test:${(commands += 1)}`);
const dispatch = (
  command: Parameters<ThreadManagementService.ThreadManagementService["Service"]["dispatch"]>[0],
) => ThreadManagementService.ThreadManagementService.use((threads) => threads.dispatch(command));

type Create = Extract<OrchestrationV2Command, { readonly type: "thread.create" }>;
/** Opens a thread the way a bot's `create_threads` does. */
const create = (name: string, waitsFor: ReadonlyArray<string> = [], more: Partial<Create> = {}) =>
  dispatch({
    type: "thread.create",
    commandId: commandId(),
    threadId: thread(name),
    projectId,
    title: name,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    botId: hugo,
    spawnedBy: { threadId: opener },
    createdBy: "agent",
    creationSource: "mcp",
    initialMessage: {
      messageId: MessageId.make(`message:${name}`),
      text: `Do ${name}`,
      attachments: [],
      workspaceStrategy: { type: "worktree", baseRef: "main" },
    },
    queue: { waitsFor: waitsFor.map(thread) },
    ...more,
  });
const settle = (name: string) =>
  dispatch({ type: "thread.settle", commandId: commandId(), threadId: thread(name) });
const startNow = (name: string) =>
  dispatch({ type: "thread.queue.start", commandId: commandId(), threadId: thread(name) });

const advance = ThreadQueue.ThreadQueue.use((queue) => queue.advance);
const recordsOf = (name: string) =>
  ProjectionStore.ProjectionStoreV2.use((store) =>
    store.getThreadRecords(thread(name), ["runs", "messages"]),
  );
const holdOf = (name: string) =>
  Effect.map(recordsOf(name), (records) => records.thread.queue?.hold ?? null);
const runsOf = (name: string) =>
  Effect.map(recordsOf(name), ({ runs }) => runs.map((run) => run.status));

/** What the server does when it starts, up to the prompts it sends. */
const boot = Effect.gen(function* () {
  yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).recover;
  yield* advance;
  yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
});

/** The prompts the provider got, without the line that says an agent wrote them. */
const promptsOf = (world: World, name: string) =>
  Effect.map(Ref.get(world.turns), (turns) =>
    turns
      .filter((turn) => turn.threadId === thread(name))
      .map((turn) => turn.text.split("\n").at(-1)),
  );

/** Waits until the thread's first turn ended. */
const answered = (name: string) =>
  ThreadManagementService.ThreadManagementService.use((threads) =>
    threads.streamStoredEventsFrom({ threadId: thread(name), eventType: "run.updated" }).pipe(
      Stream.filter(
        ({ event }) => event.type === "run.updated" && event.payload.status === "completed",
      ),
      Stream.runHead,
    ),
  );

/** Ends the thread's turn without a provider, for tests about what the queue does next. */
const endTurn = (name: string, status: "completed" | "failed" = "completed") =>
  Effect.gen(function* () {
    const { runs } = yield* recordsOf(name);
    const run = runs.at(-1)!;
    const now = yield* DateTime.now;
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          id: EventId.make(`event:${run.id}:${status}`),
          type: "run.updated",
          threadId: thread(name),
          runId: run.id,
          occurredAt: now,
          payload: { ...run, status, completedAt: now },
        },
      ],
    });
  });

const pullRequest = { host: "github.com", repository: "owner/repository", number: 7 } as const;
const linkPullRequest = (name: string) =>
  dispatch({
    type: "thread.pull-request.link",
    commandId: commandId(),
    threadId: thread(name),
    ...pullRequest,
    url: "https://github.com/owner/repository/pull/7",
    source: "agent",
  });
const syncPullRequest = (name: string, state: ThreadPullRequestSnapshot["state"]) =>
  dispatch({
    type: "thread.pull-request-link.sync",
    commandId: commandId(),
    threadId: thread(name),
    ...pullRequest,
    snapshot: {
      state,
      title: "Ship it",
      headBranch: "feature",
      baseBranch: "main",
      isDraft: false,
      updatedAt: "2026-12-28T10:00:00.000Z",
      syncedAt: "2026-12-28T10:00:00.000Z",
      closedAt: state === "open" ? null : "2026-12-28T10:00:00.000Z",
      mergedAt: state === "merged" ? "2026-12-28T10:00:00.000Z" : null,
    },
    stack: null,
  });

/** Runs one server on a new world. */
const onServer = <A, E, R>(body: (world: World) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    yield* body(world).pipe(Effect.provide(layerServer(world)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("keeps a new thread without a run until its turn, then sends its prompt once", () =>
  onServer((world) =>
    Effect.gen(function* () {
      yield* create("first");
      yield* create("second", ["first"]);
      assert.deepEqual(yield* runsOf("first"), []);
      yield* boot;
      assert.deepEqual(yield* promptsOf(world, "first"), ["Do first"]);
      yield* answered("first");
      // The end of a turn does not finish a thread.
      assert.deepEqual(yield* runsOf("first"), ["completed"]);
      yield* advance;
      assert.deepEqual(yield* holdOf("second"), { type: "threads", threadIds: [thread("first")] });

      yield* settle("first");
      yield* boot;
      // Recovery would take a turn still being recorded for one that the restart cut.
      yield* answered("second");
      yield* boot;
      assert.deepEqual(yield* promptsOf(world, "second"), ["Do second"]);
      const { messages } = yield* recordsOf("second");
      assert.deepEqual(
        messages.filter((message) => message.role === "user").map((message) => message.text),
        ["Do second"],
      );
    }),
  ),
);

it.effect("starts three threads of a bot at once, in the order they were created", () =>
  onServer((world) =>
    Effect.gen(function* () {
      const names = ["a", "b", "c", "d", "e", "f"];
      yield* Effect.forEach(names, (name) => create(name));
      // A person's thread takes no place and waits for none.
      yield* create("person", [], {
        botId: undefined,
        spawnedBy: undefined,
        queue: undefined,
        createdBy: "user",
        creationSource: "web",
      });
      const started = Effect.filter(names, (name) =>
        Effect.map(runsOf(name), (runs) => runs.length > 0),
      );
      yield* advance;
      assert.deepEqual(yield* started, ["a", "b", "c"]);
      assert.deepEqual(yield* holdOf("d"), { type: "place" });

      yield* endTurn("b");
      yield* advance;
      assert.deepEqual(yield* started, ["a", "b", "c", "d"]);
      // One that failed gives its place back too.
      yield* endTurn("a", "failed");
      yield* advance;
      assert.deepEqual(yield* started, ["a", "b", "c", "d", "e"]);

      world.limit = 4;
      yield* advance;
      assert.deepEqual(yield* started, names);
    }),
  ),
);

it.effect("says why a thread stays when what it waits for will not finish", () =>
  onServer(() =>
    Effect.gen(function* () {
      const blocked = (name: string, reason: "failed" | "deleted" | "pull_request_closed") =>
        ({
          type: "blocked",
          blockers: [{ threadId: thread(name), reason }],
        }) satisfies OrchestrationV2ThreadQueueHold;
      yield* create("failing");
      yield* create("after-failing", ["failing"]);
      yield* create("gone");
      yield* create("after-gone", ["gone"]);
      yield* create("closed");
      yield* create("after-closed", ["closed"]);
      yield* linkPullRequest("closed");
      yield* advance;
      yield* endTurn("failing", "failed");
      yield* dispatch({
        type: "thread.delete",
        commandId: commandId(),
        threadId: thread("gone"),
      });
      yield* syncPullRequest("closed", "closed");
      yield* advance;
      assert.deepEqual(yield* holdOf("after-failing"), blocked("failing", "failed"));
      assert.deepEqual(yield* holdOf("after-gone"), blocked("gone", "deleted"));
      assert.deepEqual(yield* holdOf("after-closed"), blocked("closed", "pull_request_closed"));

      // The reason goes away with its cause.
      yield* settle("failing");
      yield* advance;
      assert.deepEqual(yield* runsOf("after-failing"), ["starting"]);
    }),
  ),
);

it.effect("starts the next thread once when all it waits for finish at the same time", () =>
  onServer(() =>
    Effect.gen(function* () {
      yield* create("left");
      yield* create("right");
      yield* create("next", ["left", "right"]);
      const queue = yield* ThreadQueue.ThreadQueue;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      yield* queue.start();
      yield* Effect.all([settle("left"), settle("right"), queue.advance, queue.advance], {
        concurrency: "unbounded",
      });
      yield* threads
        .streamStoredEventsFrom({ threadId: thread("next"), eventType: "run.created" })
        .pipe(Stream.runHead);
      yield* queue.advance;
      assert.lengthOf(yield* runsOf("next"), 1);
    }).pipe(Effect.scoped),
  ),
);

it.effect("starts once when a person starts the thread while the queue does", () =>
  onServer((world) =>
    Effect.gen(function* () {
      world.limit = 20;
      const names = Array.from({ length: 8 }, (_, index) => `race-${index}`);
      yield* Effect.forEach(names, (name) => create(name));
      yield* Effect.all([advance, ...names.toReversed().map(startNow), advance], {
        concurrency: "unbounded",
      });
      yield* advance;
      for (const name of names) assert.lengthOf(yield* runsOf(name), 1, name);
      assert.lengthOf(world.prepared, names.length);
      assert.lengthOf(new Set(world.prepared), names.length);
    }),
  ),
);

it.effect("never starts a thread that was removed or deleted while it waited", () =>
  onServer(() =>
    Effect.gen(function* () {
      yield* create("removed");
      yield* create("deleted");
      yield* Effect.all(
        [
          dispatch({
            type: "thread.queue.remove",
            commandId: commandId(),
            threadId: thread("removed"),
          }),
          dispatch({ type: "thread.delete", commandId: commandId(), threadId: thread("deleted") }),
        ],
        { concurrency: "unbounded" },
      );
      yield* advance;
      assert.deepEqual(yield* runsOf("removed"), []);
      assert.deepEqual(yield* holdOf("removed"), { type: "removed" });
      assert.deepEqual(yield* runsOf("deleted"), []);
      // The prompt is kept: a person can still start it.
      yield* startNow("removed");
      assert.deepEqual(yield* runsOf("removed"), ["preparing"]);
      const late = yield* dispatch({
        type: "thread.queue.remove",
        commandId: commandId(),
        threadId: thread("removed"),
      }).pipe(Effect.flip);
      assert.include(String(late.cause), "it started");
    }),
  ),
);

const stop = (name: string) =>
  dispatch({ type: "thread.stop", commandId: commandId(), threadId: thread(name) });

it.effect("starts none of the threads that were stopped while they waited", () =>
  onServer((world) =>
    Effect.gen(function* () {
      const names = ["a", "b", "c", "d", "e"];
      yield* Effect.forEach(names, (name) => create(name));
      yield* boot;
      // Each of the first three gives its place back before the waiting ones are stopped.
      yield* Effect.forEach(names, stop);
      yield* boot;
      for (const name of ["d", "e"]) {
        assert.deepEqual(yield* runsOf(name), [], name);
        assert.deepEqual(yield* holdOf(name), { type: "removed" }, name);
        assert.deepEqual(yield* promptsOf(world, name), [], name);
      }
      // The prompt is kept: a person can still start it.
      yield* startNow("d");
      yield* boot;
      assert.deepEqual(yield* promptsOf(world, "d"), ["Do d"]);
    }),
  ),
);

it.effect("stops every thread, waiting or started, while the queue moves", () =>
  onServer((world) =>
    Effect.gen(function* () {
      const names = ["a", "b", "c", "d", "e"];
      yield* Effect.forEach(names, (name) => create(name));
      yield* Effect.all([advance, ...names.map(stop), advance], { concurrency: "unbounded" });
      yield* boot;
      for (const name of names) {
        const runs = yield* runsOf(name);
        if (runs.length === 0) assert.deepEqual(yield* holdOf(name), { type: "removed" }, name);
        else assert.deepEqual(runs, ["interrupted"], name);
        assert.deepEqual(yield* promptsOf(world, name), [], name);
      }
    }),
  ),
);

it.effect("says that an interrupted or force stopped thread left the queue", () =>
  onServer(() =>
    Effect.gen(function* () {
      const threads = yield* ThreadManagementService.ThreadManagementService;
      yield* create("first");
      yield* create("second", ["first"]);
      yield* create("third", ["first"]);
      const request = { projectId, commandId: commandId(), threadId: thread("second") };
      // The same request again gets the same answer.
      for (const input of [request, request, { ...request, commandId: commandId() }]) {
        assert.equal((yield* threads.interruptThread(input)).type, "removed_from_queue");
      }
      yield* threads.forceStopThread({ threadId: thread("third") });
      yield* settle("first");
      yield* advance;
      for (const name of ["second", "third"]) {
        assert.deepEqual(yield* runsOf(name), [], name);
        assert.deepEqual(yield* holdOf(name), { type: "removed" }, name);
      }
    }),
  ),
);

it.effect("does not settle a thread by itself while a queued one waits for it", () =>
  onServer(() =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const candidates = Effect.map(store.getSettlementCandidates(), (rows) =>
        rows.map((row) => row.id),
      );
      const autoSettle = (name: string) =>
        Effect.flatMap(store.getThread(thread(name)), ({ updatedAt }) =>
          dispatch({
            type: "thread.auto-settle",
            commandId: commandId(),
            threadId: thread(name),
            snapshotAt: updatedAt,
          }),
        );
      yield* create("failing");
      yield* create("done");
      yield* create("after-failing", ["failing"]);
      yield* create("after-done", ["done"]);
      yield* advance;
      yield* endTurn("failing", "failed");
      yield* endTurn("done");
      assert.deepEqual(yield* candidates, []);
      // A thread can start to wait after the sweep read its candidates.
      for (const name of ["failing", "done"]) {
        const refused = yield* autoSettle(name).pipe(Effect.flip);
        assert.include(String(refused.cause), "waits for it");
      }
      yield* advance;
      assert.deepEqual(yield* runsOf("after-failing"), []);
      assert.deepEqual(yield* runsOf("after-done"), []);

      // Settled by hand, it counts as finished.
      yield* settle("failing");
      yield* advance;
      assert.lengthOf(yield* runsOf("after-failing"), 1);
      // One removed from the queue waits for nothing.
      yield* stop("after-done");
      assert.deepEqual(yield* candidates, [thread("done")]);
      yield* autoSettle("done");
      yield* advance;
      assert.deepEqual(yield* runsOf("after-done"), []);
    }),
  ),
);

it.effect("finishes a preparation it began when it is interrupted", () =>
  onServer((world) =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      world.whilePreparing = Effect.andThen(
        Deferred.succeed(entered, undefined),
        Deferred.await(gate),
      );
      yield* create("cut");
      const pass = yield* Effect.forkChild(advance);
      yield* Deferred.await(entered);
      const interruption = yield* Effect.forkChild(Fiber.interrupt(pass), {
        startImmediately: true,
      });
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(interruption);
      yield* advance;
      assert.deepEqual(yield* runsOf("cut"), ["starting"]);
      assert.lengthOf(world.prepared, 1);
    }),
  ),
);

it.effect("refuses a loop with the names of its threads", () =>
  onServer(() =>
    Effect.gen(function* () {
      yield* create("one");
      yield* create("two", ["one"]);
      yield* create("three", ["two"]);
      const wait = (name: string, waitsFor: string) =>
        dispatch({
          type: "thread.queue.update",
          commandId: commandId(),
          threadId: thread(name),
          waitsFor: [thread(waitsFor)],
        });
      const refused = yield* wait("one", "three").pipe(Effect.flip);
      assert.include(String(refused.cause), "“one” → “three” → “two” → “one”");
      // Two edits at once that would close a loop together: one of them is refused.
      yield* create("east");
      yield* create("west");
      const edits = yield* Effect.all(
        [Effect.result(wait("east", "west")), Effect.result(wait("west", "east"))],
        { concurrency: "unbounded" },
      );
      assert.lengthOf(
        edits.filter((edit) => edit._tag === "Failure"),
        1,
      );
    }),
  ),
);

it.effect("does not prepare a workspace again after it failed", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    yield* Effect.gen(function* () {
      yield* create("broken");
      yield* create("next", ["broken"]);
      yield* advance;
      yield* advance;
      assert.lengthOf(world.prepared, 1);
      assert.deepEqual(yield* runsOf("broken"), ["failed"]);
      assert.deepEqual(yield* holdOf("next"), {
        type: "blocked",
        blockers: [{ threadId: thread("broken"), reason: "failed" }],
      });
    }).pipe(Effect.provide(layerServer(world, "refused")));
    yield* boot.pipe(Effect.provide(layerServer(world)));
    assert.lengthOf(world.prepared, 1);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Each step ends with the server gone. `clean` is a stop it had the time to prepare.
const steps = {
  "before the start": Effect.void,
  "after the start is recorded": Effect.suspend(() =>
    dispatch({
      type: "thread.queue.advance",
      commandId: commandId(),
      threadId: thread("cut"),
      waitsFor: [],
      hold: null,
    }),
  ),
  "while the workspace is prepared": advance,
  "before the prompt is sent": advance,
} as const;
it.effect.each(
  (Object.keys(steps) as ReadonlyArray<keyof typeof steps>).flatMap((step) =>
    [false, true].map((clean) => ({ step, clean })),
  ),
)("sends the prompt once after a stop $step (clean: $clean)", ({ step, clean }) =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    yield* Effect.gen(function* () {
      yield* create("cut");
      yield* steps[step];
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      if (clean) yield* recovery.reconcile("shutdown");
    }).pipe(
      Effect.provide(
        layerServer(world, step === "while the workspace is prepared" ? "never-ready" : "ready"),
      ),
    );
    assert.deepEqual(yield* promptsOf(world, "cut"), []);
    yield* Effect.gen(function* () {
      yield* boot;
      assert.deepEqual(yield* promptsOf(world, "cut"), ["Do cut"]);
      yield* answered("cut");
    }).pipe(Effect.provide(layerServer(world)));
    yield* Effect.gen(function* () {
      yield* boot;
      assert.deepEqual(yield* runsOf("cut"), ["completed"]);
    }).pipe(Effect.provide(layerServer(world)));
    assert.deepEqual(yield* promptsOf(world, "cut"), ["Do cut"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("gives up on a workspace whose preparation keeps stopping the server", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    yield* create("cut").pipe(Effect.provide(layerServer(world)));
    for (let start = 0; start < 5; start += 1) {
      yield* boot.pipe(Effect.provide(layerServer(world, "never-ready")));
    }
    assert.lengthOf(world.prepared, 3);
    assert.deepEqual(yield* runsOf("cut").pipe(Effect.provide(layerServer(world))), ["failed"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("starts what a merge made ready while the server was off", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    yield* Effect.gen(function* () {
      yield* create("merged");
      yield* create("next", ["merged"]);
      yield* linkPullRequest("merged");
      yield* syncPullRequest("merged", "open");
      // Closing the thread is not enough while its pull request is open.
      yield* settle("merged");
      yield* boot;
      assert.deepEqual(yield* runsOf("next"), []);
    }).pipe(Effect.provide(layerServer(world)));
    yield* Effect.gen(function* () {
      const queue = yield* ThreadQueue.ThreadQueue;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const started = yield* Deferred.make<void>();
      yield* threads
        .streamStoredEventsFrom({ threadId: thread("next"), eventType: "run.created" })
        .pipe(
          Stream.runHead,
          Effect.andThen(Deferred.succeed(started, undefined)),
          Effect.forkScoped,
        );
      yield* queue.start();
      yield* syncPullRequest("merged", "merged");
      yield* Deferred.await(started);
      assert.lengthOf(yield* runsOf("next"), 1);
    }).pipe(Effect.scoped, Effect.provide(layerServer(world)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("waits for a queued thread until its first answer", () =>
  onServer((world) =>
    Effect.gen(function* () {
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const wait = (name: string) =>
        threads.waitForThread({ projectId, threadId: thread(name), timeoutMs: 60_000 });
      yield* create("first");
      yield* create("second", ["first"]);
      const waiting = yield* Effect.forkChild(wait("second"), { startImmediately: true });
      yield* settle("first");
      yield* boot;
      const answered = yield* Fiber.join(waiting);
      assert.equal(answered.run?.status, "completed");
      assert.deepEqual(yield* promptsOf(world, "second"), ["Do second"]);
      // One that nothing will start is not waited for.
      yield* create("removed", ["first"]);
      yield* dispatch({
        type: "thread.queue.remove",
        commandId: commandId(),
        threadId: thread("removed"),
      });
      assert.deepInclude(yield* wait("removed"), { run: null, timedOut: false });
    }),
  ),
);

it.effect("does not give a side chat the place and the prompt of the thread it is about", () =>
  onServer(() =>
    Effect.gen(function* () {
      yield* create("first");
      yield* create("waiting", ["first"]);
      yield* dispatch({
        type: "thread.fork",
        commandId: commandId(),
        sourceThreadId: thread("waiting"),
        targetThreadId: thread("aside"),
        sourcePoint: { type: "latest_stable" },
        sideChat: true,
        createdBy: "user",
        creationSource: "web",
      });
      yield* settle("first");
      yield* advance;
      assert.lengthOf(yield* runsOf("waiting"), 1);
      assert.deepEqual(yield* runsOf("aside"), []);
      assert.isNull(yield* holdOf("aside"));
    }),
  ),
);

it.effect("accepts no message for a thread that has not started, and keeps its prompt", () =>
  onServer(() =>
    Effect.gen(function* () {
      yield* create("other");
      yield* create("waiting", ["other"]);
      const refused = yield* dispatch({
        type: "message.dispatch",
        commandId: commandId(),
        threadId: thread("waiting"),
        messageId: MessageId.make("message:early"),
        text: "Hurry",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      }).pipe(Effect.flip);
      assert.include(String(refused.cause), "has not started yet");
      // What cleans up empty threads must not take the prompt with it.
      yield* dispatch({
        type: "thread.delete",
        commandId: commandId(),
        threadId: thread("waiting"),
        onlyIfUnused: true,
      });
      assert.isNull((yield* recordsOf("waiting")).thread.deletedAt);
    }),
  ),
);

it.effect("wakes no agent and moves no thread when a person reacts to a message", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    const react = (name: string, messageId: MessageId) =>
      dispatch({
        type: "message.reaction.set",
        commandId: commandId(),
        threadId: thread(name),
        messageId,
        kind: "thumbs_up",
        reacted: true,
      });
    const reactionsOf = (name: string) =>
      Effect.map(recordsOf(name), ({ messages }) =>
        messages.flatMap((message) => (message.reactions ?? []).map(({ kind }) => kind)),
      );
    // The idle thread ends its turn on a first server; the next one keeps its agents at work.
    yield* Effect.gen(function* () {
      yield* create("idle");
      yield* boot;
      yield* answered("idle");
    }).pipe(Effect.provide(layerServer(world)));
    world.isBusy = true;
    yield* Effect.gen(function* () {
      yield* create("busy");
      yield* create("waiting", ["busy"]);
      yield* boot;
      const followUp = MessageId.make("message:follow-up");
      yield* dispatch({
        type: "message.dispatch",
        commandId: commandId(),
        threadId: thread("busy"),
        messageId: followUp,
        text: "Then this",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      assert.deepEqual(yield* runsOf("idle"), ["completed"]);
      assert.deepEqual(yield* runsOf("busy"), ["running", "queued"]);
      assert.deepEqual(yield* runsOf("waiting"), []);

      const everything = ProjectionStore.ProjectionStoreV2.use((store) =>
        Effect.all({
          shells: Effect.forEach(["idle", "busy", "waiting"], (name) =>
            store.getThreadShell(thread(name)),
          ),
          runs: Effect.forEach(["idle", "busy", "waiting"], (name) =>
            Effect.map(recordsOf(name), ({ runs, thread: { updatedAt, queue } }) => ({
              runs,
              updatedAt,
              queue,
            })),
          ),
          prompts: Ref.get(world.turns),
        }),
      );
      const before = yield* everything;
      yield* react("idle", MessageId.make("message:idle"));
      yield* react("busy", MessageId.make("message:busy"));
      yield* react("busy", followUp);
      // Its prompt is a message only once the thread starts.
      const refused = yield* react("waiting", MessageId.make("message:waiting")).pipe(Effect.flip);
      assert.include(String(refused.cause), "has no message");
      yield* advance;
      yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();

      assert.deepEqual(yield* reactionsOf("idle"), ["thumbs_up"]);
      assert.deepEqual(yield* reactionsOf("busy"), ["thumbs_up", "thumbs_up"]);
      assert.deepEqual(yield* everything, before);
    }).pipe(Effect.provide(layerServer(world)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const names = ["a", "b", "c", "d", "e"];
const startedOf = Effect.filter(names, (name) =>
  Effect.map(runsOf(name), (runs) => runs.length > 0),
);
/** Three threads at work and two that wait, then the server stops. */
const cutAtWork = (world: World, clean: boolean) =>
  Effect.gen(function* () {
    yield* Effect.forEach(names, (name) => create(name));
    yield* boot;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    yield* Effect.forEach(["a", "b", "c"], (name) =>
      threads
        .streamStoredEventsFrom({ threadId: thread(name), eventType: "provider-turn.updated" })
        .pipe(Stream.runHead),
    );
    for (const name of ["a", "b", "c"]) assert.deepEqual(yield* runsOf(name), ["running"], name);
    assert.deepEqual(yield* startedOf, ["a", "b", "c"]);
    if (!clean) {
      // Closing the layers still ends the sessions. A killed server leaves the files as they are now.
      const fs = yield* FileSystem.FileSystem;
      const killed = `${world.databasePath}.killed`;
      yield* fs.copyFile(world.databasePath, killed);
      yield* fs.copyFile(`${world.databasePath}-wal`, `${killed}-wal`);
      return killed;
    }
    const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
    yield* recovery.prepareForShutdown;
    yield* recovery.reconcile("shutdown");
    return world.databasePath;
  }).pipe(
    Effect.provide(layerServer(world)),
    Effect.map((databasePath) => {
      world.databasePath = databasePath;
    }),
  );

it.effect.each([{ clean: false }, { clean: true }])(
  "keeps the places of threads that go on after a restart (clean: $clean)",
  ({ clean }) =>
    Effect.gen(function* () {
      const world = yield* makeWorld;
      world.isBusy = true;
      world.continues = true;
      yield* cutAtWork(world, clean);
      yield* Effect.gen(function* () {
        // The queue looks before the cut turns are taken up again, then after.
        yield* boot;
        yield* advance;
        assert.deepEqual(yield* startedOf, ["a", "b", "c"]);
        for (const name of ["a", "b", "c"]) {
          assert.lengthOf(yield* promptsOf(world, name), 2, name);
        }
        assert.deepEqual(yield* holdOf("d"), { type: "place" });
        yield* endTurn("b");
        yield* advance;
        assert.deepEqual(yield* startedOf, ["a", "b", "c", "d"]);
        yield* endTurn("a");
        yield* boot;
        assert.deepEqual(yield* startedOf, names);
        assert.deepEqual(yield* promptsOf(world, "d"), ["Do d"]);
        assert.deepEqual(yield* promptsOf(world, "e"), ["Do e"]);
      }).pipe(Effect.provide(layerServer(world)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each([{ clean: false }, { clean: true }])(
  "gives away the places of threads a restart ended for good (clean: $clean)",
  ({ clean }) =>
    Effect.gen(function* () {
      const world = yield* makeWorld;
      world.isBusy = true;
      yield* cutAtWork(world, clean);
      yield* Effect.gen(function* () {
        yield* boot;
        assert.deepEqual(yield* startedOf, names);
        for (const name of names) {
          assert.deepEqual(yield* promptsOf(world, name), [`Do ${name}`], name);
        }
      }).pipe(Effect.provide(layerServer(world)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each([{ clean: false }, { clean: true }])(
  "starts the next threads by itself when the cut ones do not go on (clean: $clean)",
  ({ clean }) =>
    Effect.gen(function* () {
      const world = yield* makeWorld;
      world.isBusy = true;
      world.continues = true;
      yield* cutAtWork(world, clean);
      yield* Effect.gen(function* () {
        const queue = yield* ThreadQueue.ThreadQueue;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        yield* recovery.recover;
        // Snoozed threads are not taken up again, and no event says so: nothing else wakes the queue.
        const snoozedUntil = DateTime.formatIso(DateTime.add(yield* DateTime.now, { days: 1 }));
        for (const name of ["a", "b", "c"]) {
          yield* dispatch({
            type: "thread.snooze",
            commandId: commandId(),
            threadId: thread(name),
            snoozedUntil,
          });
        }
        yield* queue.start();
        yield* queue.advance;
        assert.deepEqual(yield* startedOf, ["a", "b", "c"]);
        yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
        for (const name of ["d", "e"]) {
          yield* threads
            .streamStoredEventsFrom({ threadId: thread(name), eventType: "run.created" })
            .pipe(Stream.runHead);
        }
        for (const name of ["a", "b", "c"]) assert.lengthOf(yield* promptsOf(world, name), 1, name);
        for (const name of ["d", "e"]) assert.lengthOf(yield* runsOf(name), 1, name);
      }).pipe(Effect.scoped, Effect.provide(layerServer(world)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
