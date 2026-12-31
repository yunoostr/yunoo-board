import { describe, expect, it } from "vite-plus/test";

import { summarizeYunooToolCalls, type YunooToolSummaryCall } from "./yunooToolSummary.ts";

function completed(input: unknown, output?: unknown): YunooToolSummaryCall {
  return { input, output, outcome: "completed" };
}

describe("summarizeYunooToolCalls", () => {
  it("names the bot a message to a bot went to, and what kind it was", () => {
    const label = (type: string) =>
      summarizeYunooToolCalls("send-to-bot", [completed({ to: "Camille", type, subject: "s" })])
        .label;
    expect(label("handoff")).toBe("Sent a handoff to Camille");
    expect(label("question")).toBe("Asked Camille");
    expect(label("reply")).toBe("Replied to Camille");
    expect(
      summarizeYunooToolCalls("send-to-bot", [
        { input: { to: "Camille", type: "handoff" }, output: undefined, outcome: "failed" },
      ]).label,
    ).toBe("Tried to write to Camille");
  });

  it("names the bot a bot made", () => {
    const call = completed({ name: "Rosa", role: "Gardener" });
    expect(summarizeYunooToolCalls("create-bot", [call]).label).toBe("Created the bot Rosa");
    expect(summarizeYunooToolCalls("create-bot", [call, call]).label).toBe("Created 2 bots");
    expect(summarizeYunooToolCalls("create-bot", [{ ...call, outcome: "failed" }]).label).toBe(
      "Tried to create the bot Rosa",
    );
  });

  it("excludes failed and unfinished sends even if the provider reports completed", () => {
    const calls: YunooToolSummaryCall[] = [
      completed({ threadId: "success" }, { messageId: "ok", threadId: "success" }),
      completed(
        { threadId: "failed" },
        { isError: true, structuredContent: { threadId: "failed" } },
      ),
      completed({ threadId: "failed" }, [
        { type: "text", text: JSON.stringify({ _tag: "OrchestratorMcpFailure" }) },
      ]),
      { input: { threadId: "cancelled" }, output: undefined, outcome: "unfinished" },
    ];
    expect(summarizeYunooToolCalls("thread-send", calls)).toEqual({
      label: "Sent 1 message to 1 thread",
      failedCount: 2,
    });
    expect(summarizeYunooToolCalls("thread-send", [calls[1]!])).toEqual({
      label: "Tried to send 1 message to 1 thread",
      failedCount: 1,
    });
  });

  it("does not confuse a child's failure or wait timeout with failure of the orchestration call", () => {
    const failedChild = { taskId: "task-1", status: "failed", summary: "command not found" };
    expect(
      summarizeYunooToolCalls("delegate", [completed({}, failedChild), completed({}, failedChild)]),
    ).toEqual({
      label: "Delegated 1 task",
      failedCount: 0,
    });
    expect(
      summarizeYunooToolCalls(
        "task-status",
        Array.from({ length: 4 }, () => completed({ taskId: "task-1" }, failedChild)),
      ).label,
    ).toBe("Checked task status 4 times");
    expect(
      summarizeYunooToolCalls("thread-wait", [
        completed({ threadId: "thread-1" }, { threadId: "thread-1", timedOut: true }),
      ]),
    ).toEqual({
      label: "Waited on 1 thread",
      failedCount: 0,
    });
  });
});
