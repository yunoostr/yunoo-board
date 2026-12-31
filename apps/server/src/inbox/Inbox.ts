import {
  CommandId,
  type InboxEvent,
  type InboxIssuePlanItem,
  InboxItem,
  type InboxPullRequestReadyItem,
  type InboxQuestionItem,
  INBOX_ANSWER_LIMIT,
  type ProviderUserInputAnswers,
  InboxItemId,
  type InboxList,
  type InboxTicket,
  type InboxMarkDoneInput,
  type InboxMarkReadInput,
  type InboxOutcome,
  InboxStorageError,
  inboxBadgeCount,
  isInboxUpdate,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
  isDelegatedAppThread,
  linkOriginIsFenced,
  MessageId,
  type PreviewEvent,
  ProviderRequestKind,
  ThreadId,
  type ThreadPullRequestKey,
  threadIssueKeyOf,
} from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import * as IssueService from "../issue/IssueService.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PreviewManager from "../preview/Manager.ts";
import { listLinkedPullRequestThreads } from "../pullRequest/linkedThreads.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { forkParked } from "../serverActivation.ts";
import {
  normalizeThreadPullRequestKey,
  threadPullRequestKeyOf,
  threadPullRequestKeysEqual,
  visibleThreadPullRequests,
} from "../sourceControl/threadPullRequests.ts";
import { recommendedFirst, withAsk } from "./inboxAsk.ts";
import {
  hiddenItems,
  itemTicket,
  publishedItems,
  ticketIssue,
  threadTicket,
  ticketTitle,
} from "./inboxTickets.ts";
import { pullRequestBlocker } from "./pullRequestReadiness.ts";

type Marks = { readonly readAt: string | null; readonly doneAt: string | null };

const isProviderRequestKind = Schema.is(ProviderRequestKind);
const decodeItemJson = Schema.decodeEffect(Schema.fromJsonString(InboxItem));
const encodeItemJson = Schema.encodeEffect(Schema.fromJsonString(InboxItem));
const sameItem = Schema.toEquivalence(InboxItem);
const itemId = (...parts: ReadonlyArray<string | number>) => InboxItemId.make(parts.join(":"));

/** How soon after a Stop the cancel of an open request still counts as that Stop. */
const STOP_WINDOW_MS = 60_000;
const UPDATE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DECIDED = 100;
const RESULT_LIMIT = 2000;
const SUMMARY_LIMIT = 200;
const clip = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

const clipAnswer = (answer: ProviderUserInputAnswers[string]) =>
  typeof answer === "string" ? clip(answer, INBOX_ANSWER_LIMIT) : answer;
const clipAnswers = (answers: ProviderUserInputAnswers): ProviderUserInputAnswers =>
  Object.fromEntries(
    Object.entries(answers).map(([id, answer]) => [
      id,
      Array.isArray(answer) ? answer.map(clipAnswer) : clipAnswer(answer),
    ]),
  );

const RUNNING = new Set<string>(["preparing", "queued", "starting", "running", "waiting"]);

/**
 * An issue's risk is read again when its pull request changes, at most this often. A tracker that
 * failed is not asked again before this either.
 */
const RISK_READ_INTERVAL_MS = 60 * 1000;
/** A risk read is kept at most this long, so a label added later shows even on a quiet pull request. */
const RISK_MAX_AGE_MS = 5 * 60 * 1000;
const RISK_READ_TIMEOUT = "10 seconds";
const MERGE_TIMEOUT = "2 minutes";

/**
 * Whether the issue's labels let its bot merge a ready pull request alone: `risk:low` or
 * `risk:medium`. No risk label counts as `risk:high`.
 */
const botMergesAlone = (labels: ReadonlyArray<{ readonly name: string }>) => {
  const names = new Set(labels.map((label) => label.name.trim().toLowerCase()));
  return !names.has("risk:high") && (names.has("risk:low") || names.has("risk:medium"));
};

interface RiskRead {
  readonly botMergesAlone: boolean;
  readonly readMillis: number;
  /** The ready pull requests as they were when the risk was read. */
  readonly pullRequests: string;
}

interface FinishedRun {
  readonly completedAt: string;
  readonly text: string;
}

interface Decision {
  readonly id: InboxItemId;
  readonly outcome: InboxOutcome;
  readonly decidedAt: string;
  /** What was answered to a question, for the conversations that show it. */
  readonly answer?: Pick<InboxQuestionItem, "answers" | "answeredByAgent" | "dismissed">;
}

/** What tells the space of a thread that no bot is on. */
const spaceFields = ({ botId, originBot, spaceId }: OrchestrationV2AppThread) =>
  botId === undefined
    ? {
        // One with a link session is a bot of another server.
        ...(originBot === undefined || originBot.linkSessionId !== undefined
          ? {}
          : { originBotId: originBot.botId }),
        ...(spaceId === undefined ? {} : { spaceId }),
      }
    : {};

/**
 * What waits for the owner in one thread, before read and done are applied. `busyPullRequests`
 * holds the `threadPullRequestKeyOf` keys of pull requests a bot works on, in any thread.
 */
/** A thread an agent opened, with `create_threads` or `delegate_task`: it answers to that agent. */
const isLaunchedThread = (thread: OrchestrationV2AppThread) =>
  thread.spawnedBy !== undefined || isDelegatedAppThread(thread);

/** A thread from a link paired below full access, which may not merge itself either. */
const isLimitedByLink = (thread: OrchestrationV2AppThread) =>
  thread.linkOrigin !== undefined && linkOriginIsFenced(thread.linkOrigin);

function buildThreadInboxItems(
  thread: OrchestrationV2AppThread,
  pendingRequests: ReadonlyArray<OrchestrationV2RuntimeRequest>,
  requestItems: ReadonlyArray<OrchestrationV2TurnItem>,
  finished: FinishedRun | null,
  busyPullRequests: ReadonlySet<string>,
  /** The bot's latest message: what it wrote just before a pending question. */
  lastMessage: OrchestrationV2ConversationMessage | undefined = undefined,
): ReadonlyArray<InboxItem> {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return [];
  const base = {
    threadId: thread.id,
    botId: thread.botId ?? null,
    ...spaceFields(thread),
    projectId: thread.projectId,
  };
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
      // The context of a question is what the bot wrote in its run just before asking.
      const context =
        card !== undefined && lastMessage !== undefined && lastMessage.runId === card.runId
          ? lastMessage.text.trim()
          : "";
      items.push({
        ...base,
        ...marks,
        id: itemId("question", thread.id, request.id),
        kind: "question",
        // Keep the end: what the bot wrote right before its question.
        summary: context.length > RESULT_LIMIT ? `…${context.slice(1 - RESULT_LIMIT)}` : context,
        createdAt,
        requestId: request.id,
        responseCapability:
          request.responseCapability.type === "not_resumable" ? "not_resumable" : "live",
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
        ...(approval === undefined ? { detailPending: true as const } : {}),
        ...(approval?.appCall === undefined ? {} : { appCall: approval.appCall }),
        projectRules: approval?.projectRules ?? null,
      });
    }
  }
  if (thread.botId === undefined) return items;
  // A launched thread's result goes back to the thread that launched it.
  if (finished !== null && !isLaunchedThread(thread)) {
    items.push({
      ...base,
      ...marks,
      id: itemId("task-done", thread.id),
      kind: "task-done",
      summary: clip(finished.text.split("\n", 1)[0] ?? "", SUMMARY_LIMIT),
      createdAt: finished.completedAt,
      result: clip(finished.text, RESULT_LIMIT),
    });
  }
  for (const link of thread.pullRequests ?? []) {
    const snapshot = link.snapshot;
    // One id per pull request, whatever threads link it: read and done carry over to a new ready
    // head unless the item left in between.
    const id = itemId("pr-ready", link.host, link.repository, link.number);
    if (
      link.source === "stack-dismissed" ||
      snapshot === null ||
      pullRequestBlocker(
        snapshot,
        busyPullRequests.has(threadPullRequestKeyOf(link)),
        link.botApprovedHeadSha,
      ) !== null
    ) {
      continue;
    }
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
        ...(snapshot.headSha === undefined ? {} : { headSha: snapshot.headSha }),
      },
    });
  }
  return items;
}

const threadInboxItems = (...args: Parameters<typeof buildThreadInboxItems>) =>
  buildThreadInboxItems(...args).map(withAsk);

/** A run started or ended: whether a bot works on the thread's pull requests changed. */
const startsOrEndsRun = (event: OrchestrationV2DomainEvent) =>
  event.type === "run.created" ||
  (event.type === "run.updated" && !RUNNING.has(event.payload.status));

const affectsInbox = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "runtime-request.updated" ||
  startsOrEndsRun(event) ||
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
    readonly handlePreview: (event: PreviewEvent) => Effect.Effect<void>;
    /**
     * What another service holds for the owner, which puts it back after a restart: assigned bots'
     * plans. Then the owner's decision.
     */
    readonly putHeld: (item: InboxIssuePlanItem) => Effect.Effect<void>;
    readonly decideHeld: (id: InboxItemId, outcome: InboxOutcome) => Effect.Effect<void>;
    /** Every active thread that may hold an item. */
    readonly rebuild: Effect.Effect<void>;
    /** Waits for the first build to end, after which the list holds what was there at start. */
    readonly built: Effect.Effect<void>;
  }
>()("yunoo/inbox/Inbox") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const issues = yield* IssueService.IssueService;
  const bots = yield* Bots.Bots;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const changes = yield* PubSub.unbounded<InboxEvent>();
  const firstBuild = yield* Deferred.make<void>();
  const lock = yield* Semaphore.make(1);
  const byThread = new Map<ThreadId, ReadonlyMap<InboxItemId, InboxItem>>();
  const marks = new Map<InboxItemId, Marks>();
  const decided = new Map<InboxItemId, InboxItem>();
  const previews = new Map<InboxItemId, InboxItem>();
  const held = new Map<InboxItemId, InboxItem>();

  const decidedRows = yield* sql<{ readonly item_id: string; readonly payload_json: string }>`
    SELECT item_id, payload_json FROM inbox_decided_items ORDER BY decided_at DESC LIMIT ${MAX_DECIDED}
  `.pipe(
    Effect.flatMap((found) =>
      Effect.forEach(
        found,
        (row) =>
          decodeItemJson(row.payload_json).pipe(
            Effect.map((item) => ({ item, unreadable: null })),
            Effect.catchCause(() => Effect.succeed({ item: null, unreadable: row.item_id })),
          ),
        { concurrency: 1 },
      ),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning("reading the decided inbox items failed", { cause }).pipe(Effect.as([])),
    ),
  );
  for (const { item } of decidedRows) if (item !== null) decided.set(item.id, item);
  const unreadable = decidedRows.flatMap((row) =>
    row.unreadable === null ? [] : [row.unreadable],
  );
  if (unreadable.length > 0) {
    yield* sql`DELETE FROM inbox_decided_items WHERE item_id IN ${sql.in(unreadable)}`.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("dropping unreadable decided inbox items failed", { cause }),
      ),
    );
  }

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

  // A pull request item's id held its thread until it was listed once per pull request: move the
  // state of `pr-ready:<threadId>:…` to `pr-ready:…`, the latest read and done winning.
  yield* Effect.gen(function* () {
    const legacy = yield* sql<{ readonly item_id: string; readonly thread_id: string }>`
      SELECT s.item_id, t.thread_id
      FROM inbox_item_states AS s
      JOIN orchestration_v2_projection_threads AS t
        ON substr(s.item_id, 1, length(t.thread_id) + 10) = 'pr-ready:' || t.thread_id || ':'
      WHERE s.item_id LIKE 'pr-ready:%'
    `;
    if (legacy.length === 0) return;
    // One thread id may start another: the longest that matches is the thread.
    const threadOf = new Map<string, string>();
    for (const row of legacy) {
      if (row.thread_id.length > (threadOf.get(row.item_id)?.length ?? -1)) {
        threadOf.set(row.item_id, row.thread_id);
      }
    }
    const latest = (a: string | null, b: string | null) =>
      a === null ? b : b === null || a > b ? a : b;
    const moved = new Map<InboxItemId, Marks>();
    for (const [oldId, threadId] of threadOf) {
      const id = itemId("pr-ready", oldId.slice(`pr-ready:${threadId}:`.length));
      const from = marks.get(InboxItemId.make(oldId));
      const into = moved.get(id) ?? marks.get(id) ?? { readAt: null, doneAt: null };
      moved.set(id, {
        readAt: latest(into.readAt, from?.readAt ?? null),
        doneAt: latest(into.doneAt, from?.doneAt ?? null),
      });
    }
    const oldIds = [...threadOf.keys()];
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const [id, value] of moved) {
          yield* sql`
            INSERT INTO inbox_item_states (item_id, read_at, done_at)
            VALUES (${id}, ${value.readAt}, ${value.doneAt})
            ON CONFLICT (item_id) DO UPDATE SET
              read_at = excluded.read_at,
              done_at = excluded.done_at
          `;
        }
        yield* sql`DELETE FROM inbox_item_states WHERE item_id IN ${sql.in(oldIds)}`;
      }),
    );
    for (const oldId of oldIds) marks.delete(InboxItemId.make(oldId));
    for (const [id, value] of moved) marks.set(id, value);
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("moving the state of pull request items failed", { cause }),
    ),
  );

  /** Each thread's ticket, as last read. */
  const tickets = new Map<ThreadId, InboxTicket>();

  /** A listed item as the owner sees it: with read, done and its ticket. */
  const present = (item: InboxItem): InboxItem => {
    const ticket = itemTicket(item, tickets.get(item.threadId));
    return { ...item, ...marks.get(item.id), ticket, title: ticketTitle(ticket) };
  };
  /** Every request and update still open, including those their ticket does not show. */
  const liveItems = () =>
    [
      ...[...byThread.values()].flatMap((items) => [...items.values()]),
      ...previews.values(),
      ...held.values(),
    ].map(present);
  /** Threads that move on without the owner: a bot at work, or a pull request its bot merges. */
  const moving = new Set<ThreadId>();
  /** Tickets with a thread moving on and nothing published for the owner. */
  const countOthers = (items: ReadonlyArray<InboxItem>) => {
    const forOwner = new Set(
      items
        .filter((item) => item.doneAt === null && !isInboxUpdate(item))
        .map((item) => item.ticket?.key),
    );
    const keys = new Set([...moving].map((threadId) => tickets.get(threadId)?.key ?? threadId));
    return [...keys].filter((key) => !forOwner.has(key)).length;
  };
  /** What the inbox lists, and the open requests their ticket does not show. */
  const view = (): InboxList => {
    const all = [...liveItems(), ...decided.values()];
    const items = publishedItems(all);
    return {
      items,
      badgeCount: inboxBadgeCount(items),
      othersCount: countOthers(items),
      hidden: hiddenItems(all, items),
    };
  };
  const allItems = () => view().items;
  const publish = (event: InboxEvent) => PubSub.publish(changes, event).pipe(Effect.asVoid);

  /**
   * What the owner saw last. Every change publishes the difference, under the lock; a change to
   * the hidden requests publishes the whole list again, an event every client already reads.
   */
  const initial = view();
  let shown = new Map(initial.items.map((item) => [item.id, item] as const));
  let hidden = initial.hidden;
  let others = initial.othersCount;
  const sync = Effect.suspend(() => {
    const now = view();
    const next = new Map(now.items.map((item) => [item.id, item] as const));
    const hiddenChanged =
      hidden.length !== now.hidden.length ||
      hidden.some((item, index) => {
        const other = now.hidden[index];
        return other === undefined || (item !== other && !sameItem(item, other));
      });
    // A new count of others goes out the same way: clients older than the `others` event read it.
    const events: ReadonlyArray<InboxEvent> =
      hiddenChanged || now.othersCount !== others
        ? [{ type: "snapshot", list: now }]
        : [
            ...[...shown.keys()]
              .filter((id) => !next.has(id))
              .map((id): InboxEvent => ({ type: "removed", id })),
            ...[...next.values()]
              .filter((item) => {
                const previous = shown.get(item.id);
                return previous === undefined || (previous !== item && !sameItem(previous, item));
              })
              .map((item): InboxEvent => ({ type: "upserted", item })),
          ];
    shown = next;
    hidden = now.hidden;
    others = now.othersCount;
    return Effect.forEach(events, publish, { discard: true });
  });

  const forget = (ids: ReadonlyArray<InboxItemId>) =>
    ids.length === 0
      ? Effect.void
      : sql`DELETE FROM inbox_item_states WHERE item_id IN ${sql.in(ids)}`.pipe(
          Effect.tap(() => Effect.sync(() => ids.forEach((id) => marks.delete(id)))),
          Effect.catchCause((cause) =>
            Effect.logWarning("forgetting inbox state failed", { cause }),
          ),
        );

  /** `running` while the thread's latest turn has not ended: its update stays as it was. */
  const readFinishedRun = Effect.fn("Inbox.readFinishedRun")(function* (
    thread: OrchestrationV2AppThread,
  ) {
    if (thread.botId === undefined || thread.archivedAt !== null || thread.deletedAt !== null) {
      return null;
    }
    const { runs } = yield* projections.getThreadRecords(thread.id, ["runs"], {
      latestRunLimit: 1,
    });
    const run = runs.at(-1);
    if (run !== undefined && RUNNING.has(run.status)) return "running" as const;
    if (run?.status !== "completed" || run.completedAt === null) return null;
    const now = yield* DateTime.now;
    if (DateTime.toEpochMillis(now) - DateTime.toEpochMillis(run.completedAt) > UPDATE_WINDOW_MS) {
      return null;
    }
    const { messages } = yield* projections.getThreadRecords(thread.id, ["messages"], {
      messageRoles: ["assistant"],
      recentMessageLimit: 1,
    });
    return {
      completedAt: DateTime.formatIso(run.completedAt),
      text: messages.at(-1)?.text.trim() ?? "",
    };
  });

  const linkedThreads = (key: ThreadPullRequestKey) =>
    listLinkedPullRequestThreads(key).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  /** Whether the thread's latest run is under way, or its watch of the pull request awaits checks. */
  const worksOn = Effect.fn("Inbox.worksOn")(function* (
    threadId: ThreadId,
    key: ThreadPullRequestKey,
  ) {
    const { thread, runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
      latestRunLimit: 1,
    });
    const status = runs.at(-1)?.status;
    return (
      (status !== undefined && RUNNING.has(status)) ||
      visibleThreadPullRequests(thread.pullRequests ?? []).some(
        (link) => threadPullRequestKeysEqual(link, key) && link.watch?.checksPending === true,
      )
    );
  });

  /**
   * Keys of the thread's pull requests that pass every other ready rule but that someone works on:
   * this thread or any other unarchived one linked to the same pull request, with a bot or not.
   */
  const readBusyPullRequests = Effect.fn("Inbox.readBusyPullRequests")(function* (
    thread: OrchestrationV2AppThread,
    running: boolean,
  ) {
    const busy = new Set<string>();
    if (thread.archivedAt !== null || thread.deletedAt !== null) return busy;
    for (const link of visibleThreadPullRequests(thread.pullRequests ?? [])) {
      if (
        link.snapshot === null ||
        pullRequestBlocker(link.snapshot, false, link.botApprovedHeadSha) !== null
      ) {
        continue;
      }
      const key = threadPullRequestKeyOf(link);
      if (running || link.watch?.checksPending === true) {
        busy.add(key);
        continue;
      }
      const { threads } = yield* linkedThreads(link);
      // This thread too: `running` only knows a bot thread's run.
      const ids = new Set([
        thread.id,
        ...threads.filter((other) => other.archivedAt === null).map((other) => other.id),
      ]);
      for (const id of ids) {
        const working = yield* worksOn(id, link).pipe(
          Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed(false) }),
        );
        if (working) {
          busy.add(key);
          break;
        }
      }
    }
    return busy;
  });

  /** Each issue's latest risk read, by `threadIssueKeyOf`. */
  const risks = new Map<string, RiskRead>();
  /** When each tracker (kind and host) last failed a risk read. */
  const trackerFailures = new Map<string, number>();

  /**
   * Whether the thread's bot may merge its ready pull request alone: the bot has the right, and
   * the ticket's issue is labelled `risk:low` or `risk:medium`. Read outside the inbox lock, so a
   * slow tracker does not hold the inbox. A failed read keeps the pull request for the owner, and
   * the tracker is left alone for a while.
   */
  const readRisk = Effect.fn("Inbox.readRisk")(function* (threadId: ThreadId) {
    const thread = yield* projections.findThread(threadId);
    if (thread === null || thread.botId === undefined || thread.archivedAt !== null) return false;
    // The merge is left to the bot's own thread or to the one that launched this one.
    if (isLaunchedThread(thread) || isLimitedByLink(thread)) return false;
    const issue = ticketIssue(thread);
    if (issue === undefined) return false;
    const pullRequests = (thread.pullRequests ?? [])
      .flatMap((link) =>
        link.source === "stack-dismissed" ||
        link.snapshot === null ||
        pullRequestBlocker(link.snapshot, false, link.botApprovedHeadSha) !== null
          ? []
          : [`${link.url}@${link.snapshot.headSha ?? ""}@${link.snapshot.updatedAt ?? ""}`],
      )
      .toSorted()
      .join(" ");
    if (pullRequests === "") return false;
    // Only a bot with the right merges alone; without it the pull request waits for the owner.
    const allowed = yield* bots.get(thread.botId).pipe(
      Effect.map((bot) => bot.mergesAlone),
      Effect.catchCause((cause) =>
        Effect.logWarning("reading the bot of a ready pull request failed", {
          threadId,
          cause,
        }).pipe(Effect.as(false)),
      ),
    );
    if (!allowed) return false;
    const key = threadIssueKeyOf(issue);
    const known = risks.get(key);
    const now = yield* Clock.currentTimeMillis;
    if (
      known !== undefined &&
      now - known.readMillis < RISK_MAX_AGE_MS &&
      (known.pullRequests === pullRequests || now - known.readMillis < RISK_READ_INTERVAL_MS)
    ) {
      return known.botMergesAlone;
    }
    const tracker = `${issue.tracker}\u0000${issue.host.trim().toLowerCase()}`;
    const failedAt = trackerFailures.get(tracker);
    if (failedAt !== undefined && now - failedAt < RISK_READ_INTERVAL_MS) {
      risks.set(key, { botMergesAlone: false, readMillis: now, pullRequests });
      return false;
    }
    const alone = yield* issues
      .detail({
        projectId: issue.projectId,
        tracker: issue.tracker,
        host: issue.host,
        scope: issue.scope,
        key: issue.key,
        // A pull request that changed reads the labels again, past the tracker's cache.
        refresh: known !== undefined,
      })
      .pipe(
        Effect.timeout(RISK_READ_TIMEOUT),
        Effect.map((detail) => botMergesAlone(detail.labels)),
        Effect.tap(() => Effect.sync(() => trackerFailures.delete(tracker))),
        Effect.catchCause((cause) =>
          Effect.sync(() => trackerFailures.set(tracker, now)).pipe(
            Effect.andThen(
              Effect.logWarning("reading the risk of an issue failed; its pull request stays", {
                issue: issue.displayKey,
                cause,
              }),
            ),
            Effect.as(false),
          ),
        ),
      );
    risks.set(key, { botMergesAlone: alone, readMillis: now, pullRequests });
    return alone;
  });

  /**
   * Why the bot must not merge this pull request alone, read again right before the merge: the
   * thread must still have opened it, the bot still have the right, the issue still be labelled
   * `risk:low` or `risk:medium` past any cache, and the pull request be in the project's own
   * repository, since the merge acts on a number. Null when it may merge.
   */
  const mergeRefusal = Effect.fn("Inbox.mergeRefusal")(
    function* (threadId: ThreadId, item: InboxPullRequestReadyItem) {
      const thread = yield* projections.findThread(threadId);
      const link = visibleThreadPullRequests(thread?.pullRequests ?? []).find((candidate) =>
        threadPullRequestKeysEqual(candidate, item.pullRequest),
      );
      if (thread === null || thread.botId === undefined || link?.source !== "created") {
        return "This thread did not open the pull request.";
      }
      if (isLaunchedThread(thread)) return "A launched thread never merges alone.";
      if (isLimitedByLink(thread)) return "Work from a link below full access never merges alone.";
      if (!(yield* bots.get(thread.botId)).mergesAlone) return "The bot may no longer merge alone.";
      const issue = ticketIssue(thread);
      if (issue === undefined) return "The ticket has no issue with a risk label.";
      const detail = yield* issues
        .detail({
          projectId: issue.projectId,
          tracker: issue.tracker,
          host: issue.host,
          scope: issue.scope,
          key: issue.key,
          refresh: true,
        })
        .pipe(Effect.timeout(RISK_READ_TIMEOUT));
      if (!botMergesAlone(detail.labels)) {
        return "Its issue is no longer labelled risk:low or risk:medium.";
      }
      const project = yield* pullRequests.addressedProject(item.projectId);
      const key = normalizeThreadPullRequestKey(link);
      if (
        project?.repositoryIdentity?.canonicalKey.toLowerCase() !== `${key.host}/${key.repository}`
      ) {
        return "The pull request is not in this project's repository.";
      }
      return null;
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("checking a merge alone failed", { threadId, cause }).pipe(
            Effect.as("Yunoo could not check that the bot may merge it alone."),
          ),
        ),
      ),
  );

  /** Why a bot could not merge its pull request alone, by item id, with the head it tried. */
  const mergeFailures = new Map<
    InboxItemId,
    { readonly headSha: string; readonly reason: string }
  >();
  /** `<item id>@<head>` of each merge started, so a head is merged once while its snapshot catches up. */
  const merging = new Set<string>();
  const merges = yield* FiberSet.make<void>();

  /**
   * Squash-merges a ready pull request its bot may merge alone, pinned to the head the ready rule
   * was checked on, then tells the bot in its thread. A failure puts the pull request back in the
   * owner's inbox with the host's reason. Forked: the host may be slow, and the inbox goes on.
   */
  const mergeAlone = Effect.fn("Inbox.mergeAlone")(function* (
    threadId: ThreadId,
    item: InboxPullRequestReadyItem,
  ) {
    const { pullRequest } = item;
    const headSha = pullRequest.headSha;
    const key = `${item.id}@${headSha}`;
    if (headSha === undefined || merging.has(key)) return;
    merging.add(key);
    const merge = Effect.gen(function* () {
      const refusal = yield* mergeRefusal(threadId, item);
      const failure =
        refusal ??
        (yield* pullRequests
          .runAction({
            projectId: item.projectId,
            host: pullRequest.host,
            repository: pullRequest.repository,
            number: pullRequest.number,
            action: "merge",
            mergeMethod: "squash",
            expectedHeadSha: headSha,
          })
          .pipe(
            Effect.timeout(MERGE_TIMEOUT),
            Effect.as(null),
            Effect.catchTags({
              PullRequestOperationError: (error) => Effect.succeed(error.detail),
              PullRequestUnavailableError: (error) =>
                Effect.succeed(error.requirement ?? `The host is unavailable (${error.reason}).`),
              TimeoutError: () => Effect.succeed("The host did not answer in time."),
            }),
          ));
      if (failure !== null) {
        yield* Effect.logWarning("a bot could not merge its pull request alone", {
          url: pullRequest.url,
          reason: failure,
        });
        mergeFailures.set(item.id, { headSha, reason: failure });
        return yield* refreshThread(threadId);
      }
      yield* threads.sendToThread({
        projectId: item.projectId,
        commandId: CommandId.make(`inbox-merged:${key}`),
        threadId,
        messageId: MessageId.make(`${OWN_MESSAGE.merged}${key}`),
        text: `Yunoo squash-merged your pull request #${pullRequest.number} (${pullRequest.url}) at ${headSha}, alone: it passed the ready rule, its issue is labelled risk:low or risk:medium, and you may merge those alone. Say so in this thread in one line, then finish what the ticket still needs.`,
        attachments: [],
        mode: "auto",
        createdBy: "system",
        creationSource: "server",
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("merging a pull request alone failed", { url: pullRequest.url, cause }),
      ),
    );
    yield* merge.pipe(FiberSet.run(merges));
  });

  /** Which of the items the thread listed before were decided, and how. */
  const readDecisions = Effect.fn("Inbox.readDecisions")(function* (
    thread: OrchestrationV2AppThread,
    gone: ReadonlyArray<InboxItem>,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const asked = gone.some((item) => item.kind === "question" || item.kind === "approval");
    const { runtimeRequests } = asked
      ? yield* projections.getThreadRecords(thread.id, ["runtimeRequests"], {
          runtimeRequestStatuses: ["resolved", "cancelled"],
        })
      : { runtimeRequests: [] };
    // The owner's Stop cancels the open requests of the run right after it is requested.
    const { turnItems: interrupts } = runtimeRequests.some(
      (request) => request.status === "cancelled",
    )
      ? yield* projections.getThreadRecords(thread.id, ["turnItems"], {
          turnItemTypes: ["run_interrupt_request"],
        })
      : { turnItems: [] };
    const stoppedByOwner = (cancelledAt: DateTime.Utc) =>
      interrupts.some((item) => {
        const gap =
          DateTime.toEpochMillis(cancelledAt) -
          DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);
        // ponytail: a time window, not a link; a cancel within a minute of a Stop counts as the Stop.
        return gap >= 0 && gap <= STOP_WINDOW_MS;
      });
    return gone.flatMap((item): ReadonlyArray<Decision> => {
      if (item.kind === "question" || item.kind === "approval") {
        const request = runtimeRequests.find((candidate) => candidate.id === item.requestId);
        if (request === undefined) return [];
        const decidedAt =
          request.resolvedAt === null ? now : DateTime.formatIso(request.resolvedAt);
        if (request.status === "cancelled") {
          return request.resolvedAt !== null && stoppedByOwner(request.resolvedAt)
            ? [{ id: item.id, outcome: "stopped", decidedAt }]
            : [];
        }
        if (item.kind === "question") {
          return [
            {
              id: item.id,
              outcome: "answered",
              decidedAt,
              answer: {
                ...(request.answers === undefined
                  ? { dismissed: true as const }
                  : { answers: clipAnswers(request.answers) }),
                ...(request.answeredFrom === undefined ? {} : { answeredByAgent: true as const }),
              },
            },
          ];
        }
        if (request.decision === undefined) return [];
        const denied = request.decision === "decline" || request.decision === "cancel";
        return [{ id: item.id, outcome: denied ? "denied" : "approved", decidedAt }];
      }
      if (item.kind !== "pr-ready") return [];
      const merged = thread.pullRequests?.find(
        (link) => link.url === item.pullRequest.url && link.snapshot?.state === "merged",
      );
      return merged === undefined
        ? []
        : [
            {
              id: item.id,
              outcome: "merged",
              decidedAt: merged.snapshot?.mergedAt ?? merged.snapshot?.updatedAt ?? now,
            },
          ];
    });
  });

  const readThread = Effect.fn("Inbox.readThread")(
    function* (
      threadId: ThreadId,
      before: ReadonlyMap<InboxItemId, InboxItem>,
      /** Whether the thread's bot may merge its ready pull request alone, read before the lock. */
      alone: boolean,
    ) {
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
      const { messages } = records.runtimeRequests.some((request) => request.kind === "user_input")
        ? yield* projections.getThreadRecords(threadId, ["messages"], {
            messageRoles: ["assistant"],
            recentMessageLimit: 1,
          })
        : { messages: [] };
      tickets.set(threadId, threadTicket(records.thread));
      const finished = yield* readFinishedRun(records.thread);
      const busy = yield* readBusyPullRequests(records.thread, finished === "running");
      const built = threadInboxItems(
        records.thread,
        records.runtimeRequests,
        turnItems,
        finished === "running" ? null : finished,
        busy,
        messages.at(-1),
      );
      // A pull request its bot may merge alone asks nothing of the owner, unless that merge
      // failed on this head: then it waits for the owner with the reason.
      const toMerge: Array<InboxPullRequestReadyItem> = [];
      const opened = visibleThreadPullRequests(records.thread.pullRequests ?? []).filter(
        (link) => link.source === "created",
      );
      const found = built.flatMap((item): ReadonlyArray<InboxItem> => {
        if (!alone || item.kind !== "pr-ready" || item.pullRequest.headSha === undefined) {
          return [item];
        }
        // Only the pull request this thread opened: a link an agent added may be another ticket's.
        if (!opened.some((link) => threadPullRequestKeysEqual(link, item.pullRequest))) {
          return [item];
        }
        const failure = mergeFailures.get(item.id);
        if (failure?.headSha !== item.pullRequest.headSha) {
          toMerge.push(item);
          return [];
        }
        return [{ ...item, pullRequest: { ...item.pullRequest, mergeFailure: failure.reason } }];
      });
      const mergesAlone = toMerge.length > 0;
      const live = records.thread.archivedAt === null && records.thread.deletedAt === null;
      const kept =
        finished === "running" && live
          ? [...before.values()].filter((item) => item.kind === "task-done")
          : [];
      const items = [...found, ...kept];
      const listed = new Set(items.map((item) => item.id));
      const decisions = yield* readDecisions(
        records.thread,
        [...before.values()].filter((item) => !listed.has(item.id)),
      );
      return { items, decisions, live, moving: finished === "running" || mergesAlone, toMerge };
    },
    Effect.catchTags({
      ProjectionStoreThreadNotFoundError: () =>
        Effect.succeed({
          items: [] as ReadonlyArray<InboxItem>,
          decisions: [] as ReadonlyArray<Decision>,
          live: false,
          moving: false,
          toMerge: [] as ReadonlyArray<InboxPullRequestReadyItem>,
        }),
    }),
  );

  const recordDecided = (item: InboxItem) =>
    encodeItemJson(item).pipe(
      Effect.flatMap(
        (json) => sql`
          INSERT INTO inbox_decided_items (item_id, decided_at, payload_json)
          VALUES (${item.id}, ${item.doneAt}, ${json})
          ON CONFLICT (item_id) DO UPDATE SET
            decided_at = excluded.decided_at,
            payload_json = excluded.payload_json
        `,
      ),
      Effect.tap(() => Effect.sync(() => decided.set(item.id, item))),
      Effect.tap(() => {
        const stale = [...decided.values()]
          .toSorted((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""))
          .slice(MAX_DECIDED)
          .map((old) => old.id);
        return stale.length === 0
          ? Effect.void
          : sql`DELETE FROM inbox_decided_items WHERE item_id IN ${sql.in(stale)}`.pipe(
              Effect.tap(() => Effect.sync(() => stale.forEach((id) => decided.delete(id)))),
            );
      }),
      Effect.catchCause((cause) =>
        Effect.logWarning("saving a decided inbox item failed", { cause }),
      ),
    );

  /** False when the thread could not be read; its items are left as they were. */
  const refreshLocked = (threadId: ThreadId, alone: boolean) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const before = byThread.get(threadId) ?? new Map<InboxItemId, InboxItem>();
          const {
            items,
            decisions,
            live,
            moving: movesOn,
            toMerge,
          } = yield* readThread(threadId, before, alone);
          for (const item of toMerge) yield* mergeAlone(threadId, item);
          if (movesOn) moving.add(threadId);
          else moving.delete(threadId);
          if (!live) {
            const stale = [...previews.values()].filter((item) => item.threadId === threadId);
            for (const item of stale) previews.delete(item.id);
            yield* forget(stale.map((item) => item.id));
          }
          const after = new Map(items.map((item) => [item.id, item] as const));
          if (after.size === 0) byThread.delete(threadId);
          else byThread.set(threadId, after);
          const removed = [...before.keys()].filter((id) => !after.has(id));
          const taken = new Map(decisions.map((decision) => [decision.id, decision] as const));
          for (const id of removed) {
            const decision = taken.get(id);
            const item = before.get(id);
            if (decision === undefined || item === undefined) continue;
            yield* recordDecided({
              ...present(item),
              ...decision.answer,
              doneAt: decision.decidedAt,
              outcome: decision.outcome,
            });
          }
          // Another thread may still list the same pull request.
          const listed = new Set(liveItems().map((item) => item.id));
          yield* forget(removed.filter((id) => !listed.has(id)));
          for (const item of after.values()) {
            const previous = before.get(item.id);
            if (
              item.kind === "task-done" &&
              previous?.kind === "task-done" &&
              (previous.result !== item.result || previous.createdAt !== item.createdAt)
            ) {
              yield* forget([item.id]);
            }
          }
          yield* sync;
        }),
      )
      .pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("refreshing the inbox of a thread failed", { threadId, cause }).pipe(
            Effect.as(false),
          ),
        ),
      );

  /** The risk is read first, without the lock; then the thread is read and published under it. */
  const refresh = (threadId: ThreadId) =>
    readRisk(threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("reading the thread for its issue's risk failed", {
          threadId,
          cause,
        }).pipe(Effect.as(false)),
      ),
      Effect.flatMap((alone) => refreshLocked(threadId, alone)),
    );

  const refreshThread: Inbox["Service"]["refreshThread"] = (threadId) =>
    Effect.asVoid(refresh(threadId));

  // Only a complete build may forget state, or one unreadable thread would lose its marks.
  const forgetLeftovers = lock.withPermits(1)(
    Effect.suspend(() => {
      // Requests their ticket does not show keep their state too.
      const listed = new Set([...liveItems(), ...decided.values()].map((item) => item.id));
      // Held items come back after a restart from their own service, maybe after this build.
      return forget(
        [...marks.keys()].filter((id) => !listed.has(id) && !id.startsWith("issue-plan:")),
      );
    }),
  );

  /** The other unarchived threads linked to one of the thread's pull requests. */
  const refreshLinkedThreads = (threadId: ThreadId) =>
    projections.findThread(threadId).pipe(
      Effect.flatMap((thread) =>
        Effect.forEach(visibleThreadPullRequests(thread?.pullRequests ?? []), (link) =>
          linkedThreads(link),
        ),
      ),
      Effect.map(
        (found) =>
          new Set(
            found.flatMap(({ threads }) =>
              threads
                .filter((other) => other.id !== threadId && other.archivedAt === null)
                .map((other) => other.id),
            ),
          ),
      ),
      Effect.flatMap((others) => Effect.forEach(others, refreshThread, { discard: true })),
      Effect.catchCause((cause) =>
        Effect.logWarning("refreshing the inbox of linked threads failed", { threadId, cause }),
      ),
    );

  const handle: Inbox["Service"]["handle"] = (event) => {
    if (!affectsInbox(event)) return Effect.void;
    const refreshed = refreshThread(event.threadId);
    // A pull request becomes ready once the last bot working on it stops, in whichever thread.
    return startsOrEndsRun(event)
      ? Effect.andThen(refreshed, refreshLinkedThreads(event.threadId))
      : refreshed;
  };

  const rebuild: Inbox["Service"]["rebuild"] = projections
    .getShellSnapshot({ location: "active" })
    .pipe(
      Effect.flatMap((snapshot) => {
        const candidates = snapshot.threads
          .filter(
            (shell) =>
              shell.pendingRuntimeRequest !== null ||
              (shell.botId !== undefined &&
                ((shell.pullRequests?.length ?? 0) > 0 ||
                  shell.status === "completed" ||
                  shell.activeRunId !== null)),
          )
          .map((shell) => shell.id);
        // Threads already listed or moving on are read again too, so a build drops what is stale.
        return Effect.forEach(new Set([...candidates, ...byThread.keys(), ...moving]), refresh);
      }),
      Effect.flatMap((refreshed) => (refreshed.every(Boolean) ? forgetLeftovers : Effect.void)),
      Effect.catchCause((cause) => Effect.logWarning("building the inbox failed", { cause })),
      Effect.ensuring(Deferred.succeed(firstBuild, undefined)),
    );

  const handlePreview: Inbox["Service"]["handlePreview"] = Effect.fn("Inbox.handlePreview")(
    function* (event) {
      const threadId = ThreadId.make(event.threadId);
      const id = itemId("preview-ready", threadId, event.tabId);
      if (event.type === "closed") {
        yield* lock.withPermits(1)(
          Effect.gen(function* () {
            if (!previews.delete(id)) return;
            yield* forget([id]);
            yield* sync;
          }),
        );
        return;
      }
      if (
        (event.type !== "opened" && event.type !== "navigated") ||
        event.snapshot.navStatus._tag !== "Success"
      ) {
        return;
      }
      const { url, title: pageTitle } = event.snapshot.navStatus;
      const { thread } = yield* projections.getThreadRecords(threadId, ["runtimeRequests"], {
        runtimeRequestStatuses: ["pending"],
      });
      if (
        thread.botId === undefined ||
        thread.archivedAt !== null ||
        thread.deletedAt !== null ||
        isDelegatedAppThread(thread)
      ) {
        return;
      }
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const previous = previews.get(id);
          if (previous?.kind === "preview-ready" && previous.url === url) return;
          const item: InboxItem = {
            id,
            kind: "preview-ready",
            threadId,
            botId: thread.botId ?? null,
            projectId: thread.projectId,
            title: thread.title,
            summary: clip(pageTitle === "" ? url : pageTitle, SUMMARY_LIMIT),
            createdAt: event.createdAt,
            readAt: null,
            doneAt: null,
            url,
          };
          previews.set(id, item);
          tickets.set(threadId, threadTicket(thread));
          marks.delete(id);
          yield* sync;
        }),
      );
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("reading a preview for the inbox failed", { cause }),
    ),
  );

  const putHeld: Inbox["Service"]["putHeld"] = (input) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        if (!tickets.has(input.threadId)) {
          yield* projections.getThreadRecords(input.threadId, []).pipe(
            Effect.tap(({ thread }) =>
              Effect.sync(() => tickets.set(input.threadId, threadTicket(thread))),
            ),
            Effect.catchCause((cause) =>
              Effect.logWarning("reading the ticket of a held inbox item failed", { cause }),
            ),
          );
        }
        held.set(input.id, withAsk(input));
        yield* sync;
      }),
    );

  const decideHeld: Inbox["Service"]["decideHeld"] = (id, outcome) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const item = held.get(id);
        if (item === undefined) return;
        held.delete(id);
        yield* recordDecided({
          ...present(item),
          doneAt: DateTime.formatIso(yield* DateTime.now),
          outcome,
        });
        yield* forget([id]);
        yield* sync;
      }),
    );

  const mark = Effect.fn("Inbox.mark")(function* (
    ids: ReadonlyArray<InboxItemId>,
    field: keyof Marks,
    on: boolean,
  ) {
    const at = on ? DateTime.formatIso(yield* DateTime.now) : null;
    const shownNow = allItems().filter((item) => ids.includes(item.id) && !decided.has(item.id));
    const changed = shownNow.filter((item) => (item[field] === null) === on);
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
    for (const { item, marks: value } of next) marks.set(item.id, value);
    yield* sync;
  }, lock.withPermits(1));

  const list: Inbox["Service"]["list"] = Effect.sync(view);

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
    handlePreview,
    putHeld,
    decideHeld,
    rebuild,
    built: Deferred.await(firstBuild),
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
  const previewManager = yield* PreviewManager.PreviewManager;
  const follow = Effect.gen(function* () {
    const fromSequence = yield* eventSink.latestSequence();
    yield* inbox.rebuild;
    yield* Stream.runForEach(eventSink.stream({ afterSequence: fromSequence }), (stored) =>
      inbox.handle(stored.event),
    );
  });
  yield* forkParked(Stream.runForEach(previewManager.events, inbox.handlePreview));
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
