import { describe, expect, it } from "vite-plus/test";

import { BotId, BotMessageId, ThreadId, type BotMessage } from "@yunoo/contracts";

import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import {
  botActivityFeed,
  botMailState,
  filterBotActivity,
  parseBotProfileSearch,
  parseMemoryIndex,
} from "./botProfile.logic";

describe("parseMemoryIndex", () => {
  it("lists the lines that link to a note, with the date of the line or of the file", () => {
    const entries = parseMemoryIndex(
      [
        "# Memory",
        "",
        "- 2026-12-10 [Sign-up form](memory/2026-12-10-signup-form.md): field names",
        "- [UI language](./memory/2026-12-09-ui-language.md)",
        "- [Undated](memory/notes.md)",
      ].join("\n"),
    );
    expect(entries.map(({ title, path, date }) => [title, path, date])).toEqual([
      ["Sign-up form", "memory/2026-12-10-signup-form.md", "2026-12-10"],
      ["UI language", "memory/2026-12-09-ui-language.md", "2026-12-09"],
      ["Undated", "memory/notes.md", null],
    ]);
  });

  it("skips links that leave memory/", () => {
    expect(
      parseMemoryIndex(
        "- [Soul](SOUL.md)\n- [Up](memory/../bot.json)\n- [Web](https://example.com/a.md)",
      ),
    ).toEqual([]);
  });
});

describe("parseBotProfileSearch", () => {
  it("keeps a known tab and drops a missing or unknown one", () => {
    expect(parseBotProfileSearch({ tab: "memory" })).toEqual({ tab: "memory" });
    expect(parseBotProfileSearch({ tab: "automations" })).toEqual({ tab: "automations" });
    expect(parseBotProfileSearch({})).toEqual({});
    expect(parseBotProfileSearch({ tab: "nope" })).toEqual({});
  });
});

describe("botActivityFeed", () => {
  const arthur = BotId.make("arthur");
  const camille = BotId.make("camille");
  const message = (overrides: Partial<BotMessage>): BotMessage =>
    ({
      id: BotMessageId.make("m1"),
      type: "handoff",
      fromBotId: arthur,
      fromThreadId: ThreadId.make("thread:arthur"),
      toBotId: camille,
      toThreadId: ThreadId.make("task:1"),
      subject: "Review PR #12",
      body: "",
      links: {},
      inReplyTo: null,
      exchangeId: BotMessageId.make("m1"),
      createdAt: "2026-12-11T10:00:00.000Z",
      status: "delivered",
      ...overrides,
    }) as BotMessage;
  const thread = (id: string, createdAt: string) =>
    ({ id: ThreadId.make(id), createdAt, updatedAt: createdAt, latestRun: null }) as BotThread;
  const handoff = message({});
  const reply = message({
    id: BotMessageId.make("m2"),
    type: "reply",
    fromBotId: camille,
    fromThreadId: ThreadId.make("task:1"),
    toBotId: arthur,
    toThreadId: ThreadId.make("thread:arthur"),
    inReplyTo: handoff.id,
    createdAt: "2026-12-11T11:00:00.000Z",
  });

  it("states a message by what became of it", () => {
    expect(botMailState(handoff)).toBe("waiting");
    expect(botMailState({ ...handoff, status: "answered" })).toBe("answered");
    expect(botMailState({ ...handoff, status: "sent" })).toBe("sent");
    expect(botMailState(reply)).toBe("answered");
    expect(botMailState({ ...reply, status: "held" })).toBe("held");
  });

  it("shows an exchange to both bots, with the other bot and the bot's own thread", () => {
    const arthurThreads = [thread("thread:arthur", "2026-12-11T09:00:00.000Z")];
    const camilleThreads = [thread("task:1", "2026-12-11T09:30:00.000Z")];
    const forArthur = botActivityFeed(arthurThreads, [handoff, reply], arthur);
    const forCamille = botActivityFeed(camilleThreads, [handoff, reply], camille);
    const summary = (feed: typeof forArthur) =>
      feed.map((entry) =>
        entry.kind === "task"
          ? entry.kind
          : [entry.kind, entry.direction, entry.otherBotId, entry.threadId],
      );
    expect(summary(forArthur)).toEqual([
      ["reply", "received", camille, "thread:arthur"],
      ["handoff", "sent", camille, "thread:arthur"],
      "task",
    ]);
    expect(summary(forCamille)).toEqual([
      ["reply", "sent", arthur, "task:1"],
      ["handoff", "received", arthur, "task:1"],
      "task",
    ]);
  });

  it("leaves out mail between other bots", () => {
    const other = message({
      id: BotMessageId.make("m9"),
      fromBotId: camille,
      toBotId: BotId.make("bruno"),
    });
    expect(botActivityFeed([], [other], arthur)).toEqual([]);
  });

  it("filters by direction and by type, and drops tasks when a direction is chosen", () => {
    const feed = botActivityFeed(
      [thread("thread:arthur", "2026-12-11T09:00:00.000Z")],
      [handoff, reply],
      arthur,
    );
    const kinds = (
      direction: "all" | "sent" | "received",
      kind: "all" | "task" | "reply" | "handoff",
    ) => filterBotActivity(feed, { direction, kind }).map((entry) => entry.kind);
    expect(kinds("sent", "all")).toEqual(["handoff"]);
    expect(kinds("received", "all")).toEqual(["reply"]);
    expect(kinds("all", "task")).toEqual(["task"]);
    expect(kinds("received", "handoff")).toEqual([]);
  });
});
