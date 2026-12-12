import { describe, expect, it } from "vite-plus/test";

import { formatWorkspaceRelativePath } from "./filePathDisplay";

describe("formatWorkspaceRelativePath", () => {
  it("labels only relative paths, not Windows paths outside the workspace", () => {
    const workspaceRoot = "C:\\Users\\alice\\dev-stuff\\yunoo";
    expect(
      formatWorkspaceRelativePath("C:\\Users\\alice\\.claude\\settings.json:3", workspaceRoot),
    ).toBe("C:/Users/alice/.claude/settings.json:3");
    expect(formatWorkspaceRelativePath("D:/data/report.csv", workspaceRoot)).toBe(
      "D:/data/report.csv",
    );
    expect(formatWorkspaceRelativePath("src/app.ts", workspaceRoot)).toBe("yunoo/src/app.ts");
  });
});
