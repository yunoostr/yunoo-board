import type { ThreadPullRequestLink } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { threadIsAtWork, threadOutcome } from "./threadQueue.ts";

const LINKED = "2026-12-28T09:00:00.000Z";
const LATER = "2026-12-28T10:00:00.000Z";
const at = DateTime.makeUnsafe(LATER);

const link = (
  number: number,
  state: "open" | "merged" | "closed" | "unread",
  endedAt = LATER,
): ThreadPullRequestLink => ({
  host: "github.com",
  repository: "owner/repository",
  number,
  url: `https://github.com/owner/repository/pull/${number}`,
  source: "agent",
  linkedAt: LINKED,
  snapshot:
    state === "unread"
      ? null
      : {
          state,
          title: "Ship it",
          headBranch: "feature",
          baseBranch: "main",
          isDraft: false,
          updatedAt: LATER,
          syncedAt: LATER,
          closedAt: state === "open" ? null : endedAt,
          mergedAt: state === "merged" ? endedAt : null,
        },
  stack: null,
});

const BEFORE_IT_WAS_LINKED = "2026-12-01T00:00:00.000Z";
const idle = {
  pullRequests: [],
  settledOverride: null,
  archivedAt: null,
  deletedAt: null,
  status: "completed",
} satisfies Parameters<typeof threadOutcome>[0];

it.each([
  ["a finished turn", {}, "unfinished"],
  ["closed without a pull request", { settledOverride: "settled" }, "finished"],
  ["archived without a pull request", { archivedAt: at }, "finished"],
  ["merged, still open", { pullRequests: [link(1, "merged")] }, "finished"],
  [
    "closed with an open pull request",
    { settledOverride: "settled", pullRequests: [link(1, "open")] },
    "unfinished",
  ],
  [
    "a pull request nobody read yet",
    { settledOverride: "settled", pullRequests: [link(1, "unread")] },
    "unfinished",
  ],
  ["one merged, one open", { pullRequests: [link(1, "merged"), link(2, "open")] }, "unfinished"],
  ["one merged, one dropped", { pullRequests: [link(1, "merged"), link(2, "closed")] }, "finished"],
  [
    "closed unmerged",
    { settledOverride: "settled", pullRequests: [link(1, "closed")] },
    "pull_request_closed",
  ],
  [
    "a pull request merged before it was linked is only a reference",
    { pullRequests: [link(1, "merged", BEFORE_IT_WAS_LINKED)] },
    "unfinished",
  ],
  ["failed", { status: "failed" }, "failed"],
  ["failed, then closed by hand", { status: "failed", settledOverride: "settled" }, "finished"],
  ["deleted", { deletedAt: at, settledOverride: "settled" }, "deleted"],
  ["deleted after its merge", { deletedAt: at, pullRequests: [link(1, "merged")] }, "finished"],
] satisfies ReadonlyArray<
  [string, Partial<Parameters<typeof threadOutcome>[0]>, ReturnType<typeof threadOutcome>]
>)("tells whether a thread is finished: %s", (_name, thread, outcome) => {
  expect(threadOutcome({ ...idle, ...thread })).toBe(outcome);
});

it("gives a place back to a thread that asks the user or waits for another thread", () => {
  const running = {
    activityRunStatus: "running",
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    blockedOnThreadWait: false,
    deletedAt: null,
  } satisfies Parameters<typeof threadIsAtWork>[0];
  expect(threadIsAtWork(running)).toBe(true);
  expect(threadIsAtWork({ ...running, blockedOnThreadWait: true })).toBe(false);
  expect(threadIsAtWork({ ...running, activityRunStatus: null })).toBe(false);
});
