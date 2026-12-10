import { BotId, EnvironmentId, ProviderInstanceId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botThreads, summarizeBotThreads } from "./botStatus";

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

describe("botThreads", () => {
  it("lists the bot's threads in this environment, settled ones included", () => {
    const environmentId = EnvironmentId.make("local");
    const arthur = BotId.make("arthur");
    const thread = (name: string, fields: object = {}) => ({
      name,
      environmentId,
      settledAt: null,
      archivedAt: null,
      deletedAt: null,
      source: { botId: arthur },
      ...fields,
    });
    const threads = [
      thread("open"),
      thread("settled", { settledAt: "2026-12-10T10:00:00.000Z" }),
      thread("archived", { archivedAt: "2026-12-10T10:00:00.000Z" }),
      thread("deleted", { deletedAt: "2026-12-10T10:00:00.000Z" }),
      thread("other bot", { source: { botId: BotId.make("camille") } }),
      thread("no bot", { source: {} }),
      thread("elsewhere", { environmentId: EnvironmentId.make("remote") }),
    ];
    expect(botThreads(threads, environmentId, arthur).map((entry) => entry.name)).toEqual([
      "open",
      "settled",
    ]);
  });
});
