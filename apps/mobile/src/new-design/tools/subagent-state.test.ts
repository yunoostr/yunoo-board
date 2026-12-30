import { RuntimeRequestId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { subagentState } from "./subagent-state";

const waiting = (kind: "user_input" | "command" | "auth_refresh") => ({
  pendingRuntimeRequest: {
    id: RuntimeRequestId.make("request"),
    kind,
    createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
  },
});

describe("subagentState", () => {
  it("puts what waits for the user before the work itself", () => {
    expect(subagentState({ status: "running", childShell: waiting("command") })).toEqual({
      dot: "input",
      needs: "approval",
    });
    expect(subagentState({ status: "running", childShell: waiting("user_input") })).toEqual({
      dot: "input",
      needs: "answer",
    });
    expect(subagentState({ status: "running", childShell: waiting("auth_refresh") }).dot).toBe(
      "working",
    );
  });

  it.each([
    ["pending", "working"],
    ["waiting", "working"],
    ["completed", "done"],
    ["failed", "failed"],
    ["cancelled", "stopped"],
    ["interrupted", "stopped"],
  ] as const)("shows %s as %s", (status, dot) => {
    expect(subagentState({ status, childShell: null })).toEqual({ dot, needs: null });
  });
});
