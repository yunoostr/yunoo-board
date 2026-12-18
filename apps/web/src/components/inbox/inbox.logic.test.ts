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
  type EnvironmentInboxItem,
  type InboxItemRef,
  adjacentInboxItem,
  isInboxItemWaiting,
  isRecommendedOption,
  mergeEnvironmentInbox,
  optionTitle,
  selectedInboxItem,
  unpublishedDecisions,
  waitingIssuePlan,
  withSentDecisions,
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

const ids = (entries: ReadonlyArray<EnvironmentInboxItem>) => entries.map((entry) => entry.item.id);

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

describe("unpublishedDecisions", () => {
  const sent = [
    {
      environmentId: mac,
      id: itemId("a"),
      outcome: "answered" as const,
      doneAt: "2026-12-18T10:00:00.000Z",
    },
  ];
  it("keeps a decision while its item is still open on the server", () => {
    expect(unpublishedDecisions([{ environmentId: mac, items: [question("a")] }], sent)).toEqual(
      sent,
    );
  });
  it("drops it once the server holds the item as done, or no longer holds it", () => {
    const decided = { ...question("a"), doneAt: isoDate("2026-12-18T10:00:05.000Z") };
    expect(unpublishedDecisions([{ environmentId: mac, items: [decided] }], sent)).toEqual([]);
    expect(unpublishedDecisions([{ environmentId: mac, items: [] }], sent)).toEqual([]);
  });
  it("keeps it while its environment has no list", () => {
    expect(unpublishedDecisions([], sent)).toEqual(sent);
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
