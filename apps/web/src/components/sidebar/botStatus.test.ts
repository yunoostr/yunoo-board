import {
  type Bot,
  BotId,
  type BotMessage,
  BotMessageId,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botsWaitedOn, botThreads, isWaiting, summarizeBotThreads } from "./botStatus";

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
