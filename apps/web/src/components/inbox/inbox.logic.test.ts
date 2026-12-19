import type { EnvironmentInboxItem, InboxItemRef } from "@yunoo/client-runtime/state/inbox";
import {
  BotMessageId,
  EnvironmentId,
  type InboxItem,
  InboxItemId,
  IsoDateTime,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  YunooIssueId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  adjacentInboxItem,
  isInboxItemWaiting,
  isRecommendedOption,
  optionTitle,
  selectedInboxItem,
  waitingIssuePlan,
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

describe("selectedInboxItem", () => {
  const groups = [onMac(betweenBots("b1")), onMac(question("q1"))];

  it("shows the first item of the page when nothing is picked or the pick is gone", () => {
    expect(selectedInboxItem(groups, null)?.item.id).toBe("b1");
    expect(selectedInboxItem(groups, ref(mac, "gone"))?.item.id).toBe("b1");
  });

  it("shows the picked item", () => {
    expect(selectedInboxItem(groups, ref(mac, "q1"))?.item.id).toBe("q1");
  });

  it("tells two items of the same id apart by their environment", () => {
    const twins = [on(mac, question("same")), on(vps, question("same"))];
    expect(selectedInboxItem(twins, ref(vps, "same"))?.environmentId).toBe(vps);
    expect(selectedInboxItem(twins, ref(mac, "same"))?.environmentId).toBe(mac);
  });

  it("shows nothing for an empty page", () => {
    expect(selectedInboxItem([], null)).toBeNull();
  });
});

describe("adjacentInboxItem", () => {
  const groups = [on(vps, betweenBots("b1")), onMac(question("q1")), on(vps, question("q2"))];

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

describe("recommended option", () => {
  it("is told apart from its label", () => {
    expect(isRecommendedOption("Strict schemas (Recommended)")).toBe(true);
    expect(isRecommendedOption("UI flexibility")).toBe(false);
    expect(optionTitle("Strict schemas (Recommended)")).toBe("Strict schemas");
  });
});

describe("requests hidden behind a more urgent one of their ticket", () => {
  const issueId = YunooIssueId.make("issue-1");
  const plan: InboxItem = {
    ...base("plan"),
    kind: "issue-plan",
    issueId,
    identifier: "YUN-1",
    plan: "Ship it",
  };
  // The ticket's question is more urgent: the server lists it and hides the plan.
  const inbox = { items: [onMac(question("q1"))], hidden: [onMac(plan)] };

  it("still offers the issue its plan", () => {
    expect(waitingIssuePlan(inbox, mac, issueId)?.id).toBe("plan");
    expect(waitingIssuePlan(inbox, vps, issueId)).toBeUndefined();
    expect(waitingIssuePlan({ items: [], hidden: [] }, mac, issueId)).toBeUndefined();
  });

  it("are still waiting, while a request gone from both lists was answered", () => {
    expect(isInboxItemWaiting(inbox, ref(mac, "q1"))).toBe(true);
    expect(isInboxItemWaiting(inbox, ref(mac, "plan"))).toBe(true);
    expect(isInboxItemWaiting({ items: inbox.items, hidden: [] }, ref(mac, "plan"))).toBe(false);
    expect(isInboxItemWaiting(inbox, ref(vps, "plan"))).toBe(false);
  });
});
