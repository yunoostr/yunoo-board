import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import {
  BOT_OWNERS_FOLDER_ERROR_CODE,
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
} from "@yunoo/contracts";
import type {
  OrchestrationV2ProviderFailure,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  OrchestrationV2RunAttempt,
  OrchestrationV2ThreadProjection,
  RunAttemptId,
  RunId,
} from "@yunoo/contracts";

import {
  isRetryableUnsentRun,
  unsentManualContinuationSource,
} from "./orchestrationV2ManualContinuation.ts";
import type { FailureScanTurnItem } from "./orchestrationV2ThreadError.ts";

const now = DateTime.makeUnsafe("2026-12-29T10:00:00.000Z");

// The source only reads id/manualContinuationOfRunId on runs, runId+attemptOrdinal+reason+id
// on attempts, and runAttemptId on turns, so the fixtures carry just those fields.
const run = (id: string, manualContinuationOfRunId?: string) =>
  ({ id, manualContinuationOfRunId }) as unknown as OrchestrationV2Run;

const attempt = (id: string, runId: string, ordinal: number, reason = "initial") =>
  ({ id, runId, attemptOrdinal: ordinal, reason }) as unknown as OrchestrationV2RunAttempt;

const turn = (runAttemptId: string | null) =>
  ({ runAttemptId: runAttemptId as RunAttemptId | null }) as OrchestrationV2ProviderTurn;

const projection = (
  runs: OrchestrationV2Run[],
  attempts: OrchestrationV2RunAttempt[],
  providerTurns: OrchestrationV2ProviderTurn[],
) =>
  ({ runs, attempts, providerTurns }) as Pick<
    OrchestrationV2ThreadProjection,
    "runs" | "attempts" | "providerTurns"
  >;

describe("unsentManualContinuationSource", () => {
  it("returns the source run when it never had an accepted attempt", () => {
    const source = run("src");
    expect(
      unsentManualContinuationSource(run("r2", "src" as RunId), projection([source], [], [])),
    ).toBe(source);
  });

  it("returns undefined once the source attempt was accepted", () => {
    const a1 = attempt("a1", "src", 1);
    expect(
      unsentManualContinuationSource(
        run("r2", "src" as RunId),
        projection([run("src")], [a1], [turn("a1")]),
      ),
    ).toBeUndefined();
  });

  it("returns the source when a steering restart ran after the accepted attempt", () => {
    const source = run("src");
    const a1 = attempt("a1", "src", 1);
    const a2 = attempt("a2", "src", 2, "steering_restart");
    expect(
      unsentManualContinuationSource(
        run("r2", "src" as RunId),
        projection([source], [a1, a2], [turn("a1")]),
      ),
    ).toBe(source);
  });

  it("ignores a steering restart that predates the accepted attempt", () => {
    const a1 = attempt("a1", "src", 1, "steering_restart");
    const a2 = attempt("a2", "src", 2);
    expect(
      unsentManualContinuationSource(
        run("r2", "src" as RunId),
        projection([run("src")], [a1, a2], [turn("a2")]),
      ),
    ).toBeUndefined();
  });

  it("walks a chain of manual continuations until a source that never delivered", () => {
    const root = run("root");
    const mid = run("mid", "root" as RunId);
    expect(
      unsentManualContinuationSource(run("r3", "mid" as RunId), projection([root, mid], [], [])),
    ).toBe(root);
  });

  it("treats a turn with promptDropped as unsent", () => {
    const source = run("src");
    const a1 = attempt("a1", "src", 1);
    const dropped = { ...turn("a1"), promptDropped: true as const };
    expect(
      unsentManualContinuationSource(
        run("r2", "src" as RunId),
        projection([source], [a1], [dropped]),
      ),
    ).toBe(source);
  });
});

describe("isRetryableUnsentRun", () => {
  const failed = (startedAt: OrchestrationV2Run["startedAt"], status = "failed") =>
    ({ id: "src", rootNodeId: "root", status, startedAt }) as unknown as OrchestrationV2Run;
  const failure = (fields: Partial<OrchestrationV2ProviderFailure> = {}, runId = "src") =>
    ({
      id: "item",
      type: "error",
      status: "failed",
      runId,
      nodeId: "root",
      ordinal: 1,
      updatedAt: now,
      failure: { class: "provider_error", message: "No", code: null, retryable: null, ...fields },
    }) as unknown as FailureScanTurnItem;
  const retryable = (
    source: OrchestrationV2Run,
    items: ReadonlyArray<FailureScanTurnItem> = [failure()],
    turns: ReturnType<typeof projection> = projection([source], [attempt("a1", "src", 1)], []),
  ) => isRetryableUnsentRun(source, { ...turns, turnItems: items });

  it("allows a run that failed before the agent got its message", () => {
    expect(retryable(failed(null))).toBe(true);
  });

  it("refuses a run that started, whatever it reported", () => {
    expect(retryable(failed(now))).toBe(false);
  });

  it.each([
    { name: "whose send a restart cut", trace: { sendStartedAt: now } },
    {
      name: "an older server had started before a restart",
      trace: { startedModes: { runtimeMode: "full-access", interactionMode: "default" } },
    },
  ] as const)("refuses a run $name, and a retry of it", ({ trace }) => {
    const source = failed(null);
    const cut = { ...attempt("a1", "src", 1), ...trace };
    expect(retryable(source, [failure()], projection([source], [cut], []))).toBe(false);
    // A later attempt that never got to send does not clear the doubt.
    const attempts = [cut, attempt("a2", "src", 2)];
    expect(retryable(source, [failure()], projection([source], attempts, []))).toBe(false);

    const retry = { ...source, id: "retry" as RunId, manualContinuationOfRunId: source.id };
    const again = [failure({}, "retry")];
    const runs = [source, retry];
    expect(retryable(retry, again, projection(runs, [cut, attempt("a2", "retry", 1)], []))).toBe(
      false,
    );
    expect(
      retryable(
        retry,
        again,
        projection(runs, [attempt("a1", "src", 1), attempt("a2", "retry", 1)], []),
      ),
    ).toBe(true);
  });

  it("refuses a run with a delivered turn", () => {
    const source = failed(null);
    expect(
      retryable(source, [failure()], projection([source], [attempt("a1", "src", 1)], [turn("a1")])),
    ).toBe(false);
  });

  it.each([
    { name: "a message that is too long", fields: { class: "validation_error" as const } },
    { name: "a failure marked as final", fields: { retryable: false } },
    { name: "a bot in its owner's folder", fields: { code: BOT_OWNERS_FOLDER_ERROR_CODE } },
    {
      name: "a workspace that was not prepared",
      fields: { code: ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE },
    },
  ])("refuses $name", ({ fields }) => {
    expect(retryable(failed(null), [failure(fields)])).toBe(false);
  });

  it("refuses a run that did not fail or did not say why", () => {
    expect(retryable(failed(null, "interrupted"))).toBe(false);
    expect(retryable(failed(null), [])).toBe(false);
  });
});
