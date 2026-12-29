import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
} from "@yunoo/contracts";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import { type CapturedTurn, makeCapturingCodexAdapter } from "./testkit/CapturingCodexAdapter.ts";
import { RESENT_PROMPT_NOTE } from "./RestartBackgroundNote.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" };
const threadId = ThreadId.make("thread:resend");

/** Where the server dies: before the provider has the prompt, or before its turn is recorded. */
type Cut = "before-send" | "after-send";

/** One run of the server on a database file. `reached` completes, and the server stalls, at `cut`. */
const layerServer = (input: {
  readonly databasePath: string;
  readonly turns: Ref.Ref<ReadonlyArray<CapturedTurn>>;
  readonly cut?: { readonly at: Cut; readonly reached: Deferred.Deferred<void> };
}) => {
  const layerDatabase = SqlitePersistence.layerFromPath(input.databasePath).pipe(
    Layer.provide(NodeServices.layer),
  );
  const { cut } = input;
  const stall =
    cut === undefined
      ? Effect.void
      : Deferred.succeed(cut.reached, undefined).pipe(Effect.andThen(Effect.never));
  const adapters = ProviderAdapterRegistry.layerFromAdapters([
    makeCapturingCodexAdapter(input.turns, {
      response: "Done.",
      modelSelection,
      ...(cut?.at === "after-send" ? { beforeTurnReported: stall } : {}),
    }),
  ]);
  const settings = { continueThreadsAfterServerUpdate: true };
  return ProviderRuntimeRecoveryService.layer.pipe(
    Layer.provide(IdAllocator.layer),
    Layer.provide(ServerSettings.layerTest(settings)),
    Layer.provideMerge(
      ProjectionStore.layer.pipe(Layer.provide(Layer.merge(layerDatabase, NodeCrypto.layerDigest))),
    ),
    Layer.provideMerge(
      ProviderReplayHarness.layerWithRegistry({ name: "restart-resend" }, adapters, {
        databaseLayer: layerDatabase,
        runEffectWorker: false,
        ...settings,
        ...(cut?.at === "before-send"
          ? {
              // The first read of a running run is the check that comes before its prompt is sent.
              wrapProjectionStore: (store) => ({
                ...store,
                getRun: (...args) =>
                  Effect.tap(store.getRun(...args), (run) =>
                    run?.status === "running" ? stall : Effect.void,
                  ),
              }),
            }
          : {}),
      }),
    ),
  );
};

const senders = {
  agent: { createdBy: "agent", creationSource: "mcp" },
  schedule: {
    createdBy: "user",
    creationSource: "server",
    scheduledTaskId: ScheduledTaskId.make("schedule:nightly"),
  },
  person: { createdBy: "user", creationSource: "web" },
} as const;

/** Sends a prompt, kills the server at each cut in turn, then lets the last one finish its start. */
const promptsAcross = (sender: keyof typeof senders, text: string, cuts: ReadonlyArray<Cut>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "restart-resend-" });
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const work = EffectWorker.OrchestrationEffectWorkerV2.use((worker) => worker.drain());
    const boot = ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService.use(
      (recovery) => recovery.recover,
    ).pipe(Effect.andThen(work));
    const send = Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("create"),
        threadId,
        projectId: ProjectId.make("project:resend"),
        title: "Resend",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        ...senders[sender],
        commandId: CommandId.make("send"),
        threadId,
        messageId: MessageId.make("message:resend"),
        text,
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
    });
    let databasePath = path.join(directory, "state-0.sqlite");
    for (const [index, at] of cuts.entries()) {
      const reached = yield* Deferred.make<void>();
      const killed = path.join(directory, `state-${index + 1}.sqlite`);
      yield* Effect.gen(function* () {
        if (index === 0) yield* send;
        yield* Effect.forkScoped(index === 0 ? work : boot);
        yield* Deferred.await(reached);
        // Closing the layers still ends the sessions. A killed server leaves the files as they are now.
        yield* fs.copyFile(databasePath, killed);
        yield* fs.copyFile(`${databasePath}-wal`, `${killed}-wal`);
      }).pipe(
        Effect.scoped,
        Effect.provide(layerServer({ databasePath, turns, cut: { at, reached } })),
      );
      databasePath = killed;
    }
    return yield* Effect.gen(function* () {
      if (cuts.length === 0) yield* send;
      yield* cuts.length === 0 ? work : boot;
      const projection = yield* (yield* Orchestrator.OrchestratorV2).getThreadProjection(threadId);
      assert.deepEqual(
        projection.messages.filter((row) => row.role === "user").map((row) => row.text),
        [text],
        "the thread keeps the prompt as it was written",
      );
      return {
        prompts: (yield* Ref.get(turns)).map((turn) => turn.text),
        runs: projection.runs,
      };
    }).pipe(Effect.provide(layerServer({ databasePath, turns })));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const noted = (prompts: ReadonlyArray<string>) =>
  prompts.map((prompt) => prompt.split(RESENT_PROMPT_NOTE).length - 1);

it.live.each(["agent", "schedule"] as const)(
  "warns that a prompt from the %s may have begun when the server died as it was sent",
  (sender) =>
    Effect.gen(function* () {
      const { prompts } = yield* promptsAcross(sender, "Publish the notes", ["after-send"]);
      assert.deepEqual(noted(prompts), [0, 1]);
      for (const prompt of prompts) assert.include(prompt, "Publish the notes");
    }),
);

it.live("says it once each time the server dies again as the prompt is sent", () =>
  Effect.gen(function* () {
    const { prompts } = yield* promptsAcross("agent", "Publish the notes", [
      "after-send",
      "after-send",
      "before-send",
    ]);
    // The last server died before it sent anything, yet the first two sends stay in doubt.
    assert.deepEqual(noted(prompts), [0, 1, 1]);
  }),
);

it.live("sends a prompt the provider never got as if nothing happened", () =>
  Effect.gen(function* () {
    const whole = yield* promptsAcross("agent", "Publish the notes", []);
    const cut = yield* promptsAcross("agent", "Publish the notes", ["before-send"]);
    assert.lengthOf(whole.prompts, 1);
    assert.deepEqual(cut.prompts, whole.prompts);
    assert.deepEqual(noted(cut.prompts), [0]);
  }),
);

it.live("keeps a command first in the prompt it warns about", () =>
  Effect.gen(function* () {
    const { prompts } = yield* promptsAcross("schedule", "/release notes", ["after-send"]);
    assert.deepEqual(noted(prompts), [0, 1]);
    for (const prompt of prompts) assert.match(prompt, /^\/release notes/);
  }),
);

it.live("still leaves a person's prompt for them to send again", () =>
  Effect.gen(function* () {
    const { prompts, runs } = yield* promptsAcross("person", "Publish the notes", ["after-send"]);
    assert.lengthOf(prompts, 1);
    assert.deepEqual(
      runs.map((run) => [run.status, run.queueHeld]),
      [["queued", true]],
    );
  }),
);
