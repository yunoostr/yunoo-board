import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  RunId,
  ThreadId,
  type ThreadPullRequestLink,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { type EnvironmentThreadShell, presentThreadShell } from "./models.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { resolveThreadDot, type ThreadDot, threadDotLabel } from "./threadDot.ts";

const AT = "2026-12-28T10:00:00.000Z";
const at = DateTime.makeUnsafe(AT);

/** A thread the way the server sends it, read the way every client reads it. */
const present = (
  fields: Partial<OrchestrationV2ThreadShell>,
  client: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell => ({
  ...presentThreadShell(EnvironmentId.make("primary"), { ...v2ThreadShell, ...fields }),
  ...client,
});

const run = (
  status: OrchestrationV2ThreadShell["status"],
): Partial<OrchestrationV2ThreadShell> => ({
  latestRunId: RunId.make("run-1"),
  status,
  latestRunCompletedAt: status === "running" ? null : at,
});
const answered = run("completed");

const pullRequest = (
  state: "open" | "draft" | "merged" | "closed" | "unread",
  number = 1,
): ThreadPullRequestLink => ({
  host: "github.com",
  repository: "owner/repository",
  number,
  url: `https://github.com/owner/repository/pull/${number}`,
  source: "agent",
  linkedAt: "2026-12-28T09:00:00.000Z",
  stack: null,
  snapshot:
    state === "unread"
      ? null
      : {
          state: state === "draft" ? "open" : state,
          title: "Ship it",
          headBranch: "feature",
          baseBranch: "main",
          isDraft: state === "draft",
          updatedAt: AT,
          syncedAt: AT,
          closedAt: state === "merged" || state === "closed" ? AT : null,
          mergedAt: state === "merged" ? AT : null,
        },
});

const queue = (
  hold: NonNullable<OrchestrationV2ThreadShell["queue"]>["hold"],
): Partial<OrchestrationV2ThreadShell> => ({ queue: { queuedAt: AT, waitsFor: [], hold } });

const awaited: Partial<OrchestrationV2ThreadShell> = {
  pendingBackgroundTasks: [{ taskId: "subagent-1", kind: "subagent" }],
};
const plan: Partial<OrchestrationV2ThreadShell> = {
  interactionMode: "plan",
  hasActionableProposedPlan: true,
};

describe("resolveThreadDot", () => {
  it.each<[string, EnvironmentThreadShell, ThreadDot]>([
    ["a question", present(answered, { hasPendingUserInput: true }), "input"],
    ["an approval", present(answered, { hasPendingApprovals: true }), "input"],
    ["a subagent's question", present(answered, { pendingSubagentRequest: "user_input" }), "input"],
    ["a plan to approve", present({ ...answered, ...plan }), "input"],
    ["a plan while the agent works again", present({ ...run("running"), ...plan }), "working"],
    [
      "a plan left in a settled thread",
      present({ ...answered, ...plan, settledOverride: "settled" }),
      "done",
    ],
    ["a failed run", present(run("failed")), "failed"],
    [
      "a failed run the user has seen",
      present({ ...run("failed"), lastVisitedAt: DateTime.add(at, { hours: 1 }) }),
      "failed",
    ],
    [
      "a start the server refused",
      present(queue({ type: "start_failed", message: "No such model" })),
      "failed",
    ],
    ["a run being set up", present(run("preparing")), "working"],
    ["a run waiting to start", present(run("queued")), "working"],
    ["a run", present(run("running")), "working"],
    [
      "a run that waits for a thread",
      present({ ...run("running"), blockedOnThreadWait: true }),
      "working",
    ],
    ["a turn that ended before its subagents", present({ ...answered, ...awaited }), "working"],
    ["work in a linked environment", present(answered, { remoteWorking: true }), "working"],
    ["a thread that waits for a place", present(queue({ type: "place" })), "queued"],
    [
      "a thread that waits for others",
      present(queue({ type: "threads", threadIds: [ThreadId.make("other")] })),
      "queued",
    ],
    [
      "a thread whose awaited thread failed",
      present(
        queue({
          type: "blocked",
          blockers: [{ threadId: ThreadId.make("other"), reason: "failed" }],
        }),
      ),
      "queued",
    ],
    ["a thread taken out of the queue", present(queue({ type: "removed" })), "stopped"],
    [
      "a merged pull request",
      present({ ...answered, pullRequests: [pullRequest("merged")] }),
      "done",
    ],
    ["a settled thread", present({ ...answered, settledOverride: "settled" }), "done"],
    [
      "an open pull request",
      present({ ...answered, pullRequests: [pullRequest("open")] }),
      "review",
    ],
    [
      "a settled thread whose pull request is still open",
      present({
        ...answered,
        settledOverride: "settled",
        pullRequests: [pullRequest("open")],
      }),
      "review",
    ],
    [
      "one pull request merged, one open",
      present({ ...answered, pullRequests: [pullRequest("merged"), pullRequest("open", 2)] }),
      "review",
    ],
    [
      "a draft pull request",
      present({ ...answered, pullRequests: [pullRequest("draft")] }),
      "replied",
    ],
    [
      "a pull request nobody read yet",
      present({ ...answered, pullRequests: [pullRequest("unread")] }),
      "replied",
    ],
    [
      "a pull request closed without a merge",
      present({ ...answered, pullRequests: [pullRequest("closed")] }),
      "replied",
    ],
    ["a run the user stopped", present(run("interrupted")), "stopped"],
    ["a run canceled before it started", present(run("cancelled")), "stopped"],
    ["an answer", present(answered), "replied"],
  ])("%s", (_name, thread, dot) => {
    expect(resolveThreadDot(thread).dot).toBe(dot);
  });

  // Each thread is in its own state and in every later one that can be true with it.
  it.each<[string, EnvironmentThreadShell, ThreadDot]>([
    [
      "input over a failure, work, a merge",
      present(
        { ...run("failed"), ...awaited, pullRequests: [pullRequest("merged")] },
        { hasPendingUserInput: true },
      ),
      "input",
    ],
    [
      "a failure over work left running and a merge",
      present({ ...run("failed"), ...awaited, pullRequests: [pullRequest("merged")] }),
      "failed",
    ],
    [
      "work over a merge",
      present({ ...run("running"), pullRequests: [pullRequest("merged")] }),
      "working",
    ],
    [
      "work over a pull request in review",
      present({ ...run("running"), pullRequests: [pullRequest("open")] }),
      "working",
    ],
    [
      "the queue over a pull request in review",
      present({ ...queue({ type: "place" }), pullRequests: [pullRequest("open")] }),
      "queued",
    ],
    [
      "a merge over a stopped run",
      present({ ...run("interrupted"), pullRequests: [pullRequest("merged")] }),
      "done",
    ],
    [
      "a review over a stopped run",
      present({ ...run("interrupted"), pullRequests: [pullRequest("open")] }),
      "review",
    ],
  ])("puts %s", (_name, thread, dot) => {
    expect(resolveThreadDot(thread).dot).toBe(dot);
  });

  // regression: the server starts no settled thread, yet the dot still said it was in line
  it("takes a settled thread out of the line, and puts it back once reopened", () => {
    const dot = (fields: Partial<OrchestrationV2ThreadShell>) =>
      resolveThreadDot(present({ ...queue({ type: "place" }), ...fields })).dot;
    expect(dot({ settledOverride: "settled" })).toBe("done");
    expect(dot({ settledOverride: "settled", pullRequests: [pullRequest("open")] })).toBe("review");
    expect(dot({ settledOverride: "active" })).toBe("queued");
  });

  it("follows a settle this device has not sent yet", () => {
    expect(resolveThreadDot(present(answered, { settledOverride: "settled" })).dot).toBe("done");
  });
});

describe("threadDotLabel", () => {
  const label = (thread: EnvironmentThreadShell) => threadDotLabel(resolveThreadDot(thread));

  it("names the state, and why a usage limit stopped the thread", () => {
    expect(label(present(answered))).toBe("Replied");
    expect(label(present(run("failed")))).toBe("Failed");
    expect(label(present({ ...run("failed"), lastErrorClass: "usage_limit" }))).toBe(
      "Failed: usage limit reached",
    );
  });

  it("does not claim an answer in a thread that never ran", () => {
    expect(label(present({}))).toBe("Not started");
  });

  it("keeps the last known state of a thread out of reach, and says so", () => {
    const thread = present(run("running"), { connectionPhase: "offline" });
    expect(resolveThreadDot(thread)).toMatchObject({ dot: "working", connection: "offline" });
    expect(label(thread)).toBe("Working, Offline");
  });
});
