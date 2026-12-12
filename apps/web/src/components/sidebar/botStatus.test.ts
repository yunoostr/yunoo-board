import {
  type Bot,
  BotId,
  type BotMessage,
  BotMessageId,
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botMood,
  botMoodExpiresAt,
  botsWaitedOn,
  botThreads,
  isWaiting,
  summarizeBotThreads,
} from "./botStatus";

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

describe("botsWaitedOn", () => {
  const arthur = ThreadId.make("arthur-task");
  const camille = BotId.make("camille");
  const team = [
    { id: BotId.make("arthur"), name: "Arthur" },
    { id: camille, name: "Camille" },
  ] satisfies ReadonlyArray<Pick<Bot, "id" | "name">>;
  const message = (fields: Partial<BotMessage>) =>
    ({
      id: BotMessageId.make("m1"),
      type: "handoff",
      fromBotId: BotId.make("arthur"),
      fromThreadId: arthur,
      toBotId: camille,
      inReplyTo: null,
      ...fields,
    }) as BotMessage;

  it("names the bot a thread sent a request to until it replies", () => {
    const handoff = message({});
    const reply = message({
      id: BotMessageId.make("m2"),
      type: "reply",
      inReplyTo: handoff.id,
      fromBotId: camille,
      toBotId: BotId.make("arthur"),
    });
    expect(botsWaitedOn([handoff], team, arthur)).toEqual(["Camille"]);
    expect(botsWaitedOn([handoff, reply], team, arthur)).toEqual([]);
    expect(botsWaitedOn([handoff], team, ThreadId.make("other"))).toEqual([]);
    expect(botsWaitedOn([message({ toBotId: BotId.make("gone") })], team, arthur)).toEqual([]);
  });

  it("lists each bot once, whatever the number of messages", () => {
    const sent = [message({}), message({ id: BotMessageId.make("m2"), type: "question" })];
    expect(botsWaitedOn(sent, team, arthur)).toEqual(["Camille"]);
  });

  it("does not call a working thread waiting", () => {
    expect(isWaiting(idle, ["Camille"])).toBe(true);
    expect(isWaiting(working, ["Camille"])).toBe(false);
    expect(isWaiting(idle, [])).toBe(false);
  });

  it("shows the decision, not the wait on a bot, when you have to decide", () => {
    expect(isWaiting({ ...idle, hasPendingApprovals: true }, ["Camille"])).toBe(false);
    expect(isWaiting({ ...idle, hasPendingUserInput: true }, ["Camille"])).toBe(false);
  });
});

describe("botMood", () => {
  const now = Date.parse("2026-12-10T10:10:00.000Z");
  const ended = (status: "completed" | "failed", msAgo: number) => ({
    ...idle,
    latestRun: {
      runId: RunId.make("run"),
      status,
      requestedAt: null,
      startedAt: null,
      completedAt: new Date(now - msAgo).toISOString(),
      assistantMessageId: null,
    },
  });
  const cases = [
    ["no thread", [], "idle"],
    ["a working thread", [working], "working"],
    ["a pending approval", [{ ...idle, hasPendingApprovals: true }], "waiting"],
    ["a pending question", [{ ...idle, hasPendingUserInput: true }], "waiting"],
    ["a run that ended 10 s ago", [ended("completed", 10_000)], "done"],
    ["a run that ended 5 min ago", [ended("completed", 300_000)], "idle"],
    ["a failed run", [ended("failed", 10_000)], "error"],
    ["an old failed run", [ended("failed", 300_000)], "idle"],
    [
      "a failure and a question",
      [ended("failed", 1_000), { ...idle, hasPendingUserInput: true }],
      "error",
    ],
    [
      "a question and a working thread",
      [working, { ...idle, hasPendingApprovals: true }],
      "waiting",
    ],
    ["a done run and a working thread", [ended("completed", 1_000), working], "working"],
  ] as const;
  it.each(cases)("%s", (_name, threads, expected) => {
    expect(botMood(threads, now)).toBe(expected);
  });

  it("shows a fresh failure even when another thread ended well after it", () => {
    expect(botMood([ended("failed", 90_000), ended("completed", 1_000)], now)).toBe("error");
  });

  it("drops a cancelled or interrupted run to idle", () => {
    const run = ended("completed", 1_000).latestRun;
    expect(botMood([{ ...idle, latestRun: { ...run, status: "cancelled" } }], now)).toBe("idle");
    expect(botMood([{ ...idle, latestRun: { ...run, status: "interrupted" } }], now)).toBe("idle");
  });

  it("only arms a timer while done or error is showing, at the nearest lapse", () => {
    expect(botMoodExpiresAt([idle, working], now)).toBeNull();
    expect(botMoodExpiresAt([ended("completed", 300_000)], now)).toBeNull();
    expect(botMoodExpiresAt([ended("completed", 20_000), ended("failed", 90_000)], now)).toBe(
      now + 30_000,
    );
  });
});
