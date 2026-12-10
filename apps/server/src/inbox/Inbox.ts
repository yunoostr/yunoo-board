import {
  type InboxEvent,
  InboxItem,
  InboxItemId,
  type InboxList,
  type InboxMarkDoneInput,
  type InboxMarkReadInput,
  InboxStorageError,
  inboxBadgeCount,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  isDelegatedAppThread,
  ProviderRequestKind,
  type ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";

type Marks = { readonly readAt: string | null; readonly doneAt: string | null };

const isProviderRequestKind = Schema.is(ProviderRequestKind);
const sameItem = Schema.toEquivalence(InboxItem);
const itemId = (...parts: ReadonlyArray<string | number>) => InboxItemId.make(parts.join(":"));

// Claude and Codex agents are told to mark the option they recommend with "(Recommended)".
const RECOMMENDED = /\(recommended\)/i;
const recommendedFirst = (question: OrchestrationV2UserInputQuestion) => ({
  ...question,
  options: [
    ...question.options.filter((option) => RECOMMENDED.test(option.label)),
    ...question.options.filter((option) => !RECOMMENDED.test(option.label)),
  ],
});

/** What waits for the owner in one thread, before read and done are applied. */
function threadInboxItems(
  thread: OrchestrationV2AppThread,
  pendingRequests: ReadonlyArray<OrchestrationV2RuntimeRequest>,
  requestItems: ReadonlyArray<OrchestrationV2TurnItem>,
  isDone: (id: InboxItemId) => boolean,
): ReadonlyArray<InboxItem> {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return [];
  const base = { threadId: thread.id, botId: thread.botId ?? null, projectId: thread.projectId };
  const marks = { title: thread.title, readAt: null, doneAt: null };
  const items: Array<InboxItem> = [];
  // A delegated thread's questions go to the agent that delegated it first; its approvals do not.
  const delegated = isDelegatedAppThread(thread);
  for (const request of pendingRequests) {
    if (request.status !== "pending") continue;
    const createdAt = DateTime.formatIso(request.createdAt);
    const card = requestItems.find(
      (item) =>
        (item.type === "user_input_request" || item.type === "approval_request") &&
        item.requestId === request.id,
    );
    if (request.kind === "user_input") {
      if (delegated) continue;
      const questions = card?.type === "user_input_request" ? card.questions : [];
      items.push({
        ...base,
        ...marks,
        id: itemId("question", thread.id, request.id),
        kind: "question",
        summary: questions[0]?.question ?? "",
        createdAt,
        requestId: request.id,
        questions: questions.map(recommendedFirst),
      });
    } else if (isProviderRequestKind(request.kind)) {
      const approval = card?.type === "approval_request" ? card : undefined;
      items.push({
        ...base,
        ...marks,
        id: itemId("approval", thread.id, request.id),
        kind: "approval",
        summary: approval?.reason ?? approval?.prompt ?? "",
        createdAt,
        requestId: request.id,
        requestKind: request.kind,
        command: approval?.prompt ?? null,
        reason: approval?.reason ?? null,
        worktreePath: thread.worktreePath,
        runtimeMode: thread.runtimeMode,
        options: approval?.options ?? [],
        projectRules: approval?.projectRules ?? null,
      });
    }
  }
  if (thread.botId === undefined) return items;
  for (const link of thread.pullRequests ?? []) {
    const snapshot = link.snapshot;
    // One id per pull request: read and done carry over to a new ready head unless the item left in between.
    const id = itemId("pr-ready", thread.id, link.host, link.repository, link.number);
    if (link.source === "stack-dismissed" || snapshot === null) continue;
    // A pull request merged from the inbox is marked done first, so it stays listed as done.
    const listed =
      snapshot.state === "merged"
        ? isDone(id)
        : snapshot.state === "open" &&
          !snapshot.isDraft &&
          snapshot.checksState === "passing" &&
          snapshot.mergeability !== "conflicting";
    if (!listed) continue;
    items.push({
      ...base,
      ...marks,
      id,
      kind: "pr-ready",
      summary: snapshot.title,
      createdAt: snapshot.updatedAt ?? link.linkedAt,
      pullRequest: {
        url: link.url,
        host: link.host,
        repository: link.repository,
        number: link.number,
        title: snapshot.title,
        headBranch: snapshot.headBranch,
        baseBranch: snapshot.baseBranch,
        reviewDecision: snapshot.reviewDecision ?? null,
        additions: snapshot.additions ?? null,
        deletions: snapshot.deletions ?? null,
        changedFiles: snapshot.changedFiles ?? null,
      },
    });
  }
  return items;
}

const affectsInbox = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "runtime-request.updated" ||
  (event.type === "turn-item.updated" &&
    (event.payload.type === "user_input_request" || event.payload.type === "approval_request"));

export class Inbox extends Context.Service<
  Inbox,
  {
    readonly list: Effect.Effect<InboxList>;
    /** The whole list first, then each change. */
    readonly events: Stream.Stream<InboxEvent>;
    /** Ids no longer in the inbox are skipped. */
    readonly markRead: (input: InboxMarkReadInput) => Effect.Effect<void, InboxStorageError>;
    readonly markDone: (input: InboxMarkDoneInput) => Effect.Effect<void, InboxStorageError>;
    /** Reads the thread again and publishes what changed. */
    readonly refreshThread: (threadId: ThreadId) => Effect.Effect<void>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    /** Every active thread that may hold an item. */
    readonly rebuild: Effect.Effect<void>;
  }
>()("yunoo/inbox/Inbox") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const changes = yield* PubSub.unbounded<InboxEvent>();
  const lock = yield* Semaphore.make(1);
  const byThread = new Map<ThreadId, ReadonlyMap<InboxItemId, InboxItem>>();
  const marks = new Map<InboxItemId, Marks>();

  const rows = yield* sql<{
    readonly item_id: string;
    readonly read_at: string | null;
    readonly done_at: string | null;
  }>`SELECT item_id, read_at, done_at FROM inbox_item_states`.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("reading the inbox state failed", { cause }).pipe(Effect.as([])),
    ),
  );
  for (const row of rows) {
    marks.set(InboxItemId.make(row.item_id), { readAt: row.read_at, doneAt: row.done_at });
  }

  const withMarks = (item: InboxItem): InboxItem => {
    const mark = marks.get(item.id);
    return mark === undefined ? item : { ...item, ...mark };
  };
  const allItems = () =>
    [...byThread.values()]
      .flatMap((items) => [...items.values()].map(withMarks))
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  const publish = (event: InboxEvent) => PubSub.publish(changes, event).pipe(Effect.asVoid);

  const forget = (ids: ReadonlyArray<InboxItemId>) =>
    ids.length === 0
      ? Effect.void
      : sql`DELETE FROM inbox_item_states WHERE item_id IN ${sql.in(ids)}`.pipe(
          Effect.tap(() => Effect.sync(() => ids.forEach((id) => marks.delete(id)))),
          Effect.catchCause((cause) =>
            Effect.logWarning("forgetting inbox state failed", { cause }),
          ),
        );

  const readThread = Effect.fn("Inbox.readThread")(
    function* (threadId: ThreadId) {
      const records = yield* projections.getThreadRecords(threadId, ["runtimeRequests"], {
        runtimeRequestStatuses: ["pending"],
      });
      const requestIds = records.runtimeRequests.map((request) => request.id);
      const { turnItems } =
        requestIds.length === 0
          ? { turnItems: [] }
          : yield* projections.getThreadRecords(threadId, ["turnItems"], {
              turnItemRequestIds: requestIds,
            });
      return threadInboxItems(
        records.thread,
        records.runtimeRequests,
        turnItems,
        (id) => (marks.get(id)?.doneAt ?? null) !== null,
      );
    },
    Effect.catchTags({
      ProjectionStoreThreadNotFoundError: () => Effect.succeed<ReadonlyArray<InboxItem>>([]),
    }),
  );

  /** False when the thread could not be read; its items are left as they were. */
  const refresh = (threadId: ThreadId) =>
    readThread(threadId).pipe(
      Effect.flatMap((items) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            const before = byThread.get(threadId) ?? new Map<InboxItemId, InboxItem>();
            const after = new Map(items.map((item) => [item.id, item] as const));
            if (after.size === 0) byThread.delete(threadId);
            else byThread.set(threadId, after);
            const removed = [...before.keys()].filter((id) => !after.has(id));
            yield* forget(removed);
            for (const id of removed) yield* publish({ type: "removed", id });
            for (const item of after.values()) {
              const previous = before.get(item.id);
              if (previous !== undefined && sameItem(previous, item)) {
                continue;
              }
              yield* publish({ type: "upserted", item: withMarks(item) });
            }
          }),
        ),
      ),
      Effect.as(true),
      Effect.catchCause((cause) =>
        Effect.logWarning("refreshing the inbox of a thread failed", { threadId, cause }).pipe(
          Effect.as(false),
        ),
      ),
    );

  const refreshThread: Inbox["Service"]["refreshThread"] = (threadId) =>
    Effect.asVoid(refresh(threadId));

  // Only a complete build may forget state, or one unreadable thread would lose its marks.
  const forgetLeftovers = lock.withPermits(1)(
    Effect.suspend(() => {
      const present = new Set(allItems().map((item) => item.id));
      return forget([...marks.keys()].filter((id) => !present.has(id)));
    }),
  );

  const handle: Inbox["Service"]["handle"] = (event) =>
    affectsInbox(event) ? refreshThread(event.threadId) : Effect.void;

  const rebuild: Inbox["Service"]["rebuild"] = projections
    .getShellSnapshot({ location: "active" })
    .pipe(
      Effect.flatMap((snapshot) => {
        const candidates = snapshot.threads
          .filter(
            (shell) =>
              shell.pendingRuntimeRequest !== null ||
              (shell.botId !== undefined && (shell.pullRequests?.length ?? 0) > 0),
          )
          .map((shell) => shell.id);
        // Threads already listed are read again too, so a build after a restart drops their stale items.
        return Effect.forEach(new Set([...candidates, ...byThread.keys()]), refresh);
      }),
      Effect.flatMap((refreshed) => (refreshed.every(Boolean) ? forgetLeftovers : Effect.void)),
      Effect.catchCause((cause) => Effect.logWarning("building the inbox failed", { cause })),
    );

  const mark = Effect.fn("Inbox.mark")(function* (
    ids: ReadonlyArray<InboxItemId>,
    field: keyof Marks,
    on: boolean,
  ) {
    const at = on ? DateTime.formatIso(yield* DateTime.now) : null;
    const present = allItems().filter((item) => ids.includes(item.id));
    const changed = present.filter((item) => (item[field] === null) === on);
    if (changed.length === 0) return;
    const next = changed.map((item) => ({
      item,
      marks: { readAt: item.readAt, doneAt: item.doneAt, [field]: at },
    }));
    yield* sql
      .withTransaction(
        Effect.forEach(
          next,
          ({ item, marks: value }) => sql`
                INSERT INTO inbox_item_states (item_id, read_at, done_at)
                VALUES (${item.id}, ${value.readAt}, ${value.doneAt})
                ON CONFLICT (item_id) DO UPDATE SET
                  read_at = excluded.read_at,
                  done_at = excluded.done_at
              `,
          { discard: true },
        ),
      )
      .pipe(Effect.mapError((cause) => new InboxStorageError({ operation: "write", cause })));
    for (const { item, marks: value } of next) {
      marks.set(item.id, value);
      yield* publish({ type: "upserted", item: { ...item, ...value } });
    }
  }, lock.withPermits(1));

  const list: Inbox["Service"]["list"] = Effect.sync(() => {
    const items = allItems();
    return { items, badgeCount: inboxBadgeCount(items) };
  });

  const events: Inbox["Service"]["events"] = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changes);
      const first: InboxEvent = { type: "snapshot", list: yield* list };
      return Stream.make(first).pipe(Stream.concat(Stream.fromSubscription(subscription)));
    }),
  );

  return Inbox.of({
    list,
    events,
    markRead: Effect.fn("Inbox.markRead")((input) => mark(input.ids, "readAt", input.read)),
    markDone: Effect.fn("Inbox.markDone")((input) => mark(input.ids, "doneAt", input.done)),
    refreshThread,
    handle,
    rebuild,
  });
});

export const layer = Layer.effect(Inbox, make);

const FOLLOW_RETRY_DELAY = "5 seconds";

/**
 * Builds the inbox, then follows every domain event from where the build started. When the event
 * stream fails it builds again and follows from there, so no event is lost in between.
 */
export const start = Effect.gen(function* () {
  const inbox = yield* Inbox;
  const eventSink = yield* EventSink.EventSinkV2;
  const follow = Effect.gen(function* () {
    const fromSequence = yield* eventSink.latestSequence();
    yield* inbox.rebuild;
    yield* Stream.runForEach(eventSink.stream({ afterSequence: fromSequence }), (stored) =>
      inbox.handle(stored.event),
    );
  });
  yield* forkParked(
    follow.pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning(
          `the inbox stopped following thread events; restarting in ${FOLLOW_RETRY_DELAY}`,
          { cause },
        ),
      ),
      Effect.retry(Schedule.spaced(FOLLOW_RETRY_DELAY)),
      Effect.ignore,
    ),
  );
});
