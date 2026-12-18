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

import { applyInboxEvent, doneInboxItems, inboxUpdates, pendingInboxItems } from "./inbox.ts";

const itemId = Schema.decodeSync(InboxItemId);
const threadId = Schema.decodeSync(ThreadId);
const projectId = Schema.decodeSync(ProjectId);
const isoDate = Schema.decodeSync(IsoDateTime);
const requestId = Schema.decodeSync(RuntimeRequestId);

const item = (id: string, createdAt: string, doneAt: string | null = null): InboxItem => ({
  kind: "question",
  responseCapability: "live",
  id: itemId(id),
  threadId: threadId(`thread:${id}`),
  botId: null,
  projectId: projectId("project:one"),
  title: id,
  summary: "",
  createdAt: isoDate(createdAt),
  readAt: null,
  doneAt: doneAt === null ? null : isoDate(doneAt),
  requestId: requestId(`request:${id}`),
  questions: [],
});

describe("applyInboxEvent", () => {
  const old = item("old", "2026-12-10T09:00:00.000Z");
  const recent = item("recent", "2026-12-10T10:00:00.000Z");

  it("keeps items newest first through every kind of event", () => {
    const first = applyInboxEvent(
      { items: [], othersCount: 0, hidden: [] },
      {
        type: "snapshot",
        list: { items: [old, recent], badgeCount: 2, othersCount: 0, hidden: [] },
      },
    );
    expect(first.items.map((entry) => entry.id)).toEqual(["recent", "old"]);

    const added = applyInboxEvent(first, {
      type: "upserted",
      item: item("newest", "2026-12-10T11:00:00.000Z"),
    });
    expect(added.items.map((entry) => entry.id)).toEqual(["newest", "recent", "old"]);

    const read = applyInboxEvent(added, {
      type: "upserted",
      item: { ...recent, readAt: isoDate("2026-12-10T12:00:00.000Z") },
    });
    expect(read.items.map((entry) => entry.id)).toEqual(["newest", "recent", "old"]);
    expect(read.items[1]?.readAt).not.toBeNull();

    const removed = applyInboxEvent(read, { type: "removed", id: old.id });
    expect(removed.items.map((entry) => entry.id)).toEqual(["newest", "recent"]);
  });

  it("takes the others count from the snapshot, then from its own event, and keeps the items", () => {
    const first = applyInboxEvent(
      { items: [], othersCount: 0, hidden: [] },
      { type: "snapshot", list: { items: [old], badgeCount: 1, othersCount: 2, hidden: [] } },
    );
    expect(first.othersCount).toBe(2);

    const others = applyInboxEvent(first, { type: "others", othersCount: 5 });
    expect(others).toEqual({ items: first.items, othersCount: 5, hidden: [] });
    expect(others.items).toBe(first.items);

    const added = applyInboxEvent(others, { type: "upserted", item: recent });
    expect(added.othersCount).toBe(5);
  });

  it("takes the hidden requests from each snapshot and keeps them through single changes", () => {
    const first = applyInboxEvent(
      { items: [], othersCount: 0, hidden: [] },
      { type: "snapshot", list: { items: [recent], badgeCount: 1, othersCount: 0, hidden: [old] } },
    );
    expect(first.hidden).toEqual([old]);
    const read = applyInboxEvent(first, {
      type: "upserted",
      item: { ...recent, readAt: isoDate("2026-12-10T12:00:00.000Z") },
    });
    expect(read.hidden).toEqual([old]);

    const again = applyInboxEvent(read, {
      type: "snapshot",
      list: { items: [old, recent], badgeCount: 2, othersCount: 0, hidden: [] },
    });
    expect(again.hidden).toEqual([]);
    expect(again.items.map((entry) => entry.id)).toEqual(["recent", "old"]);
  });

  it("leaves out what is done", () => {
    const done = item("done", "2026-12-10T08:00:00.000Z", "2026-12-10T08:30:00.000Z");
    expect(pendingInboxItems([old, done]).map((entry) => entry.id)).toEqual(["old"]);
  });

  it("keeps updates out of the decisions and sorts Done by when it was decided", () => {
    const update: InboxItem = {
      kind: "task-done",
      id: itemId("update"),
      threadId: threadId("thread:update"),
      botId: null,
      projectId: projectId("project:one"),
      title: "update",
      summary: "",
      createdAt: isoDate("2026-12-10T07:00:00.000Z"),
      readAt: null,
      doneAt: null,
      result: "Finished.",
    };
    const early = item("early", "2026-12-10T10:00:00.000Z", "2026-12-10T10:30:00.000Z");
    const late = item("late", "2026-12-10T08:00:00.000Z", "2026-12-10T11:00:00.000Z");
    const all = [old, update, early, late];
    expect(pendingInboxItems(all).map((entry) => entry.id)).toEqual(["old"]);
    expect(inboxUpdates(all).map((entry) => entry.id)).toEqual(["update"]);
    expect(doneInboxItems(all).map((entry) => entry.id)).toEqual(["late", "early"]);
  });
});
