import {
  BotMessageId,
  EnvironmentId,
  type InboxItem,
  InboxItemId,
  IsoDateTime,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";

import {
  type InboxState,
  applyInboxEvent,
  createMergedInboxAtom,
  doneInboxItems,
  findInboxItem,
  findInboxItemForThread,
  inboxUpdates,
  isRecommendedOption,
  mergeEnvironmentInbox,
  optionTitle,
  pendingInboxItems,
  recommendedUserInputDrafts,
  unpublishedDecisions,
  withSentDecisions,
} from "./inbox.ts";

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

const question = (id: string): InboxItem => item(id, "2026-12-10T09:00:00.000Z");
const betweenBots = (id: string): InboxItem => ({
  id: itemId(id),
  threadId: threadId(`thread:${id}`),
  botId: null,
  projectId: projectId("project:one"),
  title: id,
  summary: "",
  createdAt: isoDate("2026-12-10T09:00:00.000Z"),
  readAt: null,
  doneAt: null,
  kind: "between-bots",
  exchangeId: BotMessageId.make(id),
  messages: [],
});
const mac = EnvironmentId.make("mac");
const vps = EnvironmentId.make("vps");
const ids = (entries: ReadonlyArray<{ readonly item: InboxItem }>) =>
  entries.map((entry) => entry.item.id);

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

describe("createMergedInboxAtom", () => {
  const stateOf = (...items: ReadonlyArray<InboxItem>): InboxState => ({
    items,
    othersCount: 1,
    hidden: [],
  });
  const merged = (
    lists: Record<string, AsyncResult.AsyncResult<InboxState, unknown>>,
    environmentIds: ReadonlyArray<EnvironmentId> = Object.keys(lists).map((id) =>
      EnvironmentId.make(id),
    ),
    phases: Record<string, EnvironmentConnectionPhase> = {},
  ) => {
    const atom = createMergedInboxAtom({
      environmentIdsAtom: Atom.make(environmentIds),
      listAtom: (environmentId) => Atom.make(lists[environmentId] ?? AsyncResult.initial()),
      connectionPhaseAtom: (environmentId) => Atom.make(phases[environmentId] ?? null),
    });
    return AtomRegistry.make().get(atom);
  };

  it("merges the environments and adds up the badge and the others count", () => {
    const inbox = merged({
      mac: AsyncResult.success(stateOf(question("a"), betweenBots("b"))),
      vps: AsyncResult.success(
        stateOf(question("c"), item("d", "2026-12-09T09:00:00.000Z", "2026-12-09T10:00:00.000Z")),
      ),
    });
    expect(inbox.items.map((entry) => [entry.environmentId, entry.item.id])).toEqual([
      [mac, "a"],
      [mac, "b"],
      [vps, "c"],
    ]);
    expect(ids(inbox.done)).toEqual(["d"]);
    expect(inbox.badgeCount).toBe(3);
    expect(inbox.othersCount).toBe(2);
  });

  it("keeps the items of a machine that dropped, from the last list it sent", () => {
    const inbox = merged({
      mac: AsyncResult.success(stateOf(question("a"))),
      vps: AsyncResult.failure(Cause.fail("connection lost"), {
        previousSuccess: Option.some(AsyncResult.success(stateOf(question("c")))),
      }),
    });
    expect(ids(inbox.items)).toEqual(["a", "c"]);
    expect(inbox.badgeCount).toBe(2);
    expect(inbox.offlineEnvironmentIds).toEqual([vps]);
  });

  it("flags a machine that is not connected although its last list still reads as a success", () => {
    const inbox = merged(
      {
        mac: AsyncResult.success(stateOf(question("a"))),
        vps: AsyncResult.success(stateOf(question("c"))),
      },
      [mac, vps],
      { mac: "connected", vps: "offline" },
    );
    expect(ids(inbox.items)).toEqual(["a", "c"]);
    expect(inbox.offlineEnvironmentIds).toEqual([vps]);
  });

  it("flags a machine that is reconnecting, with or without a list", () => {
    const inbox = merged(
      { mac: AsyncResult.success(stateOf(question("a"))), vps: AsyncResult.initial() },
      [mac, vps],
      { mac: "reconnecting", vps: "reconnecting" },
    );
    expect(inbox.offlineEnvironmentIds).toEqual([mac, vps]);
    expect(inbox.unansweredEnvironmentIds).toEqual([vps]);
    expect(inbox.loaded).toBe(true);
  });

  it("neither flags nor reads as loaded a machine that is still being reached", () => {
    for (const phase of ["connecting", "available"] as const) {
      const inbox = merged({ mac: AsyncResult.initial() }, [mac], { mac: phase });
      expect(inbox.offlineEnvironmentIds).toEqual([]);
      expect(inbox.loaded).toBe(false);
    }
  });

  it("reads as loaded once every machine sent its list or is away", () => {
    for (const phase of ["offline", "error", "unsupported"] as const) {
      const inbox = merged(
        { mac: AsyncResult.success(stateOf(question("a"))), vps: AsyncResult.initial() },
        [mac, vps],
        { mac: "connected", vps: phase },
      );
      expect(inbox.loaded).toBe(true);
      expect(inbox.offlineEnvironmentIds).toEqual([vps]);
    }
  });

  it("flags no environment while none failed", () => {
    const inbox = merged({
      mac: AsyncResult.success(stateOf(question("a"))),
      vps: AsyncResult.initial(),
    });
    expect(inbox.offlineEnvironmentIds).toEqual([]);
  });

  it("has nothing from a machine that never answered", () => {
    const inbox = merged({
      mac: AsyncResult.success(stateOf(question("a"))),
      vps: AsyncResult.initial(),
    });
    expect(ids(inbox.items)).toEqual(["a"]);
    expect(inbox.badgeCount).toBe(1);
  });

  it("finds an item by environment, and the decision waiting on a thread", () => {
    const inbox = merged({
      mac: AsyncResult.success(stateOf(question("same"))),
      vps: AsyncResult.success(stateOf(question("same"))),
    });
    expect(findInboxItem(inbox, vps, itemId("same"))?.environmentId).toBe(vps);
    expect(findInboxItem(inbox, vps, itemId("other"))).toBeNull();
    expect(findInboxItemForThread(inbox, vps, threadId("thread:same"))?.environmentId).toBe(vps);
    expect(findInboxItemForThread(inbox, vps, threadId("thread:none"))).toBeNull();
  });
});

describe("recommended options", () => {
  const questions = [
    {
      id: "q1",
      options: [{ label: "A (Recommended)" }, { label: "B", value: "b" }],
    },
    { id: "q2", options: [{ label: "C" }] },
  ] as never;

  it("tells the mark from the label", () => {
    expect(isRecommendedOption("Strict schemas (Recommended)")).toBe(true);
    expect(isRecommendedOption("UI flexibility")).toBe(false);
    expect(optionTitle("Strict schemas (Recommended)")).toBe("Strict schemas");
  });

  it("picks each recommended option, and leaves out a question without one", () => {
    expect(recommendedUserInputDrafts(questions, { q1: [1, 0, 7] })).toEqual({
      q1: { selectedOptionValues: ["b", "A (Recommended)"] },
    });
    expect(recommendedUserInputDrafts(questions, undefined)).toEqual({});
  });
});
