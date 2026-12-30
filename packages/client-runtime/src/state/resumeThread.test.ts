import {
  EnvironmentId,
  MessageId,
  NodeId,
  type OrchestrationV2RunStatus,
  RunId,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { v2Projection } from "./orchestrationV2TestFixtures.ts";
import {
  nextResumeStep,
  releaseThreadQueue,
  type ResumeClaim,
  resumeThread,
} from "./resumeThread.ts";

const runId = RunId.make("run-limited");
const continueRun = { type: "continue", runId, replaces: [] } as const;
const failure = AsyncResult.failure(Cause.fail(new Error("not connected")));

function setup(
  options: {
    readonly startTurnFails?: boolean;
    readonly cancelFails?: boolean;
    readonly runtimeModeFails?: boolean;
    readonly interactionModeFails?: boolean;
  } = {},
) {
  const calls: Array<{ readonly command: string; readonly input: unknown }> = [];
  const record =
    (command: string, fails = false) =>
    async (request: { readonly input: unknown }) => {
      calls.push({ command, input: request.input });
      return fails ? failure : AsyncResult.success(undefined);
    };
  const base = {
    thread: {
      environmentId: EnvironmentId.make("env"),
      id: ThreadId.make("thread"),
      runtimeMode: "full-access",
      interactionMode: "default",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    modelSelection: null,
    messageId: MessageId.make("message"),
    createdAt: "2026-10-30T00:00:00.000Z",
    setRuntimeMode: record("setRuntimeMode", options.runtimeModeFails),
    setInteractionMode: record("setInteractionMode", options.interactionModeFails),
    cancelQueuedRun: record("cancelQueuedRun", options.cancelFails),
    startTurn: record("startTurn", options.startTurnFails),
    resumeQueue: record("resumeQueue"),
  } as const;
  return { calls, base };
}

describe("releaseThreadQueue", () => {
  const release = async (
    saved: "full-access" | null,
    shown: "full-access" | "approval-required" | null,
    fails = false,
  ) => {
    const { calls, base } = setup({ runtimeModeFails: fails });
    const result = await releaseThreadQueue({
      thread: { ...base.thread, runtimeMode: saved },
      runtimeMode: shown,
      createdAt: base.createdAt,
      runId,
      setRuntimeMode: base.setRuntimeMode,
      resumeQueue: base.resumeQueue,
    });
    return { result, calls };
  };

  it("sends a queued message once the access on screen is saved", async () => {
    const { calls } = await release("full-access", "approval-required");
    expect(calls).toMatchObject([
      { command: "setRuntimeMode", input: { runtimeMode: "approval-required" } },
      { command: "resumeQueue", input: { runId } },
    ]);
  });

  it("saves an access chosen before the saved one is known", async () => {
    const commands = async (shown: "full-access" | null) =>
      (await release(null, shown)).calls.map((call) => call.command);
    expect(await commands("full-access")).toEqual(["setRuntimeMode", "resumeQueue"]);
    expect(await commands(null)).toEqual(["resumeQueue"]);
  });

  it("sends nothing when the access cannot be saved", async () => {
    const { result, calls } = await release("full-access", "approval-required", true);
    expect(result).toBe(failure);
    expect(calls.map((call) => call.command)).toEqual(["setRuntimeMode"]);
  });
});

describe("resumeThread", () => {
  it("continues the limited run before resuming its held queue", async () => {
    const { calls, base } = setup();
    const result = await resumeThread({ ...base, step: continueRun, queueHeld: true });

    expect(result._tag).toBe("Success");
    expect(calls.map((call) => call.command)).toEqual(["startTurn", "resumeQueue"]);
    expect(calls[0]?.input).toMatchObject({
      manualContinuationOfRunId: runId,
      dispatchMode: "start",
    });
  });

  it("does not resume the queue when the continuation fails", async () => {
    const { calls, base } = setup({ startTurnFails: true });
    const result = await resumeThread({ ...base, step: continueRun, queueHeld: true });

    expect(result).toBe(failure);
    expect(calls.map((call) => call.command)).toEqual(["startTurn"]);
  });

  it("saves changed modes to the thread before continuing", async () => {
    const { calls, base } = setup();
    await resumeThread({
      ...base,
      runtimeMode: "approval-required",
      interactionMode: "plan",
      step: continueRun,
      queueHeld: false,
    });

    expect(calls.map((call) => call.command)).toEqual([
      "setRuntimeMode",
      "setInteractionMode",
      "startTurn",
    ]);
  });

  it("resumes a held queue directly when no run needs continuing", async () => {
    const { calls, base } = setup();
    await resumeThread({ ...base, step: { type: "release" }, queueHeld: true });

    expect(calls.map((call) => call.command)).toEqual(["resumeQueue"]);
  });

  it("saves changed access to the thread before releasing its queue", async () => {
    const { calls, base } = setup();
    await resumeThread({
      ...base,
      runtimeMode: "approval-required",
      step: { type: "release" },
      queueHeld: true,
    });

    expect(calls.map((call) => call.command)).toEqual(["setRuntimeMode", "resumeQueue"]);
    expect(calls[0]?.input).toMatchObject({ runtimeMode: "approval-required" });
  });

  it("leaves a thread in plan mode when it only releases its queue", async () => {
    const release = async (runtimeMode: "full-access" | "approval-required") => {
      const { calls, base } = setup();
      await resumeThread({
        ...base,
        thread: { ...base.thread, interactionMode: "plan" },
        runtimeMode,
        step: { type: "release" },
        queueHeld: true,
      });
      return calls.map((call) => call.command);
    };

    expect(await release("full-access")).toEqual(["resumeQueue"]);
    expect(await release("approval-required")).toEqual(["setRuntimeMode", "resumeQueue"]);
  });

  const replacing = { ...continueRun, replaces: [RunId.make("queued")] } as const;
  it.each([
    { fails: "access", step: { type: "release" }, sent: ["setRuntimeMode"] },
    { fails: "access", step: replacing, sent: ["setRuntimeMode"] },
    {
      fails: "interaction mode",
      step: replacing,
      sent: ["setRuntimeMode", "setInteractionMode"],
    },
  ] as const)(
    "starts nothing on $step.type when the $fails cannot be saved",
    async ({ fails, step, sent }) => {
      const { calls, base } = setup(
        fails === "access" ? { runtimeModeFails: true } : { interactionModeFails: true },
      );
      const result = await resumeThread({
        ...base,
        runtimeMode: "approval-required",
        interactionMode: "plan",
        step,
        queueHeld: true,
      });

      expect(result).toBe(failure);
      expect(calls.map((call) => call.command)).toEqual(sent);
    },
  );

  it("takes a queued continuation out before it sends another one", async () => {
    const replaces = [RunId.make("queued")];
    const { calls, base } = setup();
    await resumeThread({ ...base, step: { ...continueRun, replaces }, queueHeld: false });
    expect(calls.map((call) => call.command)).toEqual(["cancelQueuedRun", "startTurn"]);
    expect(calls[0]?.input).toEqual({ threadId: "thread", runId: "queued" });

    const refused = setup({ cancelFails: true });
    const result = await resumeThread({
      ...refused.base,
      step: { ...continueRun, replaces },
      queueHeld: false,
    });
    expect(result).toBe(failure);
    expect(refused.calls.map((call) => call.command)).toEqual(["cancelQueuedRun"]);
  });
});

describe("nextResumeStep", () => {
  const now = v2Projection.updatedAt;
  const stopped = RunId.make("stopped");
  const run = (id: string, status: OrchestrationV2RunStatus, continues?: RunId) => ({
    id: RunId.make(id),
    threadId: v2Projection.thread.id,
    ordinal: 1,
    providerInstanceId: v2Projection.thread.providerInstanceId,
    modelSelection: v2Projection.thread.modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`message-${id}`),
    rootNodeId: NodeId.make(`root-${id}`),
    activeAttemptId: null,
    status,
    requestedAt: now,
    startedAt: null,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
    ...(continues === undefined ? {} : { manualContinuationOfRunId: continues }),
  });
  const claim: ResumeClaim = { runId: stopped, messageId: MessageId.make("message-second") };
  const step = (runs: ReadonlyArray<ReturnType<typeof run>>, held: ResumeClaim | null) =>
    nextResumeStep({ runs: [...runs], turnItems: [] }, stopped, held);
  const goOn = { type: "continue", runId: stopped, replaces: [] };

  it("waits from the first tap until the host shows the continuation", () => {
    const runs = [run("stopped", "interrupted")];
    expect(step(runs, null)).toEqual(goOn);
    expect(step(runs, claim)).toEqual({ type: "wait" });
  });

  it("only releases the queue while the continuation is held in it", () => {
    const runs = [
      run("stopped", "interrupted"),
      { ...run("second", "queued", stopped), queueHeld: true },
    ];
    expect(step(runs, claim)).toEqual({ type: "release" });
    // The same after the app restarted, or on another device.
    expect(step(runs, null)).toEqual({ type: "release" });
  });

  it("goes on again once the continuation left the queue", () => {
    const runs = [run("stopped", "interrupted"), run("second", "cancelled", stopped)];
    expect(step(runs, claim)).toEqual(goOn);
  });

  it("still waits when only an older continuation is cancelled", () => {
    const runs = [run("stopped", "interrupted"), run("first", "cancelled", stopped)];
    expect(step(runs, null)).toEqual(goOn);
    expect(step(runs, claim)).toEqual({ type: "wait" });
  });

  it("replaces a queued continuation that a usage limit keeps in the queue", () => {
    const limited = run("stopped", "failed");
    const error = {
      id: TurnItemId.make("limit"),
      threadId: v2Projection.thread.id,
      runId: limited.id,
      nodeId: limited.rootNodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      type: "error" as const,
      status: "failed" as const,
      title: "Usage limit reached",
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      failure: {
        class: "usage_limit" as const,
        message: "Plan limit reached",
        code: null,
        retryable: null,
      },
    };
    const runs = [limited, run("second", "queued", stopped)];
    expect(nextResumeStep({ runs, turnItems: [error] }, stopped, null)).toEqual({
      ...goOn,
      replaces: ["second"],
    });
  });

  it("waits for a queue release to end, and forgets a claim on another run", () => {
    const release: ResumeClaim = { runId: null, messageId: MessageId.make("release") };
    expect(nextResumeStep(null, null, null)).toEqual({ type: "release" });
    expect(nextResumeStep(null, null, release)).toEqual({ type: "wait" });
    expect(step([run("stopped", "interrupted")], { ...claim, runId: RunId.make("other") })).toEqual(
      goOn,
    );
  });
});
