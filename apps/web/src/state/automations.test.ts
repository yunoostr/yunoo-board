import { AutomationId, type AutomationSummary, EnvironmentId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { needsOwner } from "./automations";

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

it("counts only what is fixed on the page, and nothing paused", () => {
  expect(needsOwner(entry({ lastRun: stopped }))).toBe(true);
  expect(needsOwner(entry({ problem: "disconnected" }))).toBe(true);
  expect(needsOwner(entry({ problem: "missingLabel" }))).toBe(true);
  // A service that does not answer comes back by itself; a paused one waits on nobody.
  expect(needsOwner(entry({ problem: "unavailable" }))).toBe(false);
  expect(needsOwner(entry({ watching: false }))).toBe(false);
  expect(needsOwner(entry({ enabled: false, lastRun: stopped }))).toBe(false);
});
