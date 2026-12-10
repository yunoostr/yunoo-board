import {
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
  groupInboxItems,
  isRecommendedOption,
  optionTitle,
  selectedInboxItem,
} from "./inbox.logic";

const itemId = Schema.decodeSync(InboxItemId);
const threadId = Schema.decodeSync(ThreadId);
const projectId = Schema.decodeSync(ProjectId);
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
  questions: [],
});
const betweenBots = (id: string): InboxItem => ({ ...base(id), kind: "between-bots" });

describe("groupInboxItems", () => {
  it("orders the groups by kind, keeps each group's order and drops empty ones", () => {
    const groups = groupInboxItems([question("q1"), betweenBots("b1"), question("q2")]);
    expect(groups.map((group) => group.kind)).toEqual(["between-bots", "question"]);
    expect(groups[1]?.items.map((item) => item.id)).toEqual(["q1", "q2"]);
  });
});

describe("selectedInboxItem", () => {
  const groups = groupInboxItems([question("q1"), betweenBots("b1")]);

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

describe("recommended option", () => {
  it("is told apart from its label", () => {
    expect(isRecommendedOption("Strict schemas (Recommended)")).toBe(true);
    expect(isRecommendedOption("UI flexibility")).toBe(false);
    expect(optionTitle("Strict schemas (Recommended)")).toBe("Strict schemas");
  });
});
