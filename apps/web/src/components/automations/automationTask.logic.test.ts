import { ProjectId, ScheduledTaskId, type ScheduledTaskSchedule, ThreadId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  accessWhenRun,
  type HeldTask,
  isInSamePlace,
  movedTo,
  type PromptStep,
  runsWith,
  startSchedule,
} from "./automationTask.logic";

const held = (
  threadId: string | null,
  workspaceStrategy: HeldTask["workspaceStrategy"] = { type: "root" },
): HeldTask => ({
  id: ScheduledTaskId.make("task"),
  projectId: ProjectId.make("p"),
  threadId: threadId === null ? null : ThreadId.make(threadId),
  workspaceStrategy,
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
const RELEASE = { type: "worktree", baseRef: "release" } as const;

describe("where a task runs once it is moved", () => {
  it.each([
    { from: "the project's folder", task: held(null), strategy: { type: "root" }, reads: false },
    // It ran in its thread's folder: out of it, the shared one is not taken unasked.
    { from: "a thread", task: held("t"), strategy: { type: "root" }, reads: true },
    {
      from: "a checkout of the old project",
      task: held(null),
      strategy: { type: "existing_worktree", worktreePath: "/old" },
      reads: true,
    },
    { from: "a branch of the old project", task: held(null), strategy: RELEASE, reads: true },
  ])("to another project, from $from, its branch to be read: $reads", (given) => {
    const from = step({ workspaceStrategy: given.strategy });
    const { needsBranch, next } = movedTo(given.task, from, { project: "q" });
    expect([next.project, needsBranch]).toEqual(["q", given.reads]);
  });

  it("back in the project it runs in, starts from what it does now", () => {
    const task = held(null, RELEASE);
    const trunk = { type: "worktree", baseRef: "trunk", startFromOrigin: true };
    const away = step({ project: "q", workspaceStrategy: trunk });
    expect(movedTo(task, away, { project: "p" })).toEqual({
      next: step({ workspaceStrategy: RELEASE }),
      needsBranch: false,
    });
    // Its thread is not where it goes on: the shared folder is not its own to take.
    const leaves = { ...away, threadMode: "new_thread" };
    expect(movedTo(held("t"), leaves, { project: "p" }).needsBranch).toBe(true);
    expect(movedTo(held("t"), away, { project: "p" })).toEqual({
      next: step(),
      needsBranch: false,
    });
  });

  it("tells a task moved since from one whose prompt alone changed", () => {
    const from = step({ workspaceStrategy: { ...RELEASE } });
    const typed = { ...from, prompt: "Typed since.", workspaceStrategy: { ...RELEASE } };
    expect(isInSamePlace(from, typed)).toBe(true);
    expect(isInSamePlace(from, { ...from, project: "q" })).toBe(false);
    expect(isInSamePlace(from, { ...from, threadMode: "new_thread" })).toBe(false);
    expect(isInSamePlace(from, { ...from, workspaceStrategy: { type: "root" } })).toBe(false);
  });

  it("keeps out of the shared folder once it leaves its thread, and only then", () => {
    const modes = (task: HeldTask, threadMode: string, from = step()) => {
      const { needsBranch, next } = movedTo(task, from, { threadMode });
      return [next.threadMode, next.workspaceStrategy, needsBranch];
    };
    const root = { type: "root" };
    expect(modes(held("t"), "new_thread")).toEqual(["new_thread", root, true]);
    expect(modes(held("t"), "fresh_session")).toEqual(["fresh_session", root, false]);
    expect(modes(held(null), "new_thread")).toEqual(["new_thread", root, false]);
    // Back in its thread, it runs where that thread does.
    const out = step({ threadMode: "new_thread", workspaceStrategy: RELEASE });
    expect(modes(held("t"), "continue", out)).toEqual(["continue", root, false]);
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
