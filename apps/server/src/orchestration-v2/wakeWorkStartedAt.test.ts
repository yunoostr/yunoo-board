import { assert, it } from "@effect/vitest";
import {
  NodeId,
  type OrchestrationV2Notification,
  type OrchestrationV2Run,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";

import { wakeWorkStartedAt } from "./Orchestrator.ts";

const asked = DateTime.makeUnsafe("2026-12-31T09:00:00.000Z");
const previous = {
  id: RunId.make("run:previous"),
  threadId: ThreadId.make("thread"),
  ordinal: 1,
  requestedAt: asked,
  startedAt: asked,
} as OrchestrationV2Run;

const pullRequest = {
  host: "github.com",
  repository: "acme/shop",
  number: 7,
  watchStartedAt: "2026-12-31T09:00:00.000Z",
  headSha: null,
} as const;

const startOf = (source: OrchestrationV2Notification["source"], continues?: RunId) =>
  wakeWorkStartedAt(
    { runs: [previous], subagents: [] },
    {
      createdBy: "agent",
      creationSource: "server",
      notification: { source, outcome: "updated", summary: "Update" },
      restartContinuationOfRunId: continues,
    },
  ).workStartedAt;

it.each<{ readonly what: string; readonly source: OrchestrationV2Notification["source"] }>([
  { what: "a thread given to a bot", source: { kind: "system" } },
  { what: "a watched pull request that changed", source: { kind: "monitor", pullRequest } },
])("counts $what from its own start", ({ source }) => {
  assert.isUndefined(startOf(source));
});

it.each<{
  readonly what: string;
  readonly source: OrchestrationV2Notification["source"];
  readonly continues?: RunId;
}>([
  { what: "a command left running", source: { kind: "command" } },
  { what: "the agent's own monitor", source: { kind: "monitor" } },
  {
    what: "a delegated task",
    source: { kind: "delegated_task", taskIds: [NodeId.make("task")] },
  },
  {
    what: "a turn a restart cut short",
    source: { kind: "system" },
    continues: previous.id,
  },
])("counts $what from the work it continues", ({ source, continues }) => {
  assert.deepEqual(startOf(source, continues), asked);
});
