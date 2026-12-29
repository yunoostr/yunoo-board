import { EnvironmentId, type WorkflowRun, type WorkflowRunsSnapshot } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  isSameWorkflowQuestions,
  readWorkflowQuestions,
  startableWorkflows,
} from "./codeWorkflows.ts";

const laptop = EnvironmentId.make("laptop");
/** What a server sends while no engine runs. */
const off: WorkflowRunsSnapshot = { workflows: [], runs: [], questions: [] };
const running: WorkflowRunsSnapshot = {
  workflows: [],
  runs: [{ runId: "r1", workflow: "publication" } as WorkflowRun],
  questions: [
    {
      runId: "r1",
      name: "ok",
      request: { title: "Publish?" },
      askedAt: "2026-12-28T09:00:00.000Z",
      thread: null,
    },
  ],
  definition: { revision: 1, problem: null },
};
const read = (
  isAllowed: boolean | undefined,
  snapshot: WorkflowRunsSnapshot | null,
  hasFailed = false,
) => {
  const { entries, ...state } = readWorkflowQuestions([
    { environmentId: laptop, isAllowed, snapshot, hasFailed },
  ]);
  return { ...state, asks: entries.map(({ item }) => item.run.runId) };
};
const nothing = { asks: [], loading: [], unread: [], stopped: [], cut: [] };

it("does not take the empty list of a stop for one that says nothing is asked", () => {
  expect(read(true, running)).toEqual({ ...nothing, asks: ["r1"] });
  expect(read(false, off)).toEqual({ ...nothing, stopped: [laptop] });
  // Allowed again before the engine runs: the list held is still that of the stop. One of the same
  // kind comes between two engines, when automations are turned on or off.
  expect(read(true, off)).toEqual({ ...nothing, loading: [laptop] });
  expect(read(true, running)).toEqual({ ...nothing, asks: ["r1"] });
});

it("tells a list that has yet to come from one that could not be read", () => {
  expect(read(true, null)).toEqual({ ...nothing, loading: [laptop] });
  expect(read(true, null, true)).toEqual({ ...nothing, unread: [laptop] });
  expect(read(undefined, null)).toEqual(nothing);
});

it("tells a question of a run that is paused, or no longer, from the same one before", () => {
  const listed = (status: WorkflowRun["status"]) => {
    const runs = running.runs.map((run) => ({ ...run, status }));
    const snapshot = { ...running, runs };
    return readWorkflowQuestions([
      { environmentId: laptop, isAllowed: true, snapshot, hasFailed: false },
    ]);
  };
  expect(isSameWorkflowQuestions(listed("waiting"), listed("running"))).toBe(true);
  expect(isSameWorkflowQuestions(listed("paused"), listed("waiting"))).toBe(false);
});

it("says when a list leaves questions out", () => {
  const cut = { ...running, unlisted: { runs: 0, questions: 2 } };
  expect(read(true, cut)).toEqual({ ...nothing, asks: ["r1"], cut: [laptop] });
});

it("lets a step start the workflows that a file defines, and says when none can be told", () => {
  const code = (name: string, isLoaded: boolean, isFileGone = false) => ({
    workflow: { name, version: 1, triggers: [], ...(isFileGone ? { isFileGone } : {}) },
    latest: null,
    needsYou: null,
    calls: [],
    hasRun: false,
    isLoaded,
  });
  const workflows = [code("report", true), code("deleted", true, true), code("before", false)];
  expect(startableWorkflows({ state: "read", workflows })).toEqual({
    names: ["report"],
    state: "read",
  });
  expect(startableWorkflows({ state: "unread", workflows: [] })).toEqual({
    names: [],
    state: "unread",
  });
  expect(startableWorkflows(undefined)).toEqual({ names: [], state: "none" });
});
