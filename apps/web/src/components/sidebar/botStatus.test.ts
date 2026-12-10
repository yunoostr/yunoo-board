import { ProviderInstanceId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { summarizeBotThreads } from "./botStatus";

const idle = {
  hasActionableProposedPlan: false,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  interactionMode: "default" as const,
  latestRun: null,
  runtime: null,
};
const working = {
  ...idle,
  runtime: {
    status: "running" as const,
    providerName: "Codex",
    providerInstanceId: ProviderInstanceId.make("codex"),
    activeRunId: null,
    lastError: null,
    updatedAt: "2026-12-10T10:00:00.000Z",
  },
};

describe("summarizeBotThreads", () => {
  it("counts running threads and threads waiting for a decision apart", () => {
    expect(summarizeBotThreads([])).toEqual({ running: 0, needsDecision: 0 });
    expect(
      summarizeBotThreads([
        working,
        { ...working, hasPendingApprovals: true },
        { ...idle, hasPendingUserInput: true },
        idle,
      ]),
    ).toEqual({ running: 1, needsDecision: 2 });
  });
});
