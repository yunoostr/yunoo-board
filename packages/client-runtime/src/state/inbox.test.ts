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

import { applyInboxEvent, pendingInboxItems } from "./inbox.ts";

const itemId = Schema.decodeSync(InboxItemId);
const threadId = Schema.decodeSync(ThreadId);
const projectId = Schema.decodeSync(ProjectId);
const isoDate = Schema.decodeSync(IsoDateTime);
const requestId = Schema.decodeSync(RuntimeRequestId);

const item = (id: string, createdAt: string, doneAt: string | null = null): InboxItem => ({
  kind: "question",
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
    const first = applyInboxEvent([], {
      type: "snapshot",
      list: { items: [old, recent], badgeCount: 2 },
    });
    expect(first.map((entry) => entry.id)).toEqual(["recent", "old"]);

    const added = applyInboxEvent(first, {
      type: "upserted",
      item: item("newest", "2026-12-10T11:00:00.000Z"),
    });
    expect(added.map((entry) => entry.id)).toEqual(["newest", "recent", "old"]);

    const read = applyInboxEvent(added, {
      type: "upserted",
      item: { ...recent, readAt: isoDate("2026-12-10T12:00:00.000Z") },
    });
    expect(read.map((entry) => entry.id)).toEqual(["newest", "recent", "old"]);
    expect(read[1]?.readAt).not.toBeNull();

    const removed = applyInboxEvent(read, { type: "removed", id: old.id });
    expect(removed.map((entry) => entry.id)).toEqual(["newest", "recent"]);
  });

  it("leaves out what is done", () => {
    const done = item("done", "2026-12-10T08:00:00.000Z", "2026-12-10T08:30:00.000Z");
    expect(pendingInboxItems([old, done]).map((entry) => entry.id)).toEqual(["old"]);
  });
});
