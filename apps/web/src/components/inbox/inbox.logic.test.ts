import {
  BotId,
  BotMessageId,
  type InboxItem,
  InboxItemId,
  IsoDateTime,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  adjacentInboxItem,
  filterInboxItems,
  groupInboxItems,
  isRecommendedOption,
  optionTitle,
  selectedInboxItem,
} from "./inbox.logic";

const itemId = Schema.decodeSync(InboxItemId);
const threadId = Schema.decodeSync(ThreadId);
const projectId = Schema.decodeSync(ProjectId);
const botId = Schema.decodeSync(BotId);
const isoDate = Schema.decodeSync(IsoDateTime);
const requestId = Schema.decodeSync(RuntimeRequestId);

const base = (id: string) => ({
  id: itemId(id),
  threadId: threadId(`thread:${id}`),
  botId: null,
  projectId: projectId("project:one"),
  title: id,
  summary: "",
  createdAt: isoDate("2026-12-10T09:00:00.000Z"),
  readAt: null,
  doneAt: null,
});
const question = (id: string): InboxItem => ({
  ...base(id),
  kind: "question",
  requestId: requestId(`request:${id}`),
  responseCapability: "live" as const,
  questions: [],
});
const betweenBots = (id: string): InboxItem => ({
  ...base(id),
  kind: "between-bots",
  exchangeId: BotMessageId.make(id),
  messages: [],
});

const labelOf = (item: InboxItem) => item.kind;
const ids = (items: ReadonlyArray<InboxItem>) => items.map((item) => item.id);

describe("groupInboxItems", () => {
  it("orders the groups by kind, keeps each group's order and drops empty ones", () => {
    const groups = groupInboxItems(
      [question("q1"), betweenBots("b1"), question("q2")],
      "type",
      labelOf,
    );
    expect(groups.map((group) => group.key)).toEqual(["between-bots", "question"]);
    expect(ids(groups[1]?.items ?? [])).toEqual(["q1", "q2"]);
  });

  it("groups by bot or project in order of first appearance, with the unassigned apart", () => {
    const items = [
      { ...question("q1"), botId: botId("bot-a"), projectId: projectId("project:two") },
      question("q2"),
      { ...question("q3"), botId: botId("bot-a") },
    ];
    expect(groupInboxItems(items, "bot", labelOf).map((group) => ids(group.items))).toEqual([
      ["q1", "q3"],
      ["q2"],
    ]);
    expect(groupInboxItems(items, "project", labelOf).map((group) => ids(group.items))).toEqual([
      ["q1"],
      ["q2", "q3"],
    ]);
  });
});

describe("selectedInboxItem", () => {
  const groups = groupInboxItems([question("q1"), betweenBots("b1")], "type", labelOf);

  it("shows the first item of the page when nothing is picked or the pick is gone", () => {
    expect(selectedInboxItem(groups, null)?.id).toBe("b1");
    expect(selectedInboxItem(groups, itemId("gone"))?.id).toBe("b1");
  });

  it("shows the picked item", () => {
    expect(selectedInboxItem(groups, itemId("q1"))?.id).toBe("q1");
  });

  it("shows nothing for an empty page", () => {
    expect(selectedInboxItem([], null)).toBeNull();
  });
});

describe("adjacentInboxItem", () => {
  const groups = groupInboxItems(
    [question("q1"), betweenBots("b1"), question("q2")],
    "type",
    labelOf,
  );

  it("walks the page in order and stops at both ends", () => {
    expect(adjacentInboxItem(groups, itemId("b1"), 1)?.id).toBe("q1");
    expect(adjacentInboxItem(groups, itemId("q1"), -1)?.id).toBe("b1");
    expect(adjacentInboxItem(groups, itemId("q2"), 1)?.id).toBe("q2");
    expect(adjacentInboxItem(groups, itemId("b1"), -1)?.id).toBe("b1");
  });

  it("starts from the first item when nothing is picked", () => {
    expect(adjacentInboxItem(groups, null, 1)?.id).toBe("b1");
  });
});

describe("filterInboxItems", () => {
  const items = [
    { ...question("q1"), botId: botId("bot-a"), title: "Refactor auth" },
    { ...question("q2"), botId: botId("bot-b"), projectId: projectId("project:two") },
    { ...betweenBots("b1"), botId: botId("bot-a"), summary: "Disagree on schema" },
  ];
  const none = { bots: [], projects: [], types: [], search: "" } as const;
  const searchText = (item: InboxItem) => `${item.title} ${item.summary}`;

  it("keeps everything without a filter", () => {
    expect(filterInboxItems(items, none, searchText)).toHaveLength(3);
  });

  it("matches any choice of a filter, and every filter together with the search", () => {
    expect(ids(filterInboxItems(items, { ...none, bots: ["bot-a", "bot-b"] }, searchText))).toEqual(
      ["q1", "q2", "b1"],
    );
    expect(
      ids(filterInboxItems(items, { ...none, bots: ["bot-a"], types: ["question"] }, searchText)),
    ).toEqual(["q1"]);
    expect(
      ids(filterInboxItems(items, { ...none, projects: ["project:two"] }, searchText)),
    ).toEqual(["q2"]);
    expect(
      ids(filterInboxItems(items, { ...none, bots: ["bot-a"], search: " SCHEMA " }, searchText)),
    ).toEqual(["b1"]);
  });
});

describe("recommended option", () => {
  it("is told apart from its label", () => {
    expect(isRecommendedOption("Strict schemas (Recommended)")).toBe(true);
    expect(isRecommendedOption("UI flexibility")).toBe(false);
    expect(optionTitle("Strict schemas (Recommended)")).toBe("Strict schemas");
  });
});
