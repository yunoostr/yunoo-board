import * as NodeSqlite from "node:sqlite";

import { assert, it } from "@effect/vitest";
import { isRetryableUnsentRun } from "@yunoo/shared/orchestrationV2ManualContinuation";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
} from "@yunoo/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { isActiveRun } from "./CommandPolicy.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import { RESENT_PROMPT_NOTE } from "./RestartBackgroundNote.ts";
import type { CapturedTurn } from "./testkit/CapturingCodexAdapter.ts";
import { copyAsKilled, type Cut, layerServer } from "./testkit/KilledServer.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" };
const threadId = ThreadId.make("thread:resend");

const senders = {
  agent: { createdBy: "agent", creationSource: "mcp" },
  schedule: {
    createdBy: "user",
    creationSource: "server",
    scheduledTaskId: ScheduledTaskId.make("schedule:nightly"),
  },
  person: { createdBy: "user", creationSource: "web" },
} as const;

const work = EffectWorker.OrchestrationEffectWorkerV2.use((worker) => worker.drain());
const boot = ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService.use(
  (recovery) => recovery.recover,
).pipe(Effect.andThen(work));

/** Sends a prompt and kills the server at each cut in turn. Leaves the database of the last kill. */
const killedAcross = (sender: keyof typeof senders, text: string, cuts: ReadonlyArray<Cut>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "restart-resend-" });
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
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
      const stall = () => Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never));
      const killed = path.join(directory, `state-${index + 1}.sqlite`);
      yield* Effect.gen(function* () {
        if (index === 0) yield* send;
        yield* Effect.forkScoped(index === 0 ? work : boot);
        yield* Deferred.await(reached);
        yield* copyAsKilled(databasePath, killed);
      }).pipe(
        Effect.scoped,
        Effect.provide(layerServer({ databasePath, modelSelection, turns, cut: { at, stall } })),
      );
      databasePath = killed;
    }
    const start = Effect.gen(function* () {
      if (cuts.length === 0) yield* send;
      yield* cuts.length === 0 ? work : boot;
    });
    return { databasePath, turns, start };
  });

/** Kills the server at each cut, then lets the last one finish its start. */
const promptsAcross = (sender: keyof typeof senders, text: string, cuts: ReadonlyArray<Cut>) =>
  Effect.gen(function* () {
    const { databasePath, turns, start } = yield* killedAcross(sender, text, cuts);
    return yield* Effect.gen(function* () {
      yield* start;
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
    }).pipe(Effect.provide(layerServer({ databasePath, modelSelection, turns })));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const resumeQueue = Orchestrator.OrchestratorV2.use((orchestrator) =>
  orchestrator.dispatch({
    type: "queue.resume",
    commandId: CommandId.make("resume-queue"),
    threadId,
  }),
).pipe(Effect.andThen(work));

/**
 * Kills the server, starts one whose agent does not open, then clicks Retry on the failed run.
 * `forget` removes the trace of the send, as a server from before it was recorded would leave it.
 */
const retryAfterRefusal = (
  sender: keyof typeof senders,
  cuts: ReadonlyArray<Cut>,
  { forget = false } = {},
) =>
  Effect.gen(function* () {
    const { databasePath, turns, start } = yield* killedAcross(sender, "Publish the notes", cuts);
    if (forget) {
      yield* Effect.sync(() => {
        const database = new NodeSqlite.DatabaseSync(databasePath);
        database.exec(
          "UPDATE orchestration_v2_projection_run_attempts SET payload_json = json_remove(payload_json, '$.sendStartedAt')",
        );
        database.close();
      });
    }
    return yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* start;
      // A person's prompt waits in the held queue until they let it go.
      if (sender === "person" && cuts.length > 0) yield* resumeQueue;
      const failed = yield* orchestrator.getThreadProjection(threadId);
      const run = failed.runs[0]!;
      assert.equal(run.status, "failed");
      assert.isNull(run.startedAt);
      const retry = yield* orchestrator
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("retry"),
          threadId,
          messageId: MessageId.make("message:retry"),
          text: "",
          attachments: [],
          manualContinuationOfRunId: run.id,
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(Effect.result);
      return {
        recorded: failed.attempts.some((attempt) => attempt.sendStartedAt !== undefined),
        offered: isRetryableUnsentRun(run, failed),
        accepted: retry._tag === "Success",
        refusal: retry._tag === "Failure" ? String(retry.failure.cause) : null,
        sends: (yield* Ref.get(turns)).length,
      };
    }).pipe(
      Effect.provide(layerServer({ databasePath, modelSelection, turns, refuseSessions: true })),
    );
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

it.live("still warns when the prompt was in a session that replaced a lost one", () =>
  Effect.gen(function* () {
    const { prompts } = yield* promptsAcross("agent", "Publish the notes", ["after-resend"]);
    assert.deepEqual(noted(prompts), [0, 1]);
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

it.live("does not warn about a person's prompt they send again themselves", () =>
  Effect.gen(function* () {
    const { databasePath, turns, start } = yield* killedAcross("person", "Publish the notes", [
      "after-send",
    ]);
    yield* start.pipe(
      Effect.andThen(resumeQueue),
      Effect.provide(layerServer({ databasePath, modelSelection, turns })),
    );
    const prompts = (yield* Ref.get(turns)).map((turn) => turn.text);
    assert.lengthOf(prompts, 2);
    assert.deepEqual(noted(prompts), [0, 0]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live.each(["agent", "person"] as const)(
  "refuses to retry a prompt from the %s that a killed server may have sent",
  (sender) =>
    Effect.gen(function* () {
      for (const forget of [false, true]) {
        const retry = yield* retryAfterRefusal(sender, ["after-send"], { forget });
        assert.equal(retry.recorded, !forget);
        assert.isFalse(retry.offered);
        assert.isFalse(retry.accepted);
        assert.include(retry.refusal, "can no longer be resumed");
        assert.equal(retry.sends, 1);
      }
    }),
);

it.live.each(["agent", "person"] as const)(
  "still retries a prompt from the %s that no server began to send",
  (sender) =>
    Effect.gen(function* () {
      const retry = yield* retryAfterRefusal(sender, []);
      assert.deepEqual(retry, {
        recorded: false,
        offered: true,
        accepted: true,
        refusal: null,
        sends: 0,
      });
    }),
);

it.live.each(["before-send", "after-send", "before-delivery"] as const)(
  "keeps each message sent while the turn started when the server dies %s",
  (cut) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "restart-startup-" });
      const databasePath = path.join(directory, "state-0.sqlite");
      const killed = path.join(directory, "state-1.sqlite");
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const reached = yield* Deferred.make<void>();
      const send = (text: string, deliveryIntent?: "auto") =>
        Orchestrator.OrchestratorV2.use((orchestrator) =>
          orchestrator.dispatch({
            type: "message.dispatch",
            ...senders.person,
            commandId: CommandId.make(`send:${text}`),
            threadId,
            messageId: MessageId.make(`message:${text}`),
            text,
            attachments: [],
            modelSelection,
            ...(deliveryIntent === undefined ? {} : { deliveryIntent }),
            dispatchMode: { type: "start_immediately" },
          }),
        );
      yield* Effect.gen(function* () {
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
        yield* send("first");
        yield* send("second", "auto");
        yield* send("third", "auto");
        const waiting = (yield* orchestrator.getThreadProjection(threadId)).runs;
        assert.deepEqual(
          waiting.map((run) => run.steerWhenReadyRunId),
          [undefined, waiting[0]!.id, waiting[0]!.id],
        );
        yield* Effect.forkScoped(work);
        yield* Deferred.await(reached);
        yield* copyAsKilled(databasePath, killed);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerServer({
            databasePath,
            modelSelection,
            turns,
            cut: {
              at: cut,
              stall: () => Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never)),
            },
          }),
        ),
      );

      yield* Ref.set(turns, []);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* boot;
        const held = yield* orchestrator.getThreadProjection(threadId);
        const textOf = (run: (typeof held.runs)[number]) =>
          held.messages.find((message) => message.id === run.userMessageId)?.text;
        const waiting = held.runs.filter((run) => run.status === "queued");
        assert.deepEqual(waiting.map(textOf).slice(-2), ["second", "third"]);
        assert.isTrue(waiting.every((run) => run.queueHeld === true));
        const unfinished = orchestrator
          .getThreadProjection(threadId)
          .pipe(
            Effect.map(({ runs }) =>
              runs.some((run) => run.status === "queued" || isActiveRun(run)),
            ),
          );
        // Each turn that ends starts the next one, which the worker then sends.
        const finished = yield* orchestrator.streamDomainEvents.pipe(
          Stream.filter((event) => event.type === "run.updated"),
          Stream.mapEffect(() => Effect.andThen(work, unfinished)),
          Stream.takeUntil((more) => !more),
          Stream.runDrain,
          Effect.forkScoped({ startImmediately: true }),
        );
        yield* resumeQueue;
        yield* Fiber.join(finished);
        const prompts = (yield* Ref.get(turns)).map((turn) => turn.text);
        for (const text of ["second", "third"]) {
          assert.lengthOf(
            prompts.filter((prompt) => prompt.includes(text)),
            1,
          );
        }
        assert.isBelow(
          prompts.findIndex((prompt) => prompt.includes("second")),
          prompts.findIndex((prompt) => prompt.includes("third")),
        );
      }).pipe(Effect.provide(layerServer({ databasePath: killed, modelSelection, turns })));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
