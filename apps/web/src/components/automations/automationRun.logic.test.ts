import type { AutomationGraph, WorkflowRunDetail, WorkflowStep } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  branchTaken,
  daysAgo,
  doneSteps,
  ranPath,
  ranStep,
  ranStopped,
  ranTrigger,
  stoppedOn,
  waitsForPerson,
} from "./automationRun.logic";

const graph: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [
    { id: "ok", title: "", type: "approval", question: [], onTimeout: "approve" },
    { id: "wait", title: "", type: "wait", duration: { amount: 1, unit: "hours" } },
    { id: "tell", title: "", type: "notify", message: [] },
    { id: "other", title: "", type: "notify", message: [] },
  ],
  links: [
    { from: "trigger", to: "ok" },
    { from: "ok", to: "wait", branch: "yes" },
    { from: "ok", to: "other", branch: "no" },
    { from: "wait", to: "tell" },
  ],
};
const [ok, wait, tell, other] = graph.steps as [
  (typeof graph.steps)[number],
  (typeof graph.steps)[number],
  (typeof graph.steps)[number],
  (typeof graph.steps)[number],
];

const step = (
  name: string,
  status: WorkflowStep["status"] = "completed",
  more: Partial<WorkflowStep> = {},
): WorkflowStep => ({
  name,
  kind: "step",
  status,
  attempts: 1,
  detail: null,
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: "2026-12-24T14:02:00.000Z",
  endedAt: status === "running" ? null : "2026-12-24T14:02:01.000Z",
  ...more,
});

const ran = (
  status: WorkflowRunDetail["run"]["status"],
  steps: ReadonlyArray<WorkflowStep>,
  detail: string | null = null,
): WorkflowRunDetail => ({
  run: {
    runId: "run-1",
    workflow: "automation:a1",
    version: 1,
    title: "Tri",
    status,
    detail,
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: "2026-12-24T14:02:00.000Z",
    updatedAt: "2026-12-24T14:02:01.000Z",
    endedAt: null,
  },
  steps,
  references: [],
});

const approved = [
  step("ok/open"),
  step("ok", "completed", { kind: "ask", result: { choice: "approve" } }),
  step("ok/close"),
];

it("follows a run from one step to the next as it goes", () => {
  const asked = ran("waiting", [step("ok/open"), step("ok", "running", { kind: "ask" })]);
  expect(ranStep(asked, ok).state).toBe("waiting");
  expect(ranPath(graph, asked, { from: "trigger" })).toBe("waiting");
  expect(ranPath(graph, asked, { from: "ok", branch: "yes" })).toBe("none");

  const resting = ran("waiting", [
    ...approved,
    step("wait/until", "completed", { result: "2026-12-24T15:02:00.000Z" }),
    step("wait", "running", { kind: "wait" }),
  ]);
  expect(ranStep(resting, ok).state).toBe("done");
  expect(ranStep(resting, wait)).toMatchObject({
    state: "waiting",
    until: "2026-12-24T15:02:00.000Z",
  });
  expect(ranPath(graph, resting, { from: "ok", branch: "yes" })).toBe("waiting");
  expect(ranPath(graph, resting, { from: "ok", branch: "no" })).toBe("none");
  expect(ranStep(resting, tell).state).toBe("none");
});

it("waits on the step that a paused workflow holds up, and no other", () => {
  const ship = { id: "ship", type: "workflow" } as const;
  const going = ran("waiting", [step("ship/start"), step("ship", "running", { kind: "wait" })]);
  expect(ranStep(going, ship).state).toBe("running");
  const held = { ...going, pausedBelow: [{ step: "ship", workflow: "build", runId: "run-2" }] };
  expect(ranStep(held, ship).state).toBe("waiting");
  expect(ranStep(held, tell).state).toBe("none");
});

it.each([
  { outcome: "cancelled", stopped: true },
  { outcome: "stopped", stopped: true },
  { outcome: "completed", stopped: false },
  { outcome: "skipped", stopped: false },
])("tells whether a workflow that ended $outcome was stopped", ({ outcome, stopped }) => {
  expect(ranStopped({ type: "workflow" }, { outcome })).toBe(stopped);
  expect(ranStopped({ type: "notify" }, { outcome })).toBe(false);
});

it.each([
  { name: "approved", result: { choice: "approve" }, branch: "yes" },
  { name: "refused", result: { choice: "refuse" }, branch: "no" },
  { name: "without an answer, as the step decides", result: null, branch: "yes" },
])("takes the path of an approval $name", ({ result, branch }) => {
  const detail = ran("completed", [step("ok", "completed", { result }), step("ok/close")]);
  expect(branchTaken(ok, ranStep(detail, ok))).toBe(branch);
});

it("says which step a run stopped on, and how many it had finished", () => {
  const stopped = ran("paused", [
    step("ok", "completed", { result: { choice: "refuse" } }),
    step("ok/close"),
    step("other", "failed", { attempts: 3, detail: "no answer" }),
  ]);
  expect(stoppedOn(graph, stopped)?.id).toBe("other");
  expect(doneSteps(graph, stopped)).toHaveLength(1);
  expect(ranPath(graph, stopped, { from: "ok", branch: "no" })).toBe("failed");
  expect(ranStep(stopped, other).failed?.attempts).toBe(3);
});

it("tells a step cut short by a stop from one that failed", () => {
  const cut = ran("cancelled", [step("ok", "failed", { detail: "cancelled" })]);
  expect(ranStep(cut, ok).state).toBe("cut");
  const failed = ran("cancelled", [step("ok", "failed", { detail: "no answer" })]);
  expect(ranStep(failed, ok).state).toBe("failed");
  const paused = ran("paused", [step("other", "running")]);
  expect(ranStep(paused, other).state).toBe("cut");
  expect(stoppedOn(graph, paused)).toBeNull();
});

it("stops on what started it when its description could not be read", () => {
  const failure = { code: "disconnected", service: "linear" };
  const unread = ran("paused", [step("trigger/body", "failed", { failure })]);
  expect(ranTrigger(unread).state).toBe("failed");
  expect(stoppedOn(graph, unread)).toEqual({ id: "trigger", failure });
  expect(ranTrigger(ran("running", [step("trigger/body")])).state).toBe("done");
  // No step uses its description: nothing was read.
  expect(ranTrigger(ran("running", [step("ok/open")])).state).toBe("done");
});

it("waits for a person only when it is one", () => {
  expect(waitsForPerson("waiting", "ok")).toBe(true);
  expect(waitsForPerson("waiting", "asks study")).toBe(true);
  for (const detail of ["agent study", "away study\nserveur", "sleep rest", "queue bots"]) {
    expect(waitsForPerson("waiting", detail)).toBe(false);
  }
  expect(waitsForPerson("waiting", "ok", "approval")).toBe(true);
  expect(waitsForPerson("waiting", "rest", "wait")).toBe(false);
  expect(waitsForPerson("waiting", "asks study", "bot")).toBe(true);
  expect(waitsForPerson("running", null)).toBe(false);
});

it("counts days by the calendar, not by hours", () => {
  const now = new Date(2026, 11, 24, 0, 30).getTime();
  expect(daysAgo(new Date(2026, 11, 24, 0, 5).toISOString(), now)).toBe(0);
  expect(daysAgo(new Date(2026, 11, 23, 23, 55).toISOString(), now)).toBe(1);
  expect(daysAgo(new Date(2026, 11, 21, 12, 0).toISOString(), now)).toBe(3);
});
