import { ProjectId, ScheduledTaskId, type ScheduledTaskSchedule, ThreadId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  accessWhenRun,
  type HeldTask,
  inProject,
  inThreads,
  type PromptStep,
  runsWith,
  startSchedule,
} from "./automationTask.logic";

const held = (threadId: string | null): HeldTask => ({
  id: ScheduledTaskId.make("task"),
  projectId: ProjectId.make("p"),
  threadId: threadId === null ? null : ThreadId.make(threadId),
});
const step = (extra: Partial<PromptStep> = {}): PromptStep => ({
  id: "prompt",
  title: "",
  type: "prompt",
  prompt: "Write the report.",
  project: "p",
  threadMode: "continue",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
  runtimeMode: "full-access",
  ...extra,
});
const worktree = { type: "worktree", baseRef: "main", startFromOrigin: true };

describe("where a task runs once it is changed", () => {
  it.each([
    { from: "the project's folder", task: held(null), strategy: { type: "root" }, to: "root" },
    // It ran in its thread's folder: out of it, the shared one is not taken unasked.
    { from: "a thread", task: held("t"), strategy: { type: "root" }, to: "worktree" },
    {
      from: "a checkout of the old project",
      task: held(null),
      strategy: { type: "existing_worktree", worktreePath: "/old" },
      to: "worktree",
    },
    {
      from: "a branch of the old project",
      task: held(null),
      strategy: { type: "worktree", baseRef: "release" },
      to: "worktree",
    },
  ])("another project, from $from: $to", ({ strategy, task, to }) => {
    const next = inProject(task, step({ workspaceStrategy: strategy }), "q");
    expect(next.project).toBe("q");
    expect(next.workspaceStrategy).toEqual(to === "root" ? { type: "root" } : worktree);
  });

  it("changes nothing for the project it is in", () => {
    const same = step({ workspaceStrategy: { type: "existing_worktree", worktreePath: "/w" } });
    expect(inProject(held("t"), same, "p")).toBe(same);
  });

  it("keeps out of the shared folder once it leaves its thread, and only then", () => {
    const out = inThreads(held("t"), step(), "new_thread");
    expect([out.threadMode, out.workspaceStrategy]).toEqual(["new_thread", worktree]);
    expect(inThreads(held("t"), step(), "fresh_session").workspaceStrategy).toEqual({
      type: "root",
    });
    expect(inThreads(held(null), step(), "new_thread").workspaceStrategy).toEqual({ type: "root" });
  });
});

it("reads how a task runs while its prompt is empty, or one setting is of a newer version", () => {
  const read = runsWith(step({ prompt: "", runtimeMode: "newer" }));
  expect(read.access).toBeNull();
  expect(read.model?.model).toBe("gpt-5.4");
  expect(read.workspace).toEqual({ type: "root" });
});

it.each([
  { runs: "alone", bot: undefined, thread: undefined, access: "full-access" },
  { runs: "as its bot", bot: "auto-accept-edits", thread: undefined, access: "auto-accept-edits" },
  {
    runs: "in its thread",
    bot: undefined,
    thread: "approval-required",
    access: "approval-required",
  },
  { runs: "in a thread not read yet", bot: undefined, thread: null, access: null },
] as const)("says what a task may do when it runs $runs", ({ access, bot, thread }) => {
  expect(
    accessWhenRun(
      step(),
      bot === undefined ? undefined : { permissions: bot },
      thread === null || thread === undefined ? thread : { runtimeMode: thread },
    ),
  ).toBe(access);
});

it("starts another schedule in the time to come, and gives back the one that runs", () => {
  const now = Date.parse("2026-12-28T10:50:00.000Z");
  expect(startSchedule("once", null, now)).toEqual({
    type: "once",
    runAt: "2026-12-28T12:00:00.000Z",
  });
  const runs: ScheduledTaskSchedule = { type: "interval", everyMs: 90_000 };
  expect(startSchedule("interval", runs, now)).toBe(runs);
  expect(startSchedule("fixed_time", runs, now).type).toBe("fixed_time");
});
