import { ProviderInstanceId, RunId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ThreadRunSummary, ThreadRuntimeSummary } from "./models.ts";
import {
  resolveThreadStatusPillState,
  type ThreadStatusPillInput,
  type ThreadStatusPillState,
} from "./threadStatus.ts";

const idle: ThreadStatusPillInput = {
  hasActionableProposedPlan: false,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  interactionMode: "default",
  latestRun: null,
  runtime: null,
  connectionPhase: undefined,
  remoteWorking: false,
};

const runtime = (status: ThreadRuntimeSummary["status"]): ThreadRuntimeSummary => ({
  status,
  providerName: "Codex",
  providerInstanceId: ProviderInstanceId.make("codex"),
  activeRunId: null,
  lastError: null,
  updatedAt: "2026-12-10T10:00:00.000Z",
});

const run = (status: ThreadRunSummary["status"]): ThreadRunSummary => ({
  runId: RunId.make("run-1"),
  status,
  requestedAt: "2026-12-10T09:59:00.000Z",
  startedAt: "2026-12-10T10:00:00.000Z",
  completedAt: "2026-12-10T10:05:00.000Z",
  assistantMessageId: null,
});

const state = (status: ThreadStatusPillState["status"], pulse = false): ThreadStatusPillState => ({
  status,
  pulse,
});

const cases: ReadonlyArray<readonly [string, ThreadStatusPillInput, ThreadStatusPillState | null]> =
  [
    ["a pending approval", { ...idle, hasPendingApprovals: true }, state("approval")],
    [
      "a subagent request for approval",
      { ...idle, pendingSubagentRequest: "approval" },
      state("approval"),
    ],
    ["a pending question", { ...idle, hasPendingUserInput: true }, state("input")],
    [
      "a subagent request for input",
      { ...idle, pendingSubagentRequest: "user_input" },
      state("input"),
    ],
    [
      "an approval over a question",
      { ...idle, hasPendingApprovals: true, hasPendingUserInput: true },
      state("approval"),
    ],
    [
      "a question over a lost connection",
      {
        ...idle,
        hasPendingUserInput: true,
        runtime: runtime("running"),
        connectionPhase: "offline",
      },
      state("input"),
    ],
    [
      "a lost connection over work",
      { ...idle, runtime: runtime("running"), connectionPhase: "offline" },
      state("offline"),
    ],
    [
      "a connecting environment",
      { ...idle, runtime: runtime("running"), connectionPhase: "connecting" },
      state("connecting"),
    ],
    [
      "a reconnecting environment",
      { ...idle, runtime: runtime("running"), connectionPhase: "reconnecting" },
      state("reconnecting"),
    ],
    ["a running thread", { ...idle, runtime: runtime("running") }, state("working", true)],
    ["a waiting run", { ...idle, runtime: runtime("waiting") }, state("working", true)],
    ["a task of a linked environment", { ...idle, remoteWorking: true }, state("working", true)],
    ["a run being prepared", { ...idle, runtime: runtime("preparing") }, state("starting", true)],
    ["a run starting", { ...idle, runtime: runtime("starting") }, state("starting", true)],
    ["a run queued", { ...idle, runtime: runtime("queued") }, state("starting", true)],
    [
      "a run that waits on another thread",
      { ...idle, runtime: runtime("running"), blockedOnThreadWait: true },
      state("waiting"),
    ],
    [
      "background work that holds the thread",
      {
        ...idle,
        runtime: runtime("idle"),
        pendingBackgroundTasks: [{ taskId: "task-1", kind: "background_task", awaited: true }],
      },
      state("waiting"),
    ],
    [
      "an unseen failed run",
      { ...idle, latestRun: run("failed"), runtime: runtime("idle") },
      state("failed"),
    ],
    [
      "a failed run already visited",
      {
        ...idle,
        latestRun: run("failed"),
        runtime: runtime("idle"),
        lastVisitedAt: "2026-12-10T10:10:00.000Z",
      },
      null,
    ],
    [
      "a plan ready to review",
      {
        ...idle,
        interactionMode: "plan",
        latestRun: run("completed"),
        runtime: runtime("idle"),
        hasActionableProposedPlan: true,
        lastVisitedAt: "2026-12-10T10:10:00.000Z",
      },
      state("plan-ready"),
    ],
    [
      "a completed run not visited yet",
      {
        ...idle,
        latestRun: run("completed"),
        runtime: runtime("idle"),
        lastVisitedAt: "2026-12-10T10:00:00.000Z",
      },
      state("completed"),
    ],
    [
      "a completed run already visited",
      {
        ...idle,
        latestRun: run("completed"),
        runtime: runtime("idle"),
        lastVisitedAt: "2026-12-10T10:10:00.000Z",
      },
      null,
    ],
    ["a thread with nothing to show", idle, null],
  ];

describe("resolveThreadStatusPillState", () => {
  it.each(cases)("for %s", (_name, thread, expected) => {
    expect(resolveThreadStatusPillState(thread)).toEqual(expected);
  });
});
