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
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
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
  yield* apply({
    id: EventId.make(`event:${threadId}`),
    type: "thread.created",
    threadId,
    occurredAt: at,
    payload: {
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
    },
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
  return { threadId, runId };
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

/** A question for bot ada, an approval and a ready pull request for bot bea, a ready PR without a bot. */
const seed = Effect.gen(function* () {
  const ada = yield* createThread("question", { botId: BotId.make("ada") });
  yield* apply({
    id: EventId.make("event:question"),
    type: "runtime-request.updated",
    threadId: ada.threadId,
    occurredAt: at,
    payload: request("question", "user_input"),
  });
  yield* apply({
    id: EventId.make("event:item:question"),
    type: "turn-item.updated",
    threadId: ada.threadId,
    occurredAt: at,
    payload: {
      ...cardFields(ada.threadId, ada.runId, "question"),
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
  const bea = yield* createThread("approval", { botId: BotId.make("bea") });
  yield* apply({
    id: EventId.make("event:approval"),
    type: "runtime-request.updated",
    threadId: bea.threadId,
    occurredAt: at,
    payload: request("approval", "command"),
  });
  yield* apply({
    id: EventId.make("event:item:approval"),
    type: "turn-item.updated",
    threadId: bea.threadId,
    occurredAt: at,
    payload: {
      ...cardFields(bea.threadId, bea.runId, "approval"),
      type: "approval_request",
      requestKind: "command",
      prompt: "rm -rf dist",
      reason: "Clean the old build",
    },
  });
  yield* createThread("pr", {
    botId: BotId.make("bea"),
    pullRequests: [pullRequest(1, "passing"), pullRequest(2, "failing")],
  });
  yield* createThread("pr-without-bot", { pullRequests: [pullRequest(3, "passing")] });
  return { question: ada, approval: bea };
});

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
    const boot = Effect.scoped(Layer.build(Inbox.layer)).pipe(
      Effect.map((context) => Context.get(context, Inbox.Inbox)),
      Effect.tap((inbox) => inbox.rebuild),
    );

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
