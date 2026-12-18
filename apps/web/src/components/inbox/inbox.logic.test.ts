import {
  BotId,
  BotMessageId,
  EnvironmentId,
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
  type EnvironmentInboxItem,
  type InboxItemRef,
  adjacentInboxItem,
  environmentKey,
  filterInboxItems,
  groupInboxItems,
  isRecommendedOption,
  mergeEnvironmentInbox,
  optionTitle,
  selectedInboxItem,
  withSentDecisions,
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

const mac = EnvironmentId.make("mac");
const vps = EnvironmentId.make("vps");
const on = (environmentId: EnvironmentId, item: InboxItem): EnvironmentInboxItem => ({
  environmentId,
  item,
});
const onMac = (item: InboxItem) => on(mac, item);
const ref = (environmentId: EnvironmentId, id: string): InboxItemRef => ({
  environmentId,
  id: itemId(id),
});

const labelOf = (entry: EnvironmentInboxItem) => entry.item.kind;
const ids = (entries: ReadonlyArray<EnvironmentInboxItem>) => entries.map((entry) => entry.item.id);

describe("groupInboxItems", () => {
  it("orders the groups by kind, keeps each group's order and drops empty ones", () => {
    const groups = groupInboxItems(
      [onMac(question("q1")), onMac(betweenBots("b1")), onMac(question("q2"))],
      "type",
      labelOf,
    );
    expect(groups.map((group) => group.key)).toEqual(["between-bots", "question"]);
    expect(ids(groups[1]?.items ?? [])).toEqual(["q1", "q2"]);
  });

  it("groups by bot or project in order of first appearance, with the unassigned apart", () => {
    const items = [
      onMac({ ...question("q1"), botId: botId("bot-a"), projectId: projectId("project:two") }),
      onMac(question("q2")),
      onMac({ ...question("q3"), botId: botId("bot-a") }),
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

  it("keeps the bots of two environments apart even when their ids match", () => {
    const items = [
      on(mac, { ...question("q1"), botId: botId("arthur") }),
      on(vps, { ...question("q2"), botId: botId("arthur") }),
    ];
    expect(groupInboxItems(items, "bot", labelOf).map((group) => ids(group.items))).toEqual([
      ["q1"],
      ["q2"],
    ]);
  });
});

describe("selectedInboxItem", () => {
  const groups = groupInboxItems(
    [onMac(question("q1")), onMac(betweenBots("b1"))],
    "type",
    labelOf,
  );

  it("shows the first item of the page when nothing is picked or the pick is gone", () => {
    expect(selectedInboxItem(groups, null)?.item.id).toBe("b1");
    expect(selectedInboxItem(groups, ref(mac, "gone"))?.item.id).toBe("b1");
  });

  it("shows the picked item", () => {
    expect(selectedInboxItem(groups, ref(mac, "q1"))?.item.id).toBe("q1");
  });

  it("tells two items of the same id apart by their environment", () => {
    const twins = groupInboxItems(
      [on(mac, question("same")), on(vps, question("same"))],
      "type",
      labelOf,
    );
    expect(selectedInboxItem(twins, ref(vps, "same"))?.environmentId).toBe(vps);
    expect(selectedInboxItem(twins, ref(mac, "same"))?.environmentId).toBe(mac);
  });

  it("shows nothing for an empty page", () => {
    expect(selectedInboxItem([], null)).toBeNull();
  });
});

describe("adjacentInboxItem", () => {
  const groups = groupInboxItems(
    [onMac(question("q1")), on(vps, betweenBots("b1")), on(vps, question("q2"))],
    "type",
    labelOf,
  );

  it("walks the page in order, across environments, and stops at both ends", () => {
    expect(adjacentInboxItem(groups, ref(vps, "b1"), 1)?.item.id).toBe("q1");
    expect(adjacentInboxItem(groups, ref(mac, "q1"), 1)?.environmentId).toBe(vps);
    expect(adjacentInboxItem(groups, ref(mac, "q1"), -1)?.item.id).toBe("b1");
    expect(adjacentInboxItem(groups, ref(vps, "q2"), 1)?.item.id).toBe("q2");
    expect(adjacentInboxItem(groups, ref(vps, "b1"), -1)?.item.id).toBe("b1");
  });

  it("starts from the first item when nothing is picked", () => {
    expect(adjacentInboxItem(groups, null, 1)?.item.id).toBe("b1");
  });
});

describe("filterInboxItems", () => {
  const items = [
    onMac({ ...question("q1"), botId: botId("bot-a"), title: "Refactor auth" }),
    onMac({ ...question("q2"), botId: botId("bot-b"), projectId: projectId("project:two") }),
    onMac({ ...betweenBots("b1"), botId: botId("bot-a"), summary: "Disagree on schema" }),
  ];
  const none = { bots: [], projects: [], types: [], search: "" } as const;
  const searchText = ({ item }: EnvironmentInboxItem) => `${item.title} ${item.summary}`;
  const key = environmentKey;

  it("keeps everything without a filter", () => {
    expect(filterInboxItems(items, none, searchText)).toHaveLength(3);
  });

  it("matches any choice of a filter, and every filter together with the search", () => {
    expect(
      ids(
        filterInboxItems(
          items,
          { ...none, bots: [key(mac, "bot-a"), key(mac, "bot-b")] },
          searchText,
        ),
      ),
    ).toEqual(["q1", "q2", "b1"]);
    expect(
      ids(
        filterInboxItems(
          items,
          { ...none, bots: [key(mac, "bot-a")], types: ["question"] },
          searchText,
        ),
      ),
    ).toEqual(["q1"]);
    expect(
      ids(filterInboxItems(items, { ...none, projects: [key(mac, "project:two")] }, searchText)),
    ).toEqual(["q2"]);
    expect(
      ids(
        filterInboxItems(
          items,
          { ...none, bots: [key(mac, "bot-a")], search: " SCHEMA " },
          searchText,
        ),
      ),
    ).toEqual(["b1"]);
  });

  it("filters the bot of one environment, not the bot of that id elsewhere", () => {
    const both = [
      on(mac, { ...question("q1"), botId: botId("arthur") }),
      on(vps, { ...question("q2"), botId: botId("arthur") }),
    ];
    expect(
      ids(filterInboxItems(both, { ...none, bots: [key(vps, "arthur")] }, searchText)),
    ).toEqual(["q2"]);
  });
});

describe("mergeEnvironmentInbox", () => {
  const at = (item: InboxItem, createdAt: string, doneAt: string | null = null): InboxItem => ({
    ...item,
    createdAt: isoDate(createdAt),
    doneAt: doneAt === null ? null : isoDate(doneAt),
  });

  it("mixes the environments newest first and keeps two items of the same id apart", () => {
    const merged = mergeEnvironmentInbox([
      { environmentId: mac, items: [at(question("same"), "2026-12-10T09:00:00.000Z")] },
      {
        environmentId: vps,
        items: [
          at(question("same"), "2026-12-10T10:00:00.000Z"),
          at(betweenBots("old"), "2026-12-10T08:00:00.000Z"),
        ],
      },
    ]);
    expect(merged.items.map((entry) => [entry.environmentId, entry.item.id])).toEqual([
      [vps, "same"],
      [mac, "same"],
      [vps, "old"],
    ]);
    expect(merged.multipleEnvironments).toBe(true);
  });

  it("puts the decisions taken apart, the latest first", () => {
    const merged = mergeEnvironmentInbox([
      {
        environmentId: mac,
        items: [at(question("a"), "2026-12-10T09:00:00.000Z", "2026-12-11T09:00:00.000Z")],
      },
      {
        environmentId: vps,
        items: [at(question("b"), "2026-12-09T09:00:00.000Z", "2026-12-12T09:00:00.000Z")],
      },
    ]);
    expect(merged.items).toEqual([]);
    expect(ids(merged.done)).toEqual(["b", "a"]);
  });

  it("names no environment while the items come from one", () => {
    const merged = mergeEnvironmentInbox([
      { environmentId: mac, items: [question("q1")] },
      { environmentId: vps, items: [] },
    ]);
    expect(merged.multipleEnvironments).toBe(false);
  });
});

describe("recommended option", () => {
  it("is told apart from its label", () => {
    expect(isRecommendedOption("Strict schemas (Recommended)")).toBe(true);
    expect(isRecommendedOption("UI flexibility")).toBe(false);
    expect(optionTitle("Strict schemas (Recommended)")).toBe("Strict schemas");
  });
});

describe("withSentDecisions", () => {
  const sent = [
    {
      environmentId: mac,
      id: itemId("a"),
      outcome: "answered" as const,
      doneAt: "2026-12-18T10:00:00.000Z",
    },
  ];
  it("shows a sent item as done with its outcome, and no other", () => {
    const [a, b] = withSentDecisions(mac, [question("a"), question("b")], sent);
    expect(a).toMatchObject({ doneAt: "2026-12-18T10:00:00.000Z", outcome: "answered" });
    expect(b?.doneAt).toBeNull();
  });
  it("keeps the server's own decision and other environments untouched", () => {
    const decided = {
      ...question("a"),
      doneAt: isoDate("2026-12-18T10:00:05.000Z"),
      outcome: "approved" as const,
    };
    expect(withSentDecisions(mac, [decided], sent)[0]).toBe(decided);
    const other = question("a");
    expect(withSentDecisions(EnvironmentId.make("pc"), [other], sent)[0]).toBe(other);
  });
});
