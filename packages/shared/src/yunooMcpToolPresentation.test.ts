import { describe, expect, it } from "vite-plus/test";

import {
  YUNOO_MCP_TOOL_NAMES,
  resolveYunooMcpSummaryAction,
  resolveYunooMcpToolPresentation,
} from "./yunooMcpToolPresentation.ts";

describe("resolveYunooMcpToolPresentation", () => {
  it("recognizes every yunoo tool across provider prefixes and completion suffixes", () => {
    for (const tool of YUNOO_MCP_TOOL_NAMES) {
      const presentation = resolveYunooMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__yunoo__",
        "mcp__yunoo__",
        "mcp__yunoo__",
        "yunoo.",
        "yunoo.",
        "yunoo-direct.",
        "mcp__yunoo_direct__",
        "yunoo/",
        "yunoo:",
        "mcp_yunoo_",
        "yunoo ",
        "yunoo · ",
      ]) {
        expect(resolveYunooMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveYunooMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveYunooMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveYunooMcpSummaryAction("mcp__yunoo__yunoo_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveYunooMcpSummaryAction("yunoo_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveYunooMcpSummaryAction("yunoo_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveYunooMcpSummaryAction("yunoo_thread_configure", {})).toBe("thread-configuration");
    expect(resolveYunooMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveYunooMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
