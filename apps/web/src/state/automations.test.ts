import {
  AutomationId,
  type AutomationProposalEnd,
  type AutomationProposalSummary,
  type AutomationSummary,
  BotId,
  EnvironmentId,
  ThreadId,
} from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { hasProposals, needsOwner, proposalsIn } from "./automations";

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

const here = ThreadId.make("here");
const botId = BotId.make("hugo");
const waits = (id: string, updatedAt: string, threadId = here): AutomationProposalSummary => ({
  id: AutomationId.make(id),
  isNew: true,
  name: id,
  botId,
  threadId,
  message: null,
  stamp: updatedAt,
  isStale: false,
  createdAt: updatedAt,
  updatedAt,
  trigger: "time",
  triggerProject: null,
  steps: ["notify"],
});
const decided = (id: string, at: string, threadId = here): AutomationProposalEnd => ({
  id: AutomationId.make(id),
  botId,
  threadId,
  outcome: "applied",
  at,
});
const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map(({ id }) => id);

it("gives a thread what was prepared in it, the latest first, and nothing of another's", () => {
  const elsewhere = ThreadId.make("elsewhere");
  const found = proposalsIn(
    {
      proposals: [
        waits("old", "2026-12-20T09:00:00.000Z"),
        waits("other", "2026-12-22T09:00:00.000Z", elsewhere),
        waits("new", "2026-12-21T09:00:00.000Z"),
      ],
      ended: [
        decided("first", "2026-12-20T09:00:00.000Z"),
        decided("not here", "2026-12-20T09:00:00.000Z", elsewhere),
        decided("last", "2026-12-21T09:00:00.000Z"),
      ],
    },
    here,
  );
  expect(ids(found.waiting)).toEqual(["new", "old"]);
  expect(ids(found.ended)).toEqual(["last", "first"]);
});

it("leaves out what was decided before a time, and what waits again since", () => {
  const { ended, waiting } = proposalsIn(
    {
      proposals: [waits("again", "2026-12-23T09:00:00.000Z")],
      ended: [
        decided("again", "2026-12-22T09:00:00.000Z"),
        decided("before", "2026-12-20T09:00:00.000Z"),
        decided("after", "2026-12-22T09:00:00.000Z"),
      ],
    },
    here,
    "2026-12-21T09:00:00.000Z",
  );
  expect(ids(waiting)).toEqual(["again"]);
  expect(ids(ended)).toEqual(["after"]);
});
