import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  MessageId,
  type MessageReactionKind,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import type { CapturedTurn } from "./testkit/CapturingCodexAdapter.ts";
import { layerServer } from "./testkit/KilledServer.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" };
const threadId = ThreadId.make("thread:reactions");
const question = MessageId.make("message:1");

const createThread = Orchestrator.OrchestratorV2.use((orchestrator) =>
  orchestrator.dispatch({
    type: "thread.create",
    createdBy: "user",
    creationSource: "web",
    commandId: CommandId.make("create"),
    threadId,
    projectId: ProjectId.make("project:reactions"),
    title: "Reactions",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
  }),
);

/** Sends the thread's nth prompt and waits for its answer. */
const ask = (nth: number, text: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`send:${nth}`),
      threadId,
      messageId: MessageId.make(`message:${nth}`),
      text,
      attachments: [],
      modelSelection,
      dispatchMode: { type: "start_immediately" },
    });
    yield* orchestrator.streamStoredEventsFrom({ threadId, eventType: "run.updated" }).pipe(
      Stream.filter(
        ({ event }) =>
          event.type === "run.updated" &&
          event.payload.ordinal === nth &&
          event.payload.status === "completed",
      ),
      Stream.runHead,
    );
  });

const react = (
  commandId: string,
  messageId: MessageId,
  kind: MessageReactionKind,
  reacted: boolean,
) =>
  Orchestrator.OrchestratorV2.use((orchestrator) =>
    orchestrator.dispatch({
      type: "message.reaction.set",
      commandId: CommandId.make(commandId),
      threadId,
      messageId,
      kind,
      reacted,
    }),
  );

const reactionsOf = (messageId: MessageId) =>
  Orchestrator.OrchestratorV2.use((orchestrator) =>
    Effect.map(
      orchestrator.getThreadProjection(threadId),
      ({ messages }) => messages.find((message) => message.id === messageId)?.reactions ?? [],
    ),
  );

const firstAnswer = Orchestrator.OrchestratorV2.use((orchestrator) =>
  Effect.map(
    orchestrator.getThreadProjection(threadId),
    ({ messages }) => messages.find((message) => message.role === "assistant")!.id,
  ),
);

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
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "message-reactions-" });
  return {
    databasePath: path.join(directory, "state.sqlite"),
    modelSelection,
    turns: yield* Ref.make<ReadonlyArray<CapturedTurn>>([]),
  };
});

it.live("tells the agent of a reaction once, at its next prompt, across a restart", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    yield* onServer(
      world,
      Effect.gen(function* () {
        yield* createThread;
        yield* ask(1, "Publish the notes");
        const answer = yield* firstAnswer;
        yield* react("up", answer, "thumbs_up", true);
        yield* react("heart", question, "heart", true);
        yield* react("party", answer, "party", true);
        yield* react("no-party", answer, "party", false);
      }),
    );

    yield* onServer(
      world,
      Effect.gen(function* () {
        const answer = yield* firstAnswer;
        // A command opens the prompt, so the note waits.
        yield* ask(2, "/release");
        yield* ask(3, "Go on");
        yield* ask(4, "And then?");
        const [, command, told, after] = (yield* Ref.get(world.turns)).map((turn) => turn.text);
        assert.equal(command, "/release");
        assert.include(told, '- ❤️ on a message sent to you: "Publish the notes"');
        assert.include(told, '- 👍 on your message: "Done."');
        assert.notInclude(told, "🎉");
        assert.match(told ?? "", /User message:\nGo on$/);
        assert.equal(after, "And then?");
        assert.deepEqual(
          (yield* reactionsOf(answer)).map(({ kind, told }) => ({
            kind,
            told: told !== undefined,
          })),
          [{ kind: "thumbs_up", told: true }],
        );

        // Taken off and put back, it is a new one.
        yield* react("up-off", answer, "thumbs_up", false);
        yield* react("up-again", answer, "thumbs_up", true);
        yield* ask(5, "Last one");
        assert.include((yield* Ref.get(world.turns)).at(-1)?.text, "- 👍 on your message");
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("counts a gesture once when it is sent again or comes from two devices at once", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld;
    yield* onServer(
      world,
      Effect.gen(function* () {
        yield* createThread;
        yield* ask(1, "Publish the notes");
        const answer = yield* firstAnswer;
        yield* Effect.all(
          [
            react("phone", answer, "thumbs_up", true),
            react("laptop", answer, "thumbs_up", true),
            react("laptop-heart", answer, "heart", true),
          ],
          { concurrency: "unbounded" },
        );
        const kinds = Effect.map(reactionsOf(answer), (held) =>
          held.map(({ kind }) => kind).sort(),
        );
        assert.deepEqual(yield* kinds, ["heart", "thumbs_up"]);

        // The phone lost the answer to its first gesture and sends it again after the laptop's.
        yield* react("laptop-off", answer, "thumbs_up", false);
        yield* react("phone", answer, "thumbs_up", true);
        assert.deepEqual(yield* kinds, ["heart"]);

        const events = yield* Orchestrator.OrchestratorV2.use((orchestrator) =>
          orchestrator
            .streamStoredEventsFrom({ threadId, eventType: "message.reaction-updated" })
            .pipe(Stream.take(3), Stream.runCollect),
        );
        assert.lengthOf(events, 3);
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
