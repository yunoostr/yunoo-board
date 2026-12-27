import { AutomationId, type AutomationSummary, EnvironmentId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { hasProposals, needsOwner } from "./automations";

const entry = (extra: Partial<AutomationSummary>) => ({
  environmentId: EnvironmentId.make("mac"),
  automation: {
    id: AutomationId.make("a1"),
    name: "Tri",
    enabled: true,
    publishedVersion: 1,
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
    ...extra,
  },
});

const stopped = {
  status: "stopped",
  startedAt: "2026-12-21T09:00:00.000Z",
  endedAt: "2026-12-21T09:00:00.000Z",
  detail: null,
};

it("counts only what the inbox does not, and nothing paused", () => {
  expect(needsOwner(entry({ lastRun: stopped }))).toBe(true);
  // The inbox has an item for each of these: the dot does not count them a second time.
  expect(needsOwner(entry({ problem: "disconnected" }))).toBe(false);
  expect(needsOwner(entry({ problem: "missingLabel" }))).toBe(false);
  expect(needsOwner(entry({ problem: "unavailable" }))).toBe(false);
  expect(needsOwner(entry({ watching: false }))).toBe(false);
  expect(needsOwner(entry({ enabled: false, lastRun: stopped }))).toBe(false);
});

it("asks no proposals of a server older than them, nor of one with automations off", () => {
  const server = (automationsEnabled: boolean, automationProposals?: boolean) => ({
    settings: { automationsEnabled },
    environment: {
      capabilities: automationProposals === undefined ? {} : { automationProposals },
    },
  });
  expect(hasProposals(server(true, true))).toBe(true);
  expect(hasProposals(server(true))).toBe(false);
  expect(hasProposals(server(false, true))).toBe(false);
});
