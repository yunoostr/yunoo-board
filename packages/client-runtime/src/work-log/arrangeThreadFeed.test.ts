import {
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
  type OrchestrationV2TurnItemStatus,
} from "@yunoo/contracts";
import type { ToolCallVisibility } from "@yunoo/contracts/settings";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  arrangeThreadFeed,
  LIVE_STATUS_ROW_ID,
  LIVE_WORK_KEY,
  type ArrangedFeedEntry,
} from "./arrangeThreadFeed.ts";
import {
  buildThreadFeed,
  deriveThreadFeedPresentation,
  feedRowOutcome,
  messageFoldRunId,
  type ThreadFeedLatestRun,
} from "./threadFeed.ts";

const threadId = ThreadId.make("thread-1");
const at = (second: number) => `2026-06-20T00:00:${String(second).padStart(2, "0")}.000Z`;

function base(
  id: string,
  second: number,
  run: string,
  status: OrchestrationV2TurnItemStatus = "completed",
) {
  const time = DateTime.makeUnsafe(at(second));
  return {
    id: TurnItemId.make(id),
    threadId,
    runId: RunId.make(run),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: second,
    status,
    title: null,
    startedAt: time,
    completedAt: status === "completed" ? time : null,
    updatedAt: time,
  };
}

const user = (id: string, second: number, run: string, steer = false): OrchestrationV2TurnItem => ({
  ...base(id, second, run),
  type: "user_message",
  messageId: MessageId.make(id),
  createdBy: "user",
  creationSource: "mobile",
  inputIntent: steer ? "steer" : "turn_start",
  text: id,
  attachments: [],
});

const reply = (
  id: string,
  second: number,
  run: string,
  streaming = false,
): OrchestrationV2TurnItem => ({
  ...base(id, second, run, streaming ? "running" : "completed"),
  type: "assistant_message",
  messageId: MessageId.make(id),
  text: id,
  streaming,
});

const command = (
  id: string,
  second: number,
  run: string,
  status: OrchestrationV2TurnItemStatus = "completed",
): OrchestrationV2TurnItem => ({
  ...base(id, second, run, status),
  type: "command_execution",
  input: "vp check",
  output: "ok",
  exitCode: 0,
});

const thought = (
  id: string,
  second: number,
  run: string,
  text: string,
  streaming = false,
): OrchestrationV2TurnItem => ({
  ...base(id, second, run, streaming ? "running" : "completed"),
  type: "reasoning",
  text,
  streaming,
});

const subagent = (
  id: string,
  second: number,
  run: string,
  status: OrchestrationV2TurnItemStatus,
): OrchestrationV2TurnItem => ({
  ...base(id, second, run, status),
  type: "subagent",
  subagentId: NodeId.make(id),
  origin: "provider_native",
  driver: ProviderDriverKind.make("claudeAgent"),
  providerInstanceId: ProviderInstanceId.make("claudeAgent"),
  childThreadId: null,
  prompt: id,
  result: null,
});

const compaction = (
  id: string,
  second: number,
  run: string,
  status: OrchestrationV2TurnItemStatus,
): OrchestrationV2TurnItem => ({
  ...base(id, second, run, status),
  type: "compaction",
  driver: ProviderDriverKind.make("claudeAgent"),
  beforeTokenCount: 100_000,
});

const running = (run: string, extra: Partial<ThreadFeedLatestRun> = {}): ThreadFeedLatestRun => ({
  runId: RunId.make(run),
  status: "running",
  startedAt: at(0),
  completedAt: null,
  ...extra,
});

const done = (run: string): ThreadFeedLatestRun => ({
  runId: RunId.make(run),
  status: "completed",
  startedAt: at(0),
  completedAt: at(30),
});

function arrange(
  items: ReadonlyArray<OrchestrationV2TurnItem>,
  latestRun: ThreadFeedLatestRun,
  options: {
    readonly expanded?: ReadonlyArray<RunId>;
    readonly visibility?: ToolCallVisibility;
    readonly hasBot?: boolean;
  } = {},
): ReadonlyArray<ArrangedFeedEntry> {
  const feed = buildThreadFeed(
    items.map((item, position) => ({
      position,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: item.id,
      item,
    })),
  );
  const isWorking = latestRun.completedAt === null;
  const expandedRunIds = new Set(options.expanded);
  const toolCallVisibility = options.visibility ?? "showAll";
  const rows = deriveThreadFeedPresentation(
    feed,
    latestRun,
    expandedRunIds,
    new Set(),
    isWorking ? at(0) : null,
    false,
    undefined,
    { toolCallVisibility, revealedMessageId: null },
  );
  return arrangeThreadFeed(rows, {
    feed,
    latestRun,
    isWorking,
    activeWorkStartedAt: isWorking ? at(0) : null,
    expandedRunIds,
    toolCallVisibility,
    hasBot: options.hasBot ?? false,
  });
}

const kinds = (rows: ReadonlyArray<ArrangedFeedEntry>) => rows.map((row) => row.type);
const live = (rows: ReadonlyArray<ArrangedFeedEntry>) => {
  const row = rows.at(-1);
  if (row?.type !== "live-status") throw new Error("the last row is not the live line");
  return row;
};

describe("a turn under way", () => {
  const items = [
    user("ask", 0, "run-1"),
    command("first", 1, "run-1"),
    reply("note", 2, "run-1"),
    command("second", 3, "run-1", "running"),
  ];

  it("shows messages and one last line, without the steps", () => {
    const rows = arrange(items, running("run-1"));
    expect(kinds(rows)).toEqual(["message", "message", "live-status"]);
    expect(live(rows)).toMatchObject({
      id: LIVE_STATUS_ROW_ID,
      startedAt: at(0),
      workExpanded: false,
      activity: { step: { itemType: "command_execution" } },
    });
  });

  it("keeps the same rows while steps follow each other", () => {
    const ids = arrange(items, running("run-1")).map((row) => row.id);
    for (const extra of [1, 2, 3]) {
      const steps = Array.from({ length: extra }, (_, index) =>
        command(`more-${index}`, 4 + index, "run-1"),
      );
      expect(arrange([...items, ...steps], running("run-1")).map((row) => row.id)).toEqual(ids);
    }
  });

  it("gives every step back in one tap", () => {
    const rows = arrange(items, running("run-1"), { expanded: [LIVE_WORK_KEY] });
    expect(kinds(rows)).toEqual([
      "message",
      "activity-group",
      "message",
      "activity-group",
      "live-status",
    ]);
    expect(live(rows).workExpanded).toBe(true);
  });

  it("keeps its timer in zen, until the turn ends", () => {
    const zen = (latestRun: ThreadFeedLatestRun) =>
      live(arrange(items, latestRun, { visibility: "zen" })).startedAt;
    expect(zen(running("run-1"))).toBe(at(0));
    expect(zen(running("run-1", { turnEnded: true }))).toBeNull();
  });

  it("offers nothing to open before the first step", () => {
    const rows = arrange([user("ask", 0, "run-1")], running("run-1"));
    expect(live(rows)).toMatchObject({ workExpanded: null, activity: {} });
  });

  it("never hides an error or a notice", () => {
    const failure: OrchestrationV2TurnItem = {
      ...base("broken", 5, "run-1", "failed"),
      type: "error",
      failure: { class: "provider_error", message: "Provider error", retryable: false },
    } as never;
    const notice: OrchestrationV2TurnItem = {
      ...base("notice", 6, "run-1"),
      type: "system_notice",
      message: "Notice",
    };
    const rows = arrange([...items, failure, notice], running("run-1"));
    expect(kinds(rows)).toEqual([
      "message",
      "message",
      "activity-group",
      "activity-group",
      "live-status",
    ]);
  });

  it("reads subagents launched together as one list", () => {
    const rows = arrange(
      [
        user("ask", 0, "run-1"),
        subagent("requests", 1, "run-1", "running"),
        command("between", 2, "run-1"),
        subagent("evenings", 3, "run-1", "failed"),
      ],
      running("run-1"),
    );
    expect(kinds(rows)).toEqual(["message", "activity-group", "live-status"]);
    expect(rows[1]?.type === "activity-group" ? rows[1].activities : []).toHaveLength(2);
  });

  it("speaks for a running compaction, whose divider waits for the end", () => {
    const compact = (status: OrchestrationV2TurnItemStatus) =>
      arrange([...items, compaction("compact", 5, "run-1", status)], running("run-1"));
    expect(kinds(compact("running"))).toEqual(["message", "message", "live-status"]);
    expect(live(compact("running")).compactionId).not.toBeNull();
    expect(kinds(compact("completed"))).toEqual([
      "message",
      "message",
      "activity-group",
      "live-status",
    ]);
    expect(live(compact("completed")).compactionId).toBeNull();
  });

  it("leaves a compact command to its divider, unless a bot keeps its face there", () => {
    const prompt = { ...user("ask", 0, "run-1"), text: "/compact" } as OrchestrationV2TurnItem;
    const compact = [prompt, compaction("compact", 1, "run-1", "running")];
    expect(kinds(arrange(compact, running("run-1")))).toEqual(["activity-group"]);
    expect(kinds(arrange(compact, running("run-1"), { hasBot: true }))).toEqual(["live-status"]);
  });
});

describe("what the last line says", () => {
  const ask = user("ask", 0, "run-1");
  const activity = (
    items: ReadonlyArray<OrchestrationV2TurnItem>,
    latestRun = running("run-1"),
    visibility?: ToolCallVisibility,
  ) => live(arrange([ask, ...items], latestRun, visibility ? { visibility } : {})).activity;

  it("prefers the newest short thought to the step under way", () => {
    expect(
      activity([
        thought("t1", 1, "run-1", "I look at the requests. Then I compare."),
        command("step", 2, "run-1"),
      ]),
    ).toEqual({ thought: "I look at the requests" });
  });

  it("does not name a step to a reader who hides tool calls", () => {
    expect(activity([command("step", 2, "run-1")], running("run-1"), "hideAll")).toEqual({});
  });

  it("does not repeat a thought older than the last message", () => {
    expect(
      activity([thought("t1", 1, "run-1", "I look at the requests."), reply("note", 2, "run-1")]),
    ).toEqual({});
  });

  it("leaves the floor to the reply while it is written", () => {
    expect(activity([reply("answer", 2, "run-1", true)])).toEqual({ replying: true });
  });

  it("counts the subagents that outlive the turn", () => {
    expect(
      activity(
        [
          subagent("requests", 1, "run-1", "running"),
          subagent("evenings", 2, "run-1", "completed"),
          reply("answer", 3, "run-1"),
        ],
        running("run-1", { turnEnded: true }),
      ),
    ).toEqual({ ended: true, waitingOn: 1 });
  });
});

describe("a settled turn", () => {
  const items = [
    user("ask", 0, "run-1"),
    command("first", 1, "run-1"),
    reply("note", 2, "run-1"),
    command("second", 3, "run-1"),
    reply("answer", 4, "run-1"),
  ];
  const runId = RunId.make("run-1");

  it("carries its work on the reply", () => {
    const rows = arrange(items, done("run-1"));
    expect(rows.map((row) => row.id)).toEqual(["ask", "answer"]);
    expect(rows[1]).toMatchObject({ workFold: { runId, expanded: false } });
  });

  it("opens the work under the reply, without losing a step", () => {
    const rows = arrange(items, done("run-1"), { expanded: [runId] });
    expect(kinds(rows)).toEqual([
      "message",
      "message",
      "activity-group",
      "message",
      "activity-group",
    ]);
    expect(rows[1]?.id).toBe("answer");
  });

  it("keeps the reply's own row when nothing changed", () => {
    const feed = buildThreadFeed(
      items.map((item, position) => ({
        position,
        visibility: "local",
        sourceThreadId: threadId,
        sourceItemId: item.id,
        item,
      })),
    );
    const read = () =>
      arrangeThreadFeed(deriveThreadFeedPresentation(feed, done("run-1"), new Set()), {
        feed,
        latestRun: done("run-1"),
        isWorking: false,
        activeWorkStartedAt: null,
        expandedRunIds: new Set(),
        toolCallVisibility: "showAll",
        hasBot: false,
      });
    const [first, second] = [read(), read()];
    expect(second.every((row, index) => row === first[index])).toBe(true);
  });

  it("keeps the fold where the work was when no reply followed", () => {
    const rows = arrange(
      [
        user("ask", 0, "run-1"),
        command("first", 1, "run-1"),
        user("next", 5, "run-2"),
        reply("answer", 6, "run-2"),
      ],
      done("run-2"),
    );
    expect(kinds(rows)).toEqual(["message", "run-fold", "message", "message"]);
  });

  it("keeps a failed subagent in sight, with the ones beside it", () => {
    const rows = arrange(
      [
        user("ask", 0, "run-1"),
        command("first", 1, "run-1"),
        subagent("requests", 2, "run-1", "completed"),
        subagent("evenings", 3, "run-1", "failed"),
        command("second", 4, "run-1"),
        reply("answer", 5, "run-1"),
      ],
      done("run-1"),
    );
    expect(kinds(rows)).toEqual(["message", "activity-group", "message"]);
    expect(
      rows[1]?.type === "activity-group"
        ? rows[1].activities.map((activity) => activity.projectedItem.item.id)
        : [],
    ).toEqual(["requests", "evenings"]);
    expect(rows[2]).toMatchObject({ workFold: { runId: "run-1" } });
  });

  it("finds the fold a steered reply carries", () => {
    const steered = [
      user("ask", 0, "run-1"),
      command("first", 1, "run-1"),
      user("steer", 2, "run-1", true),
      command("second", 3, "run-1"),
      reply("answer", 4, "run-1"),
    ];
    const rows = arrange(steered, done("run-1"));
    expect(kinds(rows)).toEqual(["message", "run-fold", "message", "message"]);
    const feed = buildThreadFeed(
      steered.map((item, position) => ({
        position,
        visibility: "local",
        sourceThreadId: threadId,
        sourceItemId: item.id,
        item,
      })),
    );
    expect(messageFoldRunId(feed, "answer", rows)).toBe("run-1:steer:steer");
  });

  it("carries its work on the reply of an imported turn, which has no run", () => {
    const imported = [
      ...items,
      user("ask-2", 5, "run-1"),
      command("third", 6, "run-1"),
      reply("answer-2", 7, "run-1"),
    ].map((item): OrchestrationV2TurnItem => ({ ...item, runId: null }));
    const fold = RunId.make("runless:ask");
    const rows = arrange(imported, done("run-9"));
    expect(rows.map((row) => row.id)).toEqual(["ask", "answer", "ask-2", "answer-2"]);
    expect(rows[1]).toMatchObject({ workFold: { runId: fold } });
    expect(rows[3]).toMatchObject({ workFold: { runId: "runless:ask-2" } });
    const opened = arrange(imported, done("run-9"), { expanded: [fold] });
    expect(kinds(opened)).toEqual([
      "message",
      "message",
      "activity-group",
      "message",
      "activity-group",
      "message",
      "message",
    ]);
    expect(opened[1]?.id).toBe("answer");
  });

  it("stays put while the next turn works", () => {
    const rows = arrange(
      [...items, user("next", 5, "run-2"), command("third", 6, "run-2", "running")],
      running("run-2"),
    );
    expect(rows.map((row) => row.id)).toEqual(["ask", "answer", "next", LIVE_STATUS_ROW_ID]);
    expect(rows[1]).toMatchObject({ workFold: { runId } });
  });
});

describe("how a run ends", () => {
  const failure = (id: string, second: number, run: string): OrchestrationV2TurnItem => ({
    ...base(id, second, run, "failed"),
    type: "error",
    failure: { class: "provider_error", message: "Provider error", code: null, retryable: false },
  });
  const stop = (id: string, second: number, run: string): OrchestrationV2TurnItem => ({
    ...base(id, second, run, "interrupted"),
    type: "run_interrupt_result",
    message: "Stopped by user",
  });
  const ended = (run: string, status: "failed" | "interrupted"): ThreadFeedLatestRun => ({
    ...done(run),
    status,
  });
  const outcomes = (rows: ReadonlyArray<ArrangedFeedEntry>) =>
    rows.flatMap((row) => {
      const outcome = feedRowOutcome(row);
      return outcome === null || row.type === "live-status"
        ? []
        : [{ type: outcome.projectedItem.item.type, nothingAbove: row.nothingAbove === true }];
    });

  it("gives an error a row of its own, which knows whether work stands above it", () => {
    const failed = ended("run-1", "failed");
    expect(outcomes(arrange([user("ask", 0, "run-1"), failure("e", 1, "run-1")], failed))).toEqual([
      { type: "error", nothingAbove: true },
    ]);
    for (const work of [command("work", 1, "run-1"), reply("work", 1, "run-1")]) {
      expect(
        outcomes(arrange([user("ask", 0, "run-1"), work, failure("e", 2, "run-1")], failed)),
      ).toEqual([{ type: "error", nothingAbove: false }]);
    }
    // The steer is right above the error, but the work before it is not lost.
    expect(
      outcomes(
        arrange(
          [
            user("ask", 0, "run-1"),
            command("work", 1, "run-1"),
            user("steer", 2, "run-1", true),
            failure("e", 3, "run-1"),
          ],
          failed,
        ),
      ),
    ).toEqual([{ type: "error", nothingAbove: false }]);
  });

  it.each(["showAll", "hideAll", "zen"] as const)(
    "keeps the stop on a line of its own after the work, with tools set to %s",
    (visibility) => {
      const rows = arrange(
        [
          user("ask", 0, "run-1"),
          command("work", 1, "run-1"),
          reply("partial", 2, "run-1"),
          command("more", 3, "run-1"),
          stop("s", 4, "run-1"),
        ],
        ended("run-1", "interrupted"),
        { visibility },
      );
      expect(outcomes(rows)).toEqual([{ type: "run_interrupt_result", nothingAbove: false }]);
      expect(feedRowOutcome(rows.at(-1)!)).not.toBeNull();
    },
  );
});
