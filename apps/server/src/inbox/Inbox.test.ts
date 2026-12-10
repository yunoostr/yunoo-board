import { assert, it } from "@effect/vitest";
import {
  BotId,
  EventId,
  type InboxItem,
  InboxItemId,
  MessageId,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2RuntimeRequest,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type ThreadPullRequestLink,
  TurnItemId,
} from "@yunoo/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as Inbox from "./Inbox.ts";

const layerStore = ProjectionStore.layer.pipe(
  Layer.provide(NodeCrypto.layerDigest),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);
const at = DateTime.makeUnsafe("2026-12-10T09:00:00Z");
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId: providerInstanceId, model: "test-model" };

const apply = Effect.fn(function* (
  event: Parameters<ProjectionStore.ProjectionStoreV2["Service"]["apply"]>[0],
) {
  yield* (yield* ProjectionStore.ProjectionStoreV2).apply(event);
});

const createThread = Effect.fn(function* (
  name: string,
  overrides: Partial<OrchestrationV2AppThread> = {},
) {
  const threadId = ThreadId.make(`thread:${name}`);
  const thread: OrchestrationV2AppThread = {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId: ProjectId.make("project:inbox"),
    title: `Task ${name}`,
    providerInstanceId,
    modelSelection,
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: `/worktrees/${name}`,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...overrides,
  };
  yield* apply({
    id: EventId.make(`event:${threadId}`),
    type: "thread.created",
    threadId,
    occurredAt: at,
    payload: thread,
  });
  const runId = RunId.make(`run:${name}`);
  yield* apply({
    id: EventId.make(`event:${runId}`),
    type: "run.created",
    threadId,
    occurredAt: at,
    payload: {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make(`message:${runId}`),
      rootNodeId: null,
      activeAttemptId: null,
      status: "waiting",
      requestedAt: at,
      startedAt: at,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    },
  });
  return { thread, threadId, runId };
});

const request = (
  name: string,
  kind: OrchestrationV2RuntimeRequest["kind"],
  status: OrchestrationV2RuntimeRequest["status"] = "pending",
): OrchestrationV2RuntimeRequest => ({
  id: RuntimeRequestId.make(`request:${name}`),
  nodeId: NodeId.make(`node:${name}`),
  providerTurnId: null,
  nativeRequestRef: null,
  kind,
  status,
  responseCapability: { type: "message" },
  createdAt: at,
  resolvedAt: status === "pending" ? null : at,
});

const cardFields = (threadId: ThreadId, runId: RunId, name: string) => ({
  id: TurnItemId.make(`item:${name}`),
  threadId,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "waiting" as const,
  title: null,
  startedAt: at,
  completedAt: null,
  updatedAt: at,
  requestId: RuntimeRequestId.make(`request:${name}`),
});

const pullRequest = (number: number, checks: "passing" | "failing"): ThreadPullRequestLink => ({
  host: "github.com",
  repository: "acme/app",
  number,
  url: `https://github.com/acme/app/pull/${number}`,
  source: "created",
  linkedAt: "2026-12-10T08:00:00.000Z",
  snapshot: {
    state: "open",
    title: `Change ${number}`,
    headBranch: `change-${number}`,
    baseBranch: "main",
    isDraft: false,
    updatedAt: "2026-12-10T08:30:00.000Z",
    syncedAt: "2026-12-10T08:31:00.000Z",
    checksState: checks,
    mergeability: "mergeable",
  },
  stack: null,
});

type TestThread = Effect.Success<ReturnType<typeof createThread>>;

const askQuestion = Effect.fn(function* ({ threadId, runId }: TestThread, name: string) {
  yield* apply({
    id: EventId.make(`event:${name}`),
    type: "runtime-request.updated",
    threadId,
    occurredAt: at,
    payload: request(name, "user_input"),
  });
  yield* apply({
    id: EventId.make(`event:item:${name}`),
    type: "turn-item.updated",
    threadId,
    occurredAt: at,
    payload: {
      ...cardFields(threadId, runId, name),
      type: "user_input_request",
      questions: [
        {
          id: "db",
          header: "Database",
          question: "Which database should the cache use?",
          options: [
            { label: "SQLite", description: "Local file" },
            { label: "Postgres (Recommended)", description: "Shared server" },
          ],
        },
      ],
    },
  });
});

const askApproval = Effect.fn(function* ({ threadId, runId }: TestThread, name: string) {
  yield* apply({
    id: EventId.make(`event:${name}`),
    type: "runtime-request.updated",
    threadId,
    occurredAt: at,
    payload: request(name, "command"),
  });
  yield* apply({
    id: EventId.make(`event:item:${name}`),
    type: "turn-item.updated",
    threadId,
    occurredAt: at,
    payload: {
      ...cardFields(threadId, runId, name),
      type: "approval_request",
      requestKind: "command",
      prompt: "rm -rf dist",
      reason: "Clean the old build",
    },
  });
});

/** A question for bot ada, an approval and a ready pull request for bot bea, a ready PR without a bot. */
const seed = Effect.gen(function* () {
  const ada = yield* createThread("question", { botId: BotId.make("ada") });
  yield* askQuestion(ada, "question");
  const bea = yield* createThread("approval", { botId: BotId.make("bea") });
  yield* askApproval(bea, "approval");
  const pr = yield* createThread("pr", {
    botId: BotId.make("bea"),
    pullRequests: [pullRequest(1, "passing"), pullRequest(2, "failing")],
  });
  yield* createThread("pr-without-bot", { pullRequests: [pullRequest(3, "passing")] });
  return { question: ada, approval: bea, pr };
});

const boot = Effect.scoped(Layer.build(Inbox.layer)).pipe(
  Effect.map((context) => Context.get(context, Inbox.Inbox)),
  Effect.tap((inbox) => inbox.rebuild),
);

const kinds = (items: ReadonlyArray<InboxItem>) => items.map((item) => item.kind).toSorted();

it.effect("lists the pending decisions of every bot and counts them in the badge", () =>
  Effect.gen(function* () {
    yield* seed;
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    const { items, badgeCount } = yield* inbox.list;

    assert.deepStrictEqual(kinds(items), ["approval", "pr-ready", "question"]);
    assert.strictEqual(badgeCount, 3);
    const question = items.find((item) => item.kind === "question");
    assert.strictEqual(question?.botId, "ada");
    assert.strictEqual(question?.summary, "Which database should the cache use?");
    assert.deepStrictEqual(
      question?.questions[0]?.options.map((option) => option.label),
      ["Postgres (Recommended)", "SQLite"],
    );
    const approval = items.find((item) => item.kind === "approval");
    assert.strictEqual(approval?.botId, "bea");
    assert.strictEqual(approval?.command, "rm -rf dist");
    assert.strictEqual(approval?.reason, "Clean the old build");
    assert.strictEqual(approval?.worktreePath, "/worktrees/approval");
    assert.strictEqual(approval?.runtimeMode, "approval-required");
    const ready = items.find((item) => item.kind === "pr-ready");
    assert.strictEqual(ready?.pullRequest.number, 1);
  }).pipe(Effect.provide(Inbox.layer.pipe(Layer.provideMerge(layerStore)))),
);

it.effect("removes a question once it is answered in its thread", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { question } = yield* seed;
      const inbox = yield* Inbox.Inbox;
      yield* inbox.rebuild;
      const pull = yield* Stream.toPull(inbox.events);
      const [snapshot] = yield* pull;
      assert.strictEqual(snapshot?.type === "snapshot" && snapshot.list.items.length, 3);

      const answered = {
        id: EventId.make("event:question:answered"),
        type: "runtime-request.updated" as const,
        threadId: question.threadId,
        occurredAt: at,
        payload: request("question", "user_input", "resolved"),
      };
      yield* apply(answered);
      yield* inbox.handle(answered);

      const [removed] = yield* pull;
      assert.deepStrictEqual(removed, {
        type: "removed",
        id: InboxItemId.make(`question:${question.threadId}:request:question`),
      });
      const { items, badgeCount } = yield* inbox.list;
      assert.deepStrictEqual(kinds(items), ["approval", "pr-ready"]);
      assert.strictEqual(badgeCount, 2);
    }),
  ).pipe(Effect.provide(Inbox.layer.pipe(Layer.provideMerge(layerStore)))),
);

it.effect("keeps read and done across a restart, and done items leave the badge", () =>
  Effect.gen(function* () {
    yield* seed;
    const first = yield* boot;
    const ids = (yield* first.list).items.map((item) => item.id);
    yield* first.markRead({ ids, read: true });
    yield* first.markDone({ ids: [ids[0]!, ids[1]!], done: true });
    yield* first.markDone({ ids: [ids[1]!], done: false });

    const second = yield* boot;
    const { items, badgeCount } = yield* second.list;
    assert.isTrue(items.every((item) => item.readAt !== null));
    assert.deepStrictEqual(
      items.map((item) => item.doneAt !== null),
      ids.map((id) => id === ids[0]),
    );
    assert.strictEqual(badgeCount, 2);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("leaves out a delegated thread's questions but keeps its approvals", () =>
  Effect.gen(function* () {
    const parentId = ThreadId.make("thread:parent");
    const delegated = yield* createThread("delegated", {
      botId: BotId.make("ada"),
      lineage: {
        parentThreadId: parentId,
        relationshipToParent: "subagent",
        rootThreadId: parentId,
      },
    });
    yield* askQuestion(delegated, "delegated-question");
    yield* askApproval(delegated, "delegated-approval");
    const inbox = yield* Inbox.Inbox;
    yield* inbox.refreshThread(delegated.threadId);

    const { items } = yield* inbox.list;
    assert.deepStrictEqual(kinds(items), ["approval"]);
    assert.strictEqual(items[0]?.threadId, delegated.threadId);
  }).pipe(Effect.provide(Inbox.layer.pipe(Layer.provideMerge(layerStore)))),
);

it.effect("forgets the state of items that left while the server was down", () =>
  Effect.gen(function* () {
    const { pr } = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const readyId = InboxItemId.make(`pr-ready:${pr.threadId}:github.com:acme/app:1`);
    yield* (yield* boot).markDone({ ids: [readyId], done: true });

    const archived = { ...pr.thread, archivedAt: at };
    yield* apply({
      id: EventId.make("event:pr:archived"),
      type: "thread.archived",
      threadId: pr.threadId,
      occurredAt: at,
      payload: archived,
    });
    yield* boot;
    const rows = yield* sql<{ readonly item_id: string }>`SELECT item_id FROM inbox_item_states`;
    assert.deepStrictEqual(rows, []);

    yield* apply({
      id: EventId.make("event:pr:unarchived"),
      type: "thread.unarchived",
      threadId: pr.threadId,
      occurredAt: at,
      payload: { ...archived, archivedAt: null },
    });
    const ready = (yield* (yield* boot).list).items.find((item) => item.id === readyId);
    assert.strictEqual(ready?.doneAt, null);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("keeps a merged pull request only when it was marked done", () =>
  Effect.gen(function* () {
    const pr = yield* createThread("merged", {
      botId: BotId.make("bea"),
      pullRequests: [pullRequest(1, "passing"), pullRequest(2, "passing")],
    });
    const inbox = yield* Inbox.Inbox;
    yield* inbox.refreshThread(pr.threadId);
    const doneId = InboxItemId.make(`pr-ready:${pr.threadId}:github.com:acme/app:1`);
    yield* inbox.markDone({ ids: [doneId], done: true });

    for (const number of [1, 2]) {
      const link = pullRequest(number, "passing");
      yield* apply({
        id: EventId.make(`event:merged:${number}`),
        type: "thread.pull-request-link-updated",
        threadId: pr.threadId,
        occurredAt: at,
        payload: { ...link, snapshot: { ...link.snapshot!, state: "merged" } },
      });
    }
    yield* inbox.refreshThread(pr.threadId);

    const { items, badgeCount } = yield* inbox.list;
    assert.deepStrictEqual(
      items.map((item) => item.id),
      [doneId],
    );
    assert.notStrictEqual(items[0]?.doneAt, null);
    assert.strictEqual(badgeCount, 0);
  }).pipe(Effect.provide(Inbox.layer.pipe(Layer.provideMerge(layerStore)))),
);

it.effect("follows thread events again after the event stream fails", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const subscriptions = yield* Ref.make(0);
      const resumed = yield* Deferred.make<void>();
      const eventSink = Layer.mock(EventSink.EventSinkV2)({
        latestSequence: () => Effect.succeed(0),
        stream: () =>
          Stream.unwrap(
            Ref.updateAndGet(subscriptions, (count) => count + 1).pipe(
              Effect.map((count) =>
                count === 1
                  ? Stream.fail(new EventSink.EventSinkStreamError({}))
                  : Stream.fromEffect(Deferred.succeed(resumed, undefined)).pipe(
                      Stream.flatMap(() => Stream.never),
                    ),
              ),
            ),
          ),
      });
      yield* Inbox.start.pipe(Effect.provide(eventSink));
      yield* TestClock.adjust("5 seconds");
      yield* Deferred.await(resumed);
      assert.strictEqual(yield* Ref.get(subscriptions), 2);
    }),
  ).pipe(Effect.provide(Inbox.layer.pipe(Layer.provideMerge(layerStore)))),
);
