import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import { presentThreadShell, type EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  BotId,
  EnvironmentId,
  InboxItem,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";
import { botChatDestination, botHomeContent, settleSyncHandoff } from "./bot-home.logic";
import { botPageTasks } from "./bot-page.logic";

const atelier = EnvironmentId.make("atelier");
const arthur = BotId.make("arthur");
const decodeInboxItem = Schema.decodeSync(InboxItem);

const running = {
  status: "running",
  providerName: "Codex",
  providerInstanceId: ProviderInstanceId.make("codex"),
  activeRunId: null,
  lastError: null,
  updatedAt: "2026-12-19T09:00:00.000Z",
} as const;

function thread(
  id: string,
  at: string,
  raw: Partial<OrchestrationV2ThreadShell> = {},
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  const time = DateTime.makeUnsafe(at);
  const shell = makeRawThreadShell({
    id: ThreadId.make(id),
    botId: arthur,
    createdAt: time,
    updatedAt: time,
    ...raw,
  });
  return { ...presentThreadShell(atelier, shell), ...overrides };
}

const question = (threadId: string): EnvironmentInboxItem => ({
  environmentId: atelier,
  item: decodeInboxItem({
    id: `question-${threadId}`,
    threadId,
    botId: null,
    projectId: "project-test",
    title: "Merge?",
    summary: "",
    createdAt: "2026-12-19T09:00:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId: `request-${threadId}`,
    questions: [],
  }),
});

// Arthur's main chat (`bot.mainThreadId`), and the threads it opened.
const chat = thread("chat", "2026-12-19T08:00:00.000Z", { creationSource: "server" });
const mainThreadId = chat.id;
const opened = (id: string, at: string, overrides: Partial<EnvironmentThreadShell> = {}) =>
  thread(id, at, { creationSource: "mcp" }, overrides);
const shells = [
  chat,
  opened("done", "2026-12-19T09:30:00.000Z"),
  opened("working", "2026-12-19T09:00:00.000Z", { runtime: running }),
  opened("waiting", "2026-12-19T08:30:00.000Z", { hasPendingUserInput: true }),
];

describe("botChatDestination", () => {
  const bot = { environmentId: atelier, botId: arthur };

  it("opens the bot's main chat when its thread is listed", () => {
    expect(botChatDestination(shells, bot, mainThreadId)).toEqual({
      name: "Thread",
      params: { environmentId: "atelier", threadId: "chat" },
    });
  });

  it("opens the bot's page, ready to start the chat, when it has none or it is not listed", () => {
    const page = {
      name: "Bot",
      params: { environmentId: "atelier", botId: "arthur", focusComposer: true, openChat: true },
    };
    expect(botChatDestination(shells, bot, undefined)).toEqual(page);
    expect(botChatDestination(shells.slice(1), bot, mainThreadId)).toEqual(page);
  });
});

describe("botHomeContent", () => {
  const content = (input: { shells: ReadonlyArray<EnvironmentThreadShell>; threadId: string }) =>
    botHomeContent({
      ...input,
      inbox: [question("waiting")],
      environmentId: atelier,
      botId: arthur,
      mainThreadId,
    });

  it("counts the other threads at work and what waits for you, on the bot's chat only", () => {
    const onChat = content({ shells, threadId: "chat" });
    expect(onChat).toMatchObject({ isHome: true, atWork: 2, waiting: 1 });
    expect(content({ shells, threadId: "working" }).isHome).toBe(false);
  });

  it("lists the threads as the bot's page does: at work first, then done, newest first", () => {
    expect(content({ shells, threadId: "chat" }).tasks.map(({ thread }) => thread.id)).toEqual([
      "working",
      "waiting",
      "done",
    ]);
  });

  it("knows the bot's chat by mainThreadId only: the latest chat started from the app is a task", () => {
    const started = thread("started", "2026-12-19T10:00:00.000Z", { creationSource: "mobile" });
    const onStarted = botHomeContent({
      shells: [started, ...shells],
      inbox: [],
      environmentId: atelier,
      botId: arthur,
      threadId: "started",
      mainThreadId,
    });
    expect(onStarted.isHome).toBe(false);
    expect(onStarted.tasks.map(({ thread }) => thread.id)).toContain("started");
    expect(onStarted.tasks.map(({ thread }) => thread.id)).not.toContain("chat");
  });

  it("lists the threads the bot launched, as its page does", () => {
    const launched = opened("launched", "2026-12-19T10:00:00.000Z", {
      source: { ...chat.source, originBot: { botId: arthur }, spawnedBy: { threadId: chat.id } },
    });
    const onChat = content({ shells: [...shells, launched], threadId: "chat" });
    expect(onChat.tasks.map(({ thread }) => thread.id)).toEqual(
      botPageTasks([...shells, launched], atelier, arthur, false, mainThreadId).map(
        ({ thread }) => thread.id,
      ),
    );
    expect(onChat.tasks.map(({ thread }) => thread.id)).toContain("launched");
  });

  it("counts no thread at work when only a decision waits", () => {
    expect(content({ shells: [chat], threadId: "chat" })).toMatchObject({
      isHome: true,
      atWork: 0,
      waiting: 0,
    });
    const asked = botHomeContent({
      shells: [chat],
      inbox: [question("chat")],
      environmentId: atelier,
      botId: arthur,
      threadId: "chat",
      mainThreadId,
    });
    expect(asked).toMatchObject({ atWork: 0, waiting: 1 });
  });
});

describe("settleSyncHandoff", () => {
  const found = () => "chat";
  const none = () => null;

  it("waits for the sync, then hands over to the chat found then", () => {
    expect(settleSyncHandoff("waiting", false, found)).toEqual({ state: "waiting", chat: null });
    expect(settleSyncHandoff("waiting", true, found)).toEqual({ state: "settled", chat: "chat" });
  });

  it("does not hand over to a chat that shows after the sync, like the one a first message starts", () => {
    const atSync = settleSyncHandoff("waiting", true, none);
    expect(atSync).toEqual({ state: "settled", chat: null });
    expect(settleSyncHandoff(atSync.state, true, found)).toEqual({ state: "settled", chat: null });
  });
});

describe("botHomeContent, past a page of threads", () => {
  it("says there are more threads than the sheet lists", () => {
    const many = Array.from({ length: 51 }, (_, index) =>
      opened(`thread-${index}`, "2026-12-19T09:00:00.000Z"),
    );
    const content = botHomeContent({
      shells: [chat, ...many],
      inbox: [],
      environmentId: atelier,
      botId: arthur,
      threadId: "chat",
      mainThreadId,
    });
    expect(content.tasks).toHaveLength(50);
    expect(content.moreTasks).toBe(true);
  });
});
