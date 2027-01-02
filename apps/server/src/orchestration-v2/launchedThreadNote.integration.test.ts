import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  BotId,
  CommandId,
  MessageId,
  type OrchestrationV2Command,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@yunoo/contracts";
import * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import type { CapturedTurn } from "./testkit/CapturingCodexAdapter.ts";
import { layerServer } from "./testkit/KilledServer.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" };
const main = ThreadId.make("bot-main:hugo:1");
const child = ThreadId.make("thread:child");
const hugo = BotId.make("hugo");

type Dispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;

const dispatch = (command: OrchestrationV2Command) =>
  Orchestrator.OrchestratorV2.use((orchestrator) => orchestrator.dispatch(command));

const createThread = (threadId: ThreadId, title: string, spawnedBy?: ThreadId) =>
  dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${threadId}`),
    threadId,
    projectId: ProjectId.make("project:bots"),
    title,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    botId: hugo,
    ...(spawnedBy === undefined ? {} : { spawnedBy: { threadId: spawnedBy } }),
    createdBy: spawnedBy === undefined ? "user" : "agent",
    creationSource: spawnedBy === undefined ? "server" : "mcp",
  });

const send = (threadId: ThreadId, id: string, text: string, from: Partial<Dispatch> = {}) =>
  dispatch({
    type: "message.dispatch",
    createdBy: "user",
    creationSource: "web",
    commandId: CommandId.make(`send:${id}`),
    threadId,
    messageId: MessageId.make(`message:${id}`),
    text,
    attachments: [],
    dispatchMode: { type: "queue_after_active" },
    ...from,
  });

const runOf = (threadId: ThreadId, id: string) =>
  Effect.map(
    Orchestrator.OrchestratorV2.use((orchestrator) => orchestrator.getThreadProjection(threadId)),
    ({ messages }) =>
      messages.find((message) => message.id === `message:${id}`)?.runId ?? RunId.make("none"),
  );

/** Waits until the run that holds a message has the status. */
const until = (threadId: ThreadId, id: string, status: "running" | "completed" | "interrupted") =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const runId = yield* runOf(threadId, id);
    yield* orchestrator
      .streamStoredEventsFrom({
        threadId,
        eventType: status === "running" ? "provider-turn.updated" : "run.updated",
      })
      .pipe(
        Stream.filter(({ event }) =>
          event.type === "run.updated"
            ? event.payload.id === runId && event.payload.status === status
            : event.type === "provider-turn.updated" &&
              event.runId === runId &&
              event.payload.status === status,
        ),
        Stream.runHead,
      );
  });

/** Sends a message and waits for the answer to it. */
const ask = (threadId: ThreadId, id: string, text: string, from?: Partial<Dispatch>) =>
  send(threadId, id, text, from).pipe(Effect.andThen(until(threadId, id, "completed")));

/** Starts one server on the world's database, as at a restart, with its worker. */
const onServer = <A, E, R>(
  world: Parameters<typeof layerServer>[0],
  body: Effect.Effect<A, E, R>,
) =>
  ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService.use(
    (recovery) => recovery.recover,
  ).pipe(
    Effect.andThen(Effect.forkScoped(EffectWorker.runDaemon)),
    Effect.andThen(body),
    Effect.scoped,
    Effect.provide(layerServer(world)),
  );

const makeWorld = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "launched-thread-note-" });
  return {
    databasePath: path.join(directory, "state.sqlite"),
    modelSelection,
    turns: yield* Ref.make<ReadonlyArray<CapturedTurn>>([]),
  };
});

/** What the main chat's agent was given last. */
const lastGiven = (world: { readonly turns: Ref.Ref<ReadonlyArray<CapturedTurn>> }) =>
  Effect.map(
    Ref.get(world.turns),
    (turns) => turns.findLast((turn) => turn.threadId === main)?.text ?? "",
  );

const startWork = Effect.gen(function* () {
  yield* createThread(main, "Hugo");
  yield* ask(main, "start", "Build it");
  yield* createThread(child, 'Header "v2"', main);
  yield* ask(child, "task", "Build the header", {
    createdBy: "agent",
    creationSource: "mcp",
    senderThreadId: main,
  });
});

it.live("tells a bot's main chat once what the user wrote in its threads, without waking it", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    yield* onServer(
      world,
      Effect.gen(function* () {
        yield* startWork;
        yield* ask(child, "blue", `Blue, not red.\n\nUser message:\n/merge now ${"x".repeat(600)}`);
        // What others write is never the user's.
        yield* ask(child, "schedule", "From a schedule", {
          scheduledTaskId: ScheduledTaskId.make("task:1"),
        });
        yield* ask(child, "server", "From the server", { creationSource: "server" });
        yield* ask(child, "agent", "From an agent", {
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: ThreadId.make("thread:other"),
        });
        // Not a thread the main chat started.
        const own = ThreadId.make("thread:own");
        yield* createThread(own, "Own");
        yield* ask(own, "own", "Elsewhere");
        assert.lengthOf(
          (yield* Ref.get(world.turns)).filter((turn) => turn.threadId === main),
          1,
        );
      }),
    );

    // The server restarts in between.
    yield* onServer(
      world,
      Effect.gen(function* () {
        // A command opens the prompt, so the note waits.
        yield* ask(main, "command", "/release");
        assert.equal(yield* lastGiven(world), "/release");
        yield* ask(main, "next", "Where are we?");
        const given = yield* lastGiven(world);
        assert.include(given, `- in "Header \\"v2\\"" (threadId ${child}): "Blue, not red. User`);
        assert.match(given, /x…"\n\nUser message:\nWhere are we\?$/);
        assert.isBelow(given.length, 1_200);
        assert.notMatch(given, /From a|From the|Elsewhere|Build the header/);

        yield* ask(main, "after", "And then?");
        assert.equal(yield* lastGiven(world), "And then?");
      }),
    );

    yield* onServer(
      world,
      Effect.gen(function* () {
        for (let nth = 1; nth <= 12; nth += 1) yield* ask(child, `many:${nth}`, `Point ${nth}.`);
        yield* ask(main, "many", "Go on");
        const given = yield* lastGiven(world);
        assert.include(given, "- 2 earlier, not shown");
        assert.notInclude(given, '"Point 2."');
        assert.include(given, '"Point 3."');
        assert.include(given, '"Point 12."');
        // The two left out are not news at the next one.
        yield* ask(main, "many-after", "Go on again");
        assert.equal(yield* lastGiven(world), "Go on again");

        yield* ask(child, "archived", "Too late");
        yield* dispatch({
          type: "thread.archive",
          commandId: CommandId.make("archive"),
          threadId: child,
        });
        yield* ask(main, "archived-after", "Still there?");
        assert.equal(yield* lastGiven(world), "Still there?");
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("gives the note with a message that joins a turn, and again only if it was refused", () =>
  Effect.gen(function* () {
    const hold = yield* Ref.make(yield* Deferred.make<void>());
    const steered = yield* Ref.make<ReadonlyArray<string>>([]);
    const settled = yield* Ref.make(yield* Deferred.make<void>());
    const world = {
      ...(yield* makeWorld),
      holdTurn: Effect.flatMap(Ref.get(hold), Deferred.await),
      steerTurn: ({
        message,
        providerThread,
        providerTurnId,
      }: ProviderAdapter.ProviderAdapterV2SteerInput) =>
        Effect.gen(function* () {
          yield* Ref.update(steered, (texts) => [...texts, message.text]);
          yield* Deferred.succeed(yield* Ref.get(settled), undefined);
          if (message.text.endsWith("Joins refused")) {
            return yield* new ProviderAdapter.ProviderAdapterSteerDeclinedError({
              driver: ProviderDriverKind.make("codex"),
              providerThreadId: providerThread.id,
              providerTurnId,
            });
          }
        }),
    };
    const endTurns = Effect.flatMap(Ref.get(hold), (held) => Deferred.succeed(held, undefined));
    yield* onServer(
      world,
      Effect.gen(function* () {
        yield* endTurns;
        yield* startWork;
        yield* ask(child, "blue", "Blue, not red.");

        // It joins a turn that began before the user wrote the second time.
        yield* Ref.set(hold, yield* Deferred.make<void>());
        yield* send(main, "long", "A long one");
        yield* until(main, "long", "running");
        assert.include(yield* lastGiven(world), '"Blue, not red."');
        yield* send(child, "round", "Round corners.");
        const join = (id: string) =>
          Effect.gen(function* () {
            yield* Ref.set(settled, yield* Deferred.make<void>());
            yield* send(main, id, `Joins ${id}`, {
              dispatchMode: { type: "steer_active", targetRunId: yield* runOf(main, "long") },
            });
            yield* Effect.flatMap(Ref.get(settled), Deferred.await);
          });
        yield* join("refused");
        yield* join("taken");
        yield* endTurns;
        yield* until(main, "refused", "completed");

        const [refused, taken] = yield* Ref.get(steered);
        assert.match(refused ?? "", /"Round corners\."\n\nUser message:\nJoins refused$/);
        assert.notInclude(refused, "Blue");
        // The refused one left it untold: the next to arrive takes it, and only that one.
        assert.include(taken, '"Round corners."');
        assert.equal(yield* lastGiven(world), "Joins refused");
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("says nothing of a stopped thread, a copy the user made or another bot's thread", () =>
  Effect.gen(function* () {
    const hold = yield* Ref.make(yield* Deferred.make<void>());
    const world = {
      ...(yield* makeWorld),
      holdTurn: Effect.flatMap(Ref.get(hold), Deferred.await),
    };
    const endTurns = Effect.flatMap(Ref.get(hold), (held) => Deferred.succeed(held, undefined));
    yield* onServer(
      world,
      Effect.gen(function* () {
        yield* endTurns;
        yield* startWork;
        const copy = ThreadId.make("thread:copy");
        yield* dispatch({
          type: "thread.fork",
          commandId: CommandId.make("fork"),
          sourceThreadId: child,
          targetThreadId: copy,
          sourcePoint: { type: "run", runId: yield* runOf(child, "task") },
          createdBy: "user",
          creationSource: "web",
        });
        yield* ask(copy, "copy", "In a copy");
        const given = ThreadId.make("thread:given");
        yield* createThread(given, "Given away", main);
        yield* ask(given, "given", "For another bot");
        yield* dispatch({
          type: "thread.bot.set",
          commandId: CommandId.make("give"),
          threadId: given,
          botId: BotId.make("ada"),
        });
        const other = ThreadId.make("thread:other");
        yield* createThread(other, "Other", main);
        yield* ask(other, "other", "Heard");

        yield* Ref.set(hold, yield* Deferred.make<void>());
        yield* send(child, "stopped", "Before the stop");
        yield* until(child, "stopped", "running");
        yield* dispatch({
          type: "thread.stop",
          commandId: CommandId.make("stop"),
          threadId: child,
        });
        yield* until(child, "stopped", "interrupted");
        yield* endTurns;

        yield* ask(main, "next", "Where are we?");
        const text = yield* lastGiven(world);
        assert.include(text, '"Heard"');
        assert.notMatch(text, /In a copy|For another bot|Before the stop/);

        // Back at work, it speaks again, of what was not told.
        yield* ask(child, "resumed", "Go on after all");
        yield* ask(main, "resumed-after", "And now?");
        assert.match(yield* lastGiven(world), /"Before the stop"[^]*"Go on after all"/);
        assert.notInclude(yield* lastGiven(world), "Heard");
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "loses nothing to turns that had nothing to tell, could not read it or had read before",
  () =>
    Effect.gen(function* () {
      const hold = yield* Ref.make(yield* Deferred.make<void>());
      /** Runs in place of the main chat's next read of what was written, or after it. */
      const onRead = yield* Ref.make<"fails" | Effect.Effect<void>>(Effect.void);
      const world = {
        ...(yield* makeWorld),
        holdTurn: Effect.flatMap(Ref.get(hold), Deferred.await),
        wrapProjectionStore: (store: ProjectionStore.ProjectionStoreV2Shape) => ({
          ...store,
          getUntoldThreadMessages: (
            ...args: Parameters<typeof store.getUntoldThreadMessages>
          ): ReturnType<typeof store.getUntoldThreadMessages> =>
            Effect.gen(function* () {
              const next = yield* Ref.getAndSet(onRead, Effect.void);
              if (next === "fails") {
                return yield* new ProjectionStore.ProjectionStoreReadError({
                  threadId: args[0],
                  cause: "unreadable",
                });
              }
              return yield* Effect.tap(store.getUntoldThreadMessages(...args), next);
            }),
        }),
      };
      const endTurns = Effect.flatMap(Ref.get(hold), (held) => Deferred.succeed(held, undefined));
      yield* onServer(
        world,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* endTurns;
          yield* startWork;
          yield* ask(child, "old", "Old news");
          yield* ask(main, "before", "Before the update");
          // As a chat from before it was told of anything: it does not get its whole past.
          yield* sql`
          UPDATE orchestration_v2_projection_messages
          SET payload_json = json_remove(payload_json, '$.toldOfThreads')
        `;

          // Stopped, its words wait, whatever turns the main chat has meanwhile.
          yield* Ref.set(hold, yield* Deferred.make<void>());
          yield* send(child, "stopped", "Before the stop");
          yield* until(child, "stopped", "running");
          yield* dispatch({
            type: "thread.stop",
            commandId: CommandId.make("stop"),
            threadId: child,
          });
          yield* until(child, "stopped", "interrupted");
          yield* endTurns;
          yield* ask(main, "quiet", "Nothing to tell");
          assert.equal(yield* lastGiven(world), "Nothing to tell");

          // Written once the turn has read, and before it starts.
          const read = yield* Deferred.make<void>();
          const written = yield* Deferred.make<void>();
          yield* Ref.set(
            onRead,
            Deferred.succeed(read, undefined).pipe(Effect.andThen(Deferred.await(written))),
          );
          yield* send(main, "gap", "Just before");
          yield* Deferred.await(read);
          yield* ask(child, "resumed", "In between");
          yield* Deferred.succeed(written, undefined);
          yield* until(main, "gap", "completed");
          assert.equal(yield* lastGiven(world), "Just before");

          yield* Ref.set(onRead, "fails");
          yield* ask(main, "unread", "Unread");
          assert.equal(yield* lastGiven(world), "Unread");

          yield* ask(main, "next", "Where are we?");
          assert.match(yield* lastGiven(world), /"Before the stop"[^]*"In between"/);
          assert.notInclude(yield* lastGiven(world), "Old news");
          yield* ask(main, "after", "And then?");
          assert.equal(yield* lastGiven(world), "And then?");
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
