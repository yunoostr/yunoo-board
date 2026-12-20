import { buildThreadFeed } from "@yunoo/client-runtime/work-log/thread-feed";
import {
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { mFallback } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { latestActivityLabel } from "./ThreadWorkingRow.logic";

const threadId = ThreadId.make("thread-1");
const at = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");

function base(id: string, ordinal: number) {
  return {
    id: TurnItemId.make(id),
    threadId,
    runId: RunId.make("run-1"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
  };
}

const feedOf = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
  buildThreadFeed(
    items.map((item, position): OrchestrationV2ProjectedTurnItem => ({
      position,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: item.id,
      item,
    })),
  );

const user = (id: string, ordinal: number): OrchestrationV2TurnItem => ({
  ...base(id, ordinal),
  type: "user_message",
  messageId: MessageId.make(id),
  createdBy: "user",
  creationSource: "mobile",
  inputIntent: "turn_start",
  text: "Run checks",
  attachments: [],
});

const command = (id: string, ordinal: number, input: string): OrchestrationV2TurnItem => ({
  ...base(id, ordinal),
  type: "command_execution",
  input,
  output: "",
  exitCode: 0,
});

describe("latestActivityLabel", () => {
  it("names the last tool call of the turn", () => {
    const feed = feedOf([
      user("u1", 0),
      command("c1", 1, "git status"),
      command("c2", 2, "vp check"),
    ]);
    expect(latestActivityLabel(feed, mFallback)).toBe("vp check");
  });

  it("is null before the agent has done anything in the turn", () => {
    const feed = feedOf([user("u1", 0), command("c1", 1, "git status"), user("u2", 2)]);
    expect(latestActivityLabel(feed, mFallback)).toBeNull();
  });
});
