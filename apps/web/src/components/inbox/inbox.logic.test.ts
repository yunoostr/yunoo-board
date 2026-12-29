import type { EnvironmentInboxItem, InboxItemRef } from "@yunoo/client-runtime/state/inbox";
import {
  AutomationId,
  type AutomationInboxItem,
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
  inboxPage,
  isInboxItemWaiting,
  placeInPage,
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
    expect(adjacentInboxItem(groups, groups[0]!, 1, "createdAt")?.item.id).toBe("q1");
    expect(adjacentInboxItem(groups, groups[1]!, 1, "createdAt")?.environmentId).toBe(vps);
    expect(adjacentInboxItem(groups, groups[1]!, -1, "createdAt")?.item.id).toBe("b1");
    expect(adjacentInboxItem(groups, groups[2]!, 1, "createdAt")?.item.id).toBe("q2");
    expect(adjacentInboxItem(groups, groups[0]!, -1, "createdAt")?.item.id).toBe("b1");
  });

  it("starts from the first item when nothing is picked", () => {
    expect(adjacentInboxItem(groups, null, 1, "createdAt")?.item.id).toBe("b1");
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

describe("inboxPage", () => {
  const approval = (id: string, createdAt: string): AutomationInboxItem => ({
    id,
    automationId: AutomationId.make("auto-1"),
    automationName: "Doublons d'issues",
    runId: "run-1",
    step: "ok",
    createdAt,
    doneAt: null,
    kind: "approval",
    question: "Fermer VEL-55 ?",
    approveLabel: "Fermer VEL-55",
    refuseLabel: "Garder les deux",
    deadline: null,
    outcome: null,
  });

  it("mixes what every source asks for or tells, newest first", () => {
    const page = inboxPage(
      [onMac(question("q1"))],
      [
        { environmentId: vps, item: approval("run-1:ok", "2026-12-10T10:00:00.000Z") },
        { environmentId: mac, item: approval("run-2:ok", "2026-12-10T08:00:00.000Z") },
      ],
      [
        {
          environmentId: mac,
          item: {
            id: "workflow:w1",
            createdAt: "2026-12-10T07:00:00.000Z",
            doneAt: null,
            question: {} as never,
            run: {} as never,
          },
        },
      ],
      [
        {
          environmentId: vps,
          item: {
            kind: "lost",
            lost: {} as never,
            id: "app-lost:ca_1",
            createdAt: "2026-12-10T06:00:00.000Z",
            doneAt: null,
          },
        },
      ],
      "createdAt",
    );
    expect(page.map((entry) => [entry.source, entry.environmentId, entry.item.id])).toEqual([
      ["automation", vps, "run-1:ok"],
      ["thread", mac, "q1"],
      ["automation", mac, "run-2:ok"],
      ["workflow", mac, "workflow:w1"],
      ["app", vps, "app-lost:ca_1"],
    ]);
    expect(adjacentInboxItem(page, page[1]!, 1, "createdAt")?.item.id).toBe("run-2:ok");
    // Gone from the page, it counts from where it was.
    const rest = page.filter((entry) => entry.item.id !== "q1");
    expect(placeInPage(rest, page[1]!, "createdAt")).toEqual({ index: 1, listed: false });
    expect(adjacentInboxItem(rest, page[1]!, 1, "createdAt")?.item.id).toBe("run-2:ok");
    expect(adjacentInboxItem(rest, page[1]!, -1, "createdAt")?.item.id).toBe("run-1:ok");
    expect(selectedInboxItem(page, { environmentId: mac, id: "run-1:ok" })?.environmentId).toBe(
      vps,
    );
  });
});
