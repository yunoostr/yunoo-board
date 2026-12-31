import { assert, it } from "@effect/vitest";
import {
  type AppCallApproval,
  BotId,
  EventId,
  type InboxEvent,
  type InboxItem,
  InboxItemId,
  type IssueDetail,
  IssueOperationError,
  IssueTrackerKind,
  MessageId,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  ProjectId,
  type PullRequestActionInput,
  PullRequestOperationError,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type ThreadIssueLink,
  type ThreadPullRequestLink,
  TurnItemId,
  YunooIssueId,
  SpaceId,
  INBOX_ANSWER_LIMIT,
} from "@yunoo/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import * as Bots from "../bots/Bots.ts";
import * as IssueService from "../issue/IssueService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as Inbox from "./Inbox.ts";

const layerStore = ProjectionStore.layer.pipe(
  Layer.provide(NodeCrypto.layerDigest),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);
const at = DateTime.makeUnsafe("2026-12-10T09:00:00Z");

const issueDetail = (key: string, labels: ReadonlyArray<string>): IssueDetail => ({
  tracker: IssueTrackerKind.make("linear"),
  host: "linear.app",
  scope: "acme",
  key,
  displayKey: key,
  title: key,
  url: `https://linear.app/acme/issue/${key}`,
  author: null,
  state: { category: "open", name: "Todo" },
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  closedAt: null,
  assignees: [],
  labels: labels.map((name) => ({ name, color: null })),
  commentCount: 0,
  projectId: ProjectId.make("project:inbox"),
  projectTitle: "Inbox",
  writable: true,
  capabilities: {
    create: true,
    edit: true,
    comment: true,
    labels: true,
    assignees: true,
    reactions: false,
    templates: false,
    linkedPullRequests: false,
    events: false,
    search: true,
  },
  states: [],
  viewerPermissions: { setState: true, comment: true, edit: true, labels: true, assignees: true },
  viewer: null,
  body: "",
  comments: [],
  commentsCursor: null,
  events: [],
  linkedPullRequests: [],
});

/** A tracker that knows the labels of the issues in `labels`, cannot read the others, and logs each read in `reads`. */
const layerTracker = (
  labels: Readonly<Record<string, ReadonlyArray<string>>> = {},
  reads: Array<string> = [],
  /** Labels changed on the tracker that only a read past the cache sees. */
  relabelled: Readonly<Record<string, ReadonlyArray<string>>> = {},
) =>
  Layer.mock(IssueService.IssueService)({
    detail: (input) =>
      Effect.suspend(() => {
        reads.push(input.key);
        const names =
          (input.refresh === true ? relabelled[input.key] : undefined) ?? labels[input.key];
        return names === undefined
          ? Effect.fail(
              new IssueOperationError({
                operation: "detail",
                detail: "The tracker is disconnected.",
              }),
            )
          : Effect.succeed(issueDetail(input.key, names));
      }),
  });

/** Every bot, of which those in `mergingAlone` have the right to merge alone. */
const layerBots = (mergingAlone: ReadonlyArray<string> = []) =>
  Layer.mock(Bots.Bots)({
    get: (id) =>
      Effect.succeed({
        id,
        name: id,
        role: "",
        picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
        projects: [],
        model: null,
        effort: null,
        permissions: "full-access",
        skills: [],
        mergesAlone: mergingAlone.includes(id),
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        instructions: "",
        folder: `/bots/${id}`,
      }),
  });

/** What the fake host merged and what the bots were told. */
interface MergeLog {
  readonly merges: Array<PullRequestActionInput>;
  readonly told: Array<string>;
  /** Done once a bot was told of a merge. */
  readonly toldOnce: Deferred.Deferred<void>;
}

const mergeLog = (): MergeLog => ({ merges: [], told: [], toldOnce: Deferred.makeUnsafe() });

/**
 * A host that merges every pull request but those in `refusals`, which it refuses with their
 * reason. Nothing reaches a real host.
 */
const layerMerges = (log: MergeLog = mergeLog(), refusals: Readonly<Record<number, string>> = {}) =>
  Layer.merge(
    Layer.mock(PullRequestService.PullRequestService)({
      // The inbox project's checkout is acme/app on GitHub.
      addressedProject: (projectId) =>
        Effect.succeed({
          id: projectId,
          title: "Inbox",
          workspaceRoot: "/workspace/app",
          defaultModelSelection: null,
          scripts: [],
          repositoryIdentity: {
            canonicalKey: "github.com/acme/app",
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "git@github.com:acme/app.git",
            },
          },
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        }),
      runAction: (input) =>
        Effect.suspend(() => {
          log.merges.push(input);
          const detail = refusals[input.number];
          return detail === undefined
            ? Effect.undefined
            : Effect.fail(new PullRequestOperationError({ operation: "runAction", detail }));
        }),
    }),
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      // The inbox does not read what sending returns.
      sendToThread: (input) =>
        Effect.sync(() => log.told.push(input.text)).pipe(
          Effect.andThen(Deferred.succeed(log.toldOnce, undefined)),
          Effect.andThen(Effect.die("unread")),
        ),
    }),
  );

const layerInbox = (tracker = layerTracker(), bots = layerBots(), merges = layerMerges()) =>
  Inbox.layer.pipe(
    Layer.provide(Layer.mergeAll(tracker, bots, merges)),
    Layer.provideMerge(layerStore),
  );

const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId: providerInstanceId, model: "test-model" };

const apply = Effect.fn(function* (
  event: Parameters<ProjectionStore.ProjectionStoreV2["Service"]["apply"]>[0],
) {
  yield* (yield* ProjectionStore.ProjectionStoreV2).apply(event);
});

const firstRun = (
  threadId: ThreadId,
  runId: RunId,
  status: OrchestrationV2Run["status"],
): OrchestrationV2Run => ({
  id: runId,
  threadId,
  ordinal: 1,
  providerInstanceId,
  modelSelection,
  providerThreadId: null,
  userMessageId: MessageId.make(`message:${runId}`),
  rootNodeId: null,
  activeAttemptId: null,
  status,
  requestedAt: at,
  startedAt: at,
  completedAt: null,
  checkpointId: null,
  contextHandoffId: null,
});

const createThread = Effect.fn(function* (
  name: string,
  overrides: Partial<OrchestrationV2AppThread> = {},
  runStatus: OrchestrationV2Run["status"] = "waiting",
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
    payload: firstRun(threadId, runId, runStatus),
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
    headSha: `head-${number}`,
    approvedHeadSha: `head-${number}`,
    unresolvedReviewThreads: 0,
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

const APP_CALL: AppCallApproval = {
  bot: { id: BotId.make("bea"), name: "Bea" },
  askers: [],
  app: { slug: "gmail", name: "Gmail" },
  account: { label: null },
  tool: { name: "GMAIL_SEND_EMAIL", title: "Send email", kind: "write" },
  arguments: { to: "sophie@example.com" },
};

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
      appCall: APP_CALL,
    },
  });
});

/** A question for bot ada, an approval and a ready pull request for bot bea, a ready PR without a bot. */
const seed = Effect.gen(function* () {
  const ada = yield* createThread("question", { botId: BotId.make("ada") });
  yield* askQuestion(ada, "question");
  const bea = yield* createThread("approval", { botId: BotId.make("bea") });
  yield* askApproval(bea, "approval");
  // A bot still at work on a pull request keeps it from being ready.
  const pr = yield* createThread(
    "pr",
    {
      botId: BotId.make("bea"),
      pullRequests: [pullRequest(1, "passing"), pullRequest(2, "failing")],
    },
    "interrupted",
  );
  yield* createThread("pr-without-bot", { pullRequests: [pullRequest(3, "passing")] });
  return { question: ada, approval: bea, pr };
});

const boot = Effect.scoped(
  Layer.build(
    Inbox.layer.pipe(Layer.provide(Layer.mergeAll(layerTracker(), layerBots(), layerMerges()))),
  ),
).pipe(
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
    // The bot wrote nothing before asking: no context.
    assert.strictEqual(question?.summary, "");
    assert.strictEqual(question?.responseCapability, "live");
    assert.deepStrictEqual(
      question?.questions[0]?.options.map((option) => option.label),
      ["Postgres (Recommended)", "SQLite"],
    );
    const approval = items.find((item) => item.kind === "approval");
    assert.strictEqual(approval?.botId, "bea");
    assert.strictEqual(approval?.command, "rm -rf dist");
    assert.deepStrictEqual(approval?.appCall, APP_CALL);
    assert.strictEqual(approval?.reason, "Clean the old build");
    assert.strictEqual(approval?.worktreePath, "/worktrees/approval");
    assert.strictEqual(approval?.runtimeMode, "approval-required");
    const ready = items.find((item) => item.kind === "pr-ready");
    assert.strictEqual(ready?.pullRequest.number, 1);
    assert.strictEqual(ready?.pullRequest.headSha, "head-1");
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("says when an approval's text has not arrived yet", () =>
  Effect.gen(function* () {
    const thread = yield* createThread("early", { botId: BotId.make("bea") });
    yield* apply({
      id: EventId.make("event:early"),
      type: "runtime-request.updated",
      threadId: thread.threadId,
      occurredAt: at,
      payload: request("early", "command"),
    });
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    const listed = inbox.list.pipe(
      Effect.map(({ items }) => items.find((item) => item.kind === "approval")),
    );
    const early = yield* listed;
    assert.strictEqual(early?.command, null);
    assert.strictEqual(early?.detailPending, true);

    yield* askApproval(thread, "early");
    yield* inbox.rebuild;
    const written = yield* listed;
    assert.strictEqual(written?.command, "rm -rf dist");
    assert.strictEqual(written?.detailPending, undefined);
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("lists a ready pull request only once no bot works on it in any linked thread", () =>
  Effect.gen(function* () {
    const open = pullRequest(1, "passing");
    yield* createThread(
      "author",
      { botId: BotId.make("bea"), pullRequests: [open] },
      "interrupted",
    );
    // Without a bot it lists nothing itself, so only a read of the author's thread lists the PR.
    const reviewer = yield* createThread("reviewer", { pullRequests: [open] }, "running");
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    assert.deepStrictEqual((yield* inbox.list).items, []);

    const stopped = {
      id: EventId.make("event:reviewer:stopped"),
      type: "run.updated" as const,
      threadId: reviewer.threadId,
      occurredAt: at,
      payload: firstRun(reviewer.threadId, reviewer.runId, "interrupted"),
    };
    yield* apply(stopped);
    yield* inbox.handle(stopped);

    const ready = (yield* inbox.list).items.filter((item) => item.kind === "pr-ready");
    assert.deepStrictEqual(
      ready.map((item) => [item.id, item.pullRequest.headSha]),
      [["pr-ready:github.com:acme/app:1", "head-1"]],
    );
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("keeps a pull request out while a linked thread without a bot awaits its checks", () =>
  Effect.gen(function* () {
    const open = pullRequest(1, "passing");
    yield* createThread(
      "author",
      { botId: BotId.make("bea"), pullRequests: [open] },
      "interrupted",
    );
    yield* createThread(
      "person",
      {
        pullRequests: [
          {
            ...open,
            watch: {
              startedAt: "2026-12-10T08:40:00.000Z",
              headSha: "head-1",
              failedChecks: [],
              passed: false,
              passedChecks: [],
              remarksThrough: "2026-12-10T08:40:00.000Z",
              remarkIds: [],
              conflicting: false,
              wakes: 0,
              checksPending: true,
            },
          },
        ],
      },
      "interrupted",
    );
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    assert.deepStrictEqual((yield* inbox.list).items, []);
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("gives every decision its ask and keeps it once done", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { question } = yield* seed;
      const inbox = yield* Inbox.Inbox;
      yield* inbox.rebuild;
      const asks = Object.fromEntries(
        (yield* inbox.list).items.map((item) => [item.kind, item.ask] as const),
      );
      assert.deepStrictEqual(asks, {
        question: { type: "answer", recommended: { db: [0] } },
        approval: { type: "approve" },
        "pr-ready": { type: "merge", number: 1 },
      });
      const answered = {
        id: EventId.make("event:question:ask-answered"),
        type: "runtime-request.updated" as const,
        threadId: question.threadId,
        occurredAt: at,
        payload: request("question", "user_input", "resolved"),
      };
      yield* apply(answered);
      yield* inbox.handle(answered);
      const done = (yield* inbox.list).items.find((item) => item.kind === "question");
      assert.strictEqual(done?.outcome, "answered");
      assert.deepStrictEqual(done?.ask, { type: "answer", recommended: { db: [0] } });
    }),
  ).pipe(Effect.provide(layerInbox())),
);

it.effect("moves a question to Done with its outcome once it is answered in its thread", () =>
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
        payload: {
          ...request("question", "user_input", "resolved"),
          answers: { db: "SQLite" },
          answeredFrom: { threadId: null, at },
        },
      };
      yield* apply(answered);
      yield* inbox.handle(answered);

      // Its bot goes on without the owner: the new count of others comes with the whole list.
      const [event] = yield* pull;
      assert.strictEqual(event?.type === "snapshot" && event.list.othersCount, 1);
      const done =
        event?.type === "snapshot"
          ? event.list.items.find((item) => item.kind === "question")
          : undefined;
      assert.strictEqual(done?.outcome, "answered");
      assert.strictEqual(done?.doneAt, "2026-12-10T09:00:00.000Z");
      // The conversation that waits for its bot shows what was answered, and that no person did.
      assert.deepStrictEqual(done?.kind === "question" && done.answers, { db: "SQLite" });
      assert.strictEqual(done?.kind === "question" && done.answeredByAgent, true);
      const { items, badgeCount } = yield* inbox.list;
      assert.deepStrictEqual(kinds(items), ["approval", "pr-ready", "question"]);
      assert.deepStrictEqual(
        items
          .filter((item) => item.doneAt === null)
          .map((item) => item.kind)
          .toSorted(),
        ["approval", "pr-ready"],
      );
      assert.strictEqual(badgeCount, 2);
    }),
  ).pipe(Effect.provide(layerInbox())),
);

const LONG_ANSWER = "a".repeat(INBOX_ANSWER_LIMIT + 1);
const CUT_ANSWER = `${LONG_ANSWER.slice(0, INBOX_ANSWER_LIMIT - 1)}…`;

it.effect.each([
  { closes: "says that a question was dismissed", answers: undefined, kept: undefined },
  {
    closes: "cuts a long answer to a question",
    answers: { db: LONG_ANSWER, others: ["SQLite", LONG_ANSWER] },
    kept: { db: CUT_ANSWER, others: ["SQLite", CUT_ANSWER] },
  },
])("$closes", ({ answers, kept }) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { question } = yield* seed;
      const inbox = yield* Inbox.Inbox;
      yield* inbox.rebuild;
      const closed = {
        id: EventId.make("event:question:closed"),
        type: "runtime-request.updated" as const,
        threadId: question.threadId,
        occurredAt: at,
        payload: {
          ...request("question", "user_input", "resolved"),
          ...(answers === undefined ? {} : { answers }),
        },
      };
      yield* apply(closed);
      yield* inbox.handle(closed);
      const done = (yield* inbox.list).items.find((item) => item.kind === "question");
      assert(done?.kind === "question");
      assert.strictEqual(done.outcome, "answered");
      assert.strictEqual(done.dismissed, answers === undefined ? true : undefined);
      assert.deepStrictEqual(done.answers, kept);
    }),
  ).pipe(Effect.provide(layerInbox())),
);

it.effect("keeps a decision taken in the thread after a restart, with what was decided", () =>
  Effect.gen(function* () {
    const { approval, pr } = yield* seed;
    const first = yield* boot;
    const decline = {
      id: EventId.make("event:approval:declined"),
      type: "runtime-request.updated" as const,
      threadId: approval.threadId,
      occurredAt: at,
      payload: { ...request("approval", "command", "resolved"), decision: "decline" as const },
    };
    yield* apply(decline);
    yield* first.handle(decline);
    const open = pullRequest(1, "passing");
    const merged = {
      id: EventId.make("event:pr:merged"),
      type: "thread.pull-request-link-updated" as const,
      threadId: pr.threadId,
      occurredAt: at,
      payload: { ...open, snapshot: { ...open.snapshot!, state: "merged" as const } },
    };
    yield* apply(merged);
    yield* first.handle(merged);

    const second = yield* boot;
    const { items, badgeCount } = yield* second.list;
    const outcomes = items
      .filter((item) => item.doneAt !== null)
      .map((item) => [item.kind, item.outcome] as const)
      .toSorted();
    assert.deepStrictEqual(outcomes, [
      ["approval", "denied"],
      ["pr-ready", "merged"],
    ]);
    assert.strictEqual(badgeCount, 1);
    yield* second.markDone({ ids: items.map((item) => item.id), done: false });
    assert.strictEqual((yield* second.list).badgeCount, 1);
  }).pipe(Effect.provide(layerStore)),
);

const decidedRow = (id: string, doneAt: string) => ({
  id,
  kind: "question",
  threadId: "thread:old",
  botId: null,
  projectId: "project:inbox",
  title: "Old",
  summary: "",
  createdAt: "2026-12-01T08:00:00.000Z",
  readAt: null,
  doneAt,
  outcome: "answered",
  requestId: `request:${id}`,
  responseCapability: "live",
  questions: [],
});

it.effect("keeps old decided rows readable and drops the unreadable ones at start", () =>
  Effect.gen(function* () {
    const { question } = yield* seed;
    const first = yield* boot;
    const answered = {
      id: EventId.make("event:question:answered"),
      type: "runtime-request.updated" as const,
      threadId: question.threadId,
      occurredAt: at,
      payload: request("question", "user_input", "resolved"),
    };
    yield* apply(answered);
    yield* first.handle(answered);
    const sql = yield* SqlClient.SqlClient;
    const { responseCapability: _, ...oldQuestion } = decidedRow(
      "question:legacy",
      "2026-12-10T10:00:00.000Z",
    );
    const {
      questions: _q,
      responseCapability: _r,
      ...oldApproval
    } = {
      ...decidedRow("approval:legacy", "2026-12-10T10:00:01.000Z"),
      kind: "approval",
      outcome: "approved",
      requestKind: "command",
      command: "ls",
      reason: null,
      worktreePath: null,
      runtimeMode: "approval-required",
      options: [],
    };
    yield* sql`
      INSERT INTO inbox_decided_items (item_id, decided_at, payload_json)
      VALUES ('question:legacy', '2026-12-10T10:00:00.000Z', ${JSON.stringify(oldQuestion)}),
        ('approval:legacy', '2026-12-10T10:00:01.000Z', ${JSON.stringify(oldApproval)}),
        ('broken', '2026-12-10T10:00:02.000Z', '{"kind":"nope"}')
    `;

    const second = yield* boot;
    const decided = (yield* second.list).items.filter((item) => item.doneAt !== null);
    const legacyQuestion = decided.find((item) => item.id === "question:legacy");
    const legacyApproval = decided.find((item) => item.id === "approval:legacy");
    assert.strictEqual(
      legacyQuestion?.kind === "question" && legacyQuestion.responseCapability,
      "live",
    );
    assert.strictEqual(legacyApproval?.kind === "approval" && legacyApproval.projectRules, null);
    assert.strictEqual(decided.length, 3);
    const rows = yield* sql<{ readonly item_id: string }>`SELECT item_id FROM inbox_decided_items`;
    assert.strictEqual(rows.length, 3);
    assert.isFalse(rows.some((row) => row.item_id === "broken"));
  }).pipe(Effect.provide(layerStore)),
);

it.effect("keeps only the 100 latest decisions", () =>
  Effect.gen(function* () {
    const { question } = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    for (let index = 0; index < 100; index++) {
      const doneAt = `2026-12-09T10:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}.000Z`;
      yield* sql`
        INSERT INTO inbox_decided_items (item_id, decided_at, payload_json)
        VALUES (${`old:${index}`}, ${doneAt}, ${JSON.stringify(decidedRow(`old:${index}`, doneAt))})
      `;
    }
    const inbox = yield* boot;
    const answered = {
      id: EventId.make("event:question:answered"),
      type: "runtime-request.updated" as const,
      threadId: question.threadId,
      occurredAt: at,
      payload: request("question", "user_input", "resolved"),
    };
    yield* apply(answered);
    yield* inbox.handle(answered);

    const decided = (yield* inbox.list).items.filter((item) => item.doneAt !== null);
    assert.strictEqual(decided.length, 100);
    assert.isTrue(decided.some((item) => item.id.startsWith("question:")));
    assert.isFalse(decided.some((item) => item.id === "old:0"));
    assert.isTrue(decided.some((item) => item.id === "old:98"));
    const rows = yield* sql<{ readonly n: number }>`SELECT COUNT(*) AS n FROM inbox_decided_items`;
    assert.strictEqual(rows[0]?.n, 100);
  }).pipe(Effect.provide(layerStore)),
);

const say = Effect.fn(function* ({ threadId }: TestThread, runId: RunId, text: string) {
  yield* apply({
    id: EventId.make(`event:${runId}:say`),
    type: "message.updated",
    threadId,
    occurredAt: at,
    payload: {
      createdBy: "agent",
      creationSource: "provider",
      id: MessageId.make(`message:${runId}:say`),
      threadId,
      runId,
      nodeId: null,
      role: "assistant",
      text,
      attachments: [],
      streaming: false,
      createdAt: at,
      updatedAt: at,
    },
  });
});

it.effect("takes a question's context from what its bot wrote just before asking", () =>
  Effect.gen(function* () {
    const ada = yield* createThread("context", { botId: BotId.make("ada") });
    yield* say(ada, ada.runId, "COU-875 is merged (PR #367).\n\n- No Firefox ticket is running.");
    yield* askQuestion(ada, "context");
    const bea = yield* createThread("other-run", { botId: BotId.make("bea") });
    yield* say(bea, RunId.make("run:earlier"), "An answer from an earlier run.");
    yield* askQuestion(bea, "other-run");
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;

    const { items } = yield* inbox.list;
    const summaryOf = (botId: string) => items.find((item) => item.botId === botId)?.summary;
    assert.strictEqual(
      summaryOf("ada"),
      "COU-875 is merged (PR #367).\n\n- No Firefox ticket is running.",
    );
    assert.strictEqual(summaryOf("bea"), "");
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("keeps the end of a long message, right before the question", () =>
  Effect.gen(function* () {
    const ada = yield* createThread("long-context", { botId: BotId.make("ada") });
    const message = `${"Early detail. ".repeat(200)}COU-875 is merged.`;
    yield* say(ada, ada.runId, message);
    yield* askQuestion(ada, "long-context");
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;

    const summary = (yield* inbox.list).items[0]?.summary ?? "";
    assert.strictEqual(summary.length, 2000);
    assert.isTrue(summary.startsWith("…"));
    assert.isTrue(summary.endsWith("COU-875 is merged."));
  }).pipe(Effect.provide(layerInbox())),
);

const finishRun = Effect.fn(function* (
  { threadId, runId, thread }: TestThread,
  text: string,
  ordinal = 1,
) {
  yield* apply({
    id: EventId.make(`event:${runId}:message`),
    type: "message.updated",
    threadId,
    occurredAt: at,
    payload: {
      createdBy: "agent",
      creationSource: "provider",
      id: MessageId.make(`message:${runId}:answer`),
      threadId,
      runId,
      nodeId: null,
      role: "assistant",
      text,
      attachments: [],
      streaming: false,
      createdAt: at,
      updatedAt: at,
    },
  });
  yield* apply({
    id: EventId.make(`event:${runId}:completed`),
    type: "run.updated",
    threadId,
    occurredAt: at,
    payload: {
      id: runId,
      threadId,
      ordinal,
      providerInstanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make(`message:${runId}`),
      rootNodeId: null,
      activeAttemptId: null,
      status: "completed",
      requestedAt: at,
      startedAt: at,
      completedAt: at,
      checkpointId: null,
      contextHandoffId: null,
    },
  });
  return thread;
});

it.effect("lists a finished bot task as an unread update that never counts in the badge", () =>
  Effect.gen(function* () {
    const ada = yield* createThread("finished", { botId: BotId.make("ada") });
    yield* finishRun(ada, "Added the cache.\nIt uses SQLite.");
    const noBot = yield* createThread("no-bot");
    yield* finishRun(noBot, "Done without a bot.");
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;

    const { items, badgeCount } = yield* inbox.list;
    assert.deepStrictEqual(kinds(items), ["task-done"]);
    const [update] = items;
    assert.strictEqual(
      update?.kind === "task-done" && update.result,
      "Added the cache.\nIt uses SQLite.",
    );
    assert.strictEqual(update?.summary, "Added the cache.");
    assert.strictEqual(update?.readAt, null);
    assert.strictEqual(badgeCount, 0);

    yield* inbox.markRead({ ids: items.map((item) => item.id), read: true });
    const after = yield* inbox.list;
    assert.isTrue(after.items.every((item) => item.readAt !== null));
    assert.strictEqual(after.badgeCount, 0);
  }).pipe(Effect.provide(layerInbox())),
);

const previewEvent = (threadId: ThreadId, tabId: string) => {
  const url = "http://localhost:5173/";
  return {
    threadId,
    tabId,
    type: "navigated" as const,
    createdAt: "2026-12-10T09:30:00.000Z",
    serverEpoch: "epoch",
    revision: 1,
    snapshot: {
      threadId,
      tabId,
      navStatus: { _tag: "Success" as const, url, title: "Cache demo" },
      canGoBack: false,
      canGoForward: false,
      updatedAt: "2026-12-10T09:30:00.000Z",
    },
  };
};

it.effect("keeps one update per thread, read until a new turn ends, across restarts", () =>
  Effect.gen(function* () {
    const ada = yield* createThread("turns", { botId: BotId.make("ada") });
    const id = InboxItemId.make(`task-done:${ada.threadId}`);
    const inbox = yield* boot;
    const only = Effect.fn(function* (target: typeof inbox, summary: string, read: boolean) {
      const { items } = yield* target.list;
      assert.deepStrictEqual(
        items.map((item) => [item.id, item.summary, item.readAt !== null]),
        [[id, summary, read]],
      );
    });
    const turn = (number: number, ordinal: number) =>
      finishRun(
        { ...ada, runId: RunId.make(`run:turns:${number}`) },
        `Turn ${number} done.`,
        ordinal,
      );
    for (const number of [1, 2, 3]) {
      yield* turn(number, number + 1);
      yield* inbox.refreshThread(ada.threadId);
      yield* only(inbox, `Turn ${number} done.`, false);
    }

    yield* apply({
      id: EventId.make("event:run:turns:4:started"),
      type: "run.updated",
      threadId: ada.threadId,
      occurredAt: at,
      payload: {
        id: RunId.make("run:turns:4"),
        threadId: ada.threadId,
        ordinal: 5,
        providerInstanceId,
        modelSelection,
        providerThreadId: null,
        userMessageId: MessageId.make("message:run:turns:4"),
        rootNodeId: null,
        activeAttemptId: null,
        status: "running",
        requestedAt: at,
        startedAt: at,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
    yield* inbox.refreshThread(ada.threadId);
    yield* only(inbox, "Turn 3 done.", false);
    yield* turn(4, 5);
    yield* inbox.refreshThread(ada.threadId);
    yield* only(inbox, "Turn 4 done.", false);

    yield* inbox.markRead({ ids: [id], read: true });
    yield* inbox.refreshThread(ada.threadId);
    yield* only(inbox, "Turn 4 done.", true);
    yield* only(yield* boot, "Turn 4 done.", true);

    yield* turn(5, 6);
    yield* inbox.refreshThread(ada.threadId);
    yield* only(inbox, "Turn 5 done.", false);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("retires the previews of an archived or deleted thread and skips delegated ones", () =>
  Effect.gen(function* () {
    const archived = yield* createThread("archived-preview", { botId: BotId.make("ada") });
    const deleted = yield* createThread("deleted-preview", { botId: BotId.make("ada") });
    const parentId = ThreadId.make("thread:parent");
    const delegated = yield* createThread("delegated-preview", {
      botId: BotId.make("ada"),
      lineage: {
        parentThreadId: parentId,
        relationshipToParent: "subagent",
        rootThreadId: parentId,
      },
    });
    const inbox = yield* Inbox.Inbox;
    for (const thread of [archived, deleted, delegated]) {
      yield* inbox.handlePreview(previewEvent(thread.threadId, "tab-1"));
    }
    assert.deepStrictEqual(
      (yield* inbox.list).items.map((item) => item.threadId).toSorted(),
      [archived.threadId, deleted.threadId].toSorted(),
    );

    const archiveEvent = {
      id: EventId.make("event:preview:archived"),
      type: "thread.archived" as const,
      threadId: archived.threadId,
      occurredAt: at,
      payload: { ...archived.thread, archivedAt: at },
    };
    yield* apply(archiveEvent);
    yield* inbox.handle(archiveEvent);
    const deleteEvent = {
      id: EventId.make("event:preview:deleted"),
      type: "thread.deleted" as const,
      threadId: deleted.threadId,
      occurredAt: at,
      payload: { ...deleted.thread, deletedAt: at },
    };
    yield* apply(deleteEvent);
    yield* inbox.handle(deleteEvent);

    assert.deepStrictEqual((yield* inbox.list).items, []);
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("lists a ready preview of a bot thread until its tab closes", () =>
  Effect.gen(function* () {
    const ada = yield* createThread("preview", { botId: BotId.make("ada") });
    const inbox = yield* Inbox.Inbox;
    const base = {
      threadId: ada.threadId,
      tabId: "tab-1",
      createdAt: "2026-12-10T09:30:00.000Z",
      serverEpoch: "epoch",
      revision: 1,
    };
    const snapshot = (url: string) => ({
      threadId: ada.threadId,
      tabId: "tab-1",
      navStatus: { _tag: "Success" as const, url, title: "Cache demo" },
      canGoBack: false,
      canGoForward: false,
      updatedAt: base.createdAt,
    });
    yield* inbox.handlePreview({
      ...base,
      type: "navigated",
      snapshot: {
        ...snapshot("http://localhost:5173/"),
        navStatus: { _tag: "Loading", url: "http://localhost:5173/", title: "" },
      },
    });
    assert.deepStrictEqual((yield* inbox.list).items, []);

    yield* inbox.handlePreview({
      ...base,
      type: "navigated",
      snapshot: snapshot("http://localhost:5173/"),
    });
    const [ready] = (yield* inbox.list).items;
    assert.strictEqual(ready?.kind === "preview-ready" && ready.url, "http://localhost:5173/");
    assert.strictEqual(ready?.summary, "Cache demo");
    assert.strictEqual((yield* inbox.list).badgeCount, 0);

    yield* inbox.markRead({ ids: [ready!.id], read: true });
    yield* inbox.handlePreview({
      ...base,
      type: "navigated",
      snapshot: snapshot("http://localhost:5173/"),
    });
    assert.isNotNull((yield* inbox.list).items[0]?.readAt);

    yield* inbox.handlePreview({ ...base, type: "closed" });
    assert.deepStrictEqual((yield* inbox.list).items, []);
  }).pipe(Effect.provide(layerInbox())),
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

it.effect("files the questions of the threads a bot opened under it, and not their result", () =>
  Effect.gen(function* () {
    const hugo = BotId.make("hugo");
    const home = ThreadId.make("thread:hugo");
    // Two threads Hugo opened with create_threads.
    const opened = yield* Effect.forEach(["year", "keyboard"], (name) =>
      createThread(name, {
        botId: hugo,
        originBot: { botId: hugo },
        spawnedBy: { threadId: home },
      }),
    );
    yield* Effect.forEach(opened, (thread) => askQuestion(thread, `${thread.threadId}-question`));
    const inbox = yield* Inbox.Inbox;
    yield* Effect.forEach(opened, (thread) => inbox.refreshThread(thread.threadId));

    // Their result goes back to Hugo's thread, not to the Inbox.
    const [first] = opened;
    if (first !== undefined) yield* finishRun(first, "Bounded the year tab.");
    yield* inbox.refreshThread(first?.threadId ?? home);

    const { items } = yield* inbox.list;
    assert.deepStrictEqual(kinds(items), ["question", "question"]);
    assert.deepStrictEqual(
      items.map((item) => item.threadId).toSorted(),
      opened.map((thread) => thread.threadId).toSorted(),
    );
    assert.isTrue(items.every((item) => item.botId === hugo));
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("tells the space of a thread without a bot, and lets a bot's own follow the bot", () =>
  Effect.gen(function* () {
    const hugo = BotId.make("hugo");
    const spaceId = SpaceId.make("shop");
    const inbox = yield* Inbox.Inbox;
    for (const [name, thread] of Object.entries({
      bot: { botId: hugo, spaceId },
      opened: { originBot: { botId: hugo } },
      linked: { originBot: { botId: hugo, linkSessionId: "link" } },
      plain: { spaceId },
      before: {},
    })) {
      const made = yield* createThread(name, thread);
      yield* askQuestion(made, `${name}-question`);
      yield* inbox.refreshThread(made.threadId);
    }
    const { items } = yield* inbox.list;
    assert.deepStrictEqual(
      Object.fromEntries(
        items.map((item) => [
          item.threadId.replace("thread:", ""),
          [item.botId, item.originBotId, item.spaceId],
        ]),
      ),
      {
        bot: [hugo, undefined, undefined],
        opened: [null, hugo, undefined],
        linked: [null, undefined, undefined],
        plain: [null, undefined, spaceId],
        before: [null, undefined, undefined],
      },
    );
  }).pipe(Effect.provide(layerInbox())),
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
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("forgets the state of items that left while the server was down", () =>
  Effect.gen(function* () {
    const { pr } = yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const readyId = InboxItemId.make("pr-ready:github.com:acme/app:1");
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
      const previews = Layer.mock(PreviewManager.PreviewManager)({ events: Stream.never });
      yield* Inbox.start.pipe(Effect.provide(Layer.merge(eventSink, previews)));
      yield* TestClock.adjust("5 seconds");
      yield* Deferred.await(resumed);
      assert.strictEqual(yield* Ref.get(subscriptions), 2);
    }),
  ).pipe(Effect.provide(layerInbox())),
);

const issueLink = (key: string, title: string): ThreadIssueLink => ({
  tracker: IssueTrackerKind.make("linear"),
  host: "linear.app",
  scope: "acme",
  key,
  projectId: ProjectId.make("project:inbox"),
  url: `https://linear.app/acme/issue/${key}`,
  source: "agent",
  linkedAt: "2026-12-10T07:00:00.000Z",
  displayKey: key,
  title,
});

const open = (items: ReadonlyArray<InboxItem>) =>
  items
    .filter((item) => item.doneAt === null)
    .map((item) => [item.kind, item.title] as const)
    .toSorted();

it.effect("lists one item per ticket, then the next request of the ticket once decided", () =>
  Effect.gen(function* () {
    const inboxV2 = issueLink("YB-12", "Inbox v2");
    const asking = yield* createThread("ticket-question", {
      botId: BotId.make("ada"),
      issues: [inboxV2],
    });
    yield* askQuestion(asking, "ticket-question");
    yield* createThread(
      "ticket-pr",
      { botId: BotId.make("bea"), issues: [inboxV2], pullRequests: [pullRequest(4, "passing")] },
      "interrupted",
    );
    const plain = yield* createThread("plain", { botId: BotId.make("bea") });
    yield* askApproval(plain, "plain-approval");
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;

    const before = yield* inbox.list;
    assert.deepStrictEqual(open(before.items), [
      ["approval", "Task plain"],
      ["question", "YB-12 · Inbox v2"],
    ]);
    assert.strictEqual(before.badgeCount, 2);
    const question = before.items.find((item) => item.kind === "question");
    assert.strictEqual(question?.ticket?.source, "issue");
    assert.strictEqual(question?.ticket?.url, "https://linear.app/acme/issue/YB-12");

    const answered = {
      id: EventId.make("event:ticket-question:answered"),
      type: "runtime-request.updated" as const,
      threadId: asking.threadId,
      occurredAt: at,
      payload: request("ticket-question", "user_input", "resolved"),
    };
    yield* apply(answered);
    yield* inbox.handle(answered);

    const after = yield* inbox.list;
    assert.deepStrictEqual(open(after.items), [
      ["approval", "Task plain"],
      ["pr-ready", "YB-12 · Inbox v2"],
    ]);
    const done = after.items.find((item) => item.doneAt !== null);
    assert.strictEqual(done?.kind === "question" && done.outcome, "answered");
    assert.strictEqual(done?.title, "YB-12 · Inbox v2");
    assert.strictEqual(after.badgeCount, 2);
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("lists a pull request linked to two threads once", () =>
  Effect.gen(function* () {
    for (const name of ["one", "two"]) {
      yield* createThread(
        `shared-${name}`,
        { botId: BotId.make("ada"), pullRequests: [pullRequest(5, "passing")] },
        "interrupted",
      );
    }
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;

    const { items, badgeCount } = yield* inbox.list;
    assert.deepStrictEqual(
      items.map((item) => [item.id, item.title]),
      [["pr-ready:github.com:acme/app:5", "#5 · Change 5"]],
    );
    assert.strictEqual(badgeCount, 1);
  }).pipe(Effect.provide(layerInbox())),
);

it.effect("keeps a held plan behind the more urgent request of its ticket, hidden until then", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const planned = yield* createThread("planned", {
        botId: BotId.make("ada"),
        issues: [issueLink("YB-12", "Inbox v2")],
      });
      yield* askQuestion(planned, "planned-question");
      const inbox = yield* Inbox.Inbox;
      yield* inbox.rebuild;
      yield* inbox.putHeld({
        id: InboxItemId.make("issue-plan:issue:1:1"),
        kind: "issue-plan",
        threadId: planned.threadId,
        botId: BotId.make("ada"),
        projectId: ProjectId.make("project:inbox"),
        title: "Inbox v2",
        summary: "",
        createdAt: "2026-12-10T08:00:00.000Z",
        readAt: null,
        doneAt: null,
        issueId: YunooIssueId.make("issue:1"),
        identifier: "YB-12",
        plan: "",
      });

      const { items, badgeCount, hidden } = yield* inbox.list;
      assert.deepStrictEqual(open(items), [["question", "YB-12 · Inbox v2"]]);
      assert.strictEqual(badgeCount, 1);
      // Waiting, not decided: the issue still offers the plan.
      assert.deepStrictEqual(
        hidden.map((item) => [item.id, item.title]),
        [["issue-plan:issue:1:1", "YB-12 · Inbox v2"]],
      );

      const pull = yield* Stream.toPull(inbox.events);
      const [snapshot] = yield* pull;
      assert.strictEqual(snapshot?.type === "snapshot" && snapshot.list.hidden.length, 1);
      const answered = {
        id: EventId.make("event:planned-question:answered"),
        type: "runtime-request.updated" as const,
        threadId: planned.threadId,
        occurredAt: at,
        payload: request("planned-question", "user_input", "resolved"),
      };
      yield* apply(answered);
      yield* inbox.handle(answered);

      // The hidden requests changed: the whole list again, which every client reads.
      const [event] = yield* pull;
      const after = yield* inbox.list;
      assert.deepStrictEqual(event, { type: "snapshot", list: after });
      assert.deepStrictEqual(open(after.items), [["issue-plan", "YB-12 · Inbox v2"]]);
      assert.deepStrictEqual(after.hidden, []);
    }),
  ).pipe(Effect.provide(layerInbox())),
);

it.effect("forgets that an exchange between bots was read once nothing holds it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO inbox_item_states (item_id, read_at, done_at)
      VALUES ('between-bots:chain+message', '2026-12-10T09:00:00.000Z', NULL)
    `;
    const inbox = yield* boot;
    yield* inbox.rebuild;
    assert.deepStrictEqual((yield* inbox.list).items, []);
    assert.isEmpty(yield* sql`SELECT item_id FROM inbox_item_states`);
  }).pipe(Effect.provide(layerStore)),
);

it.effect("moves the read and done of a pull request from its thread ids to its own", () =>
  Effect.gen(function* () {
    const { pr } = yield* seed;
    const other = yield* createThread(
      "pr-again",
      { botId: BotId.make("ada"), pullRequests: [pullRequest(1, "passing")] },
      "interrupted",
    );
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO inbox_item_states (item_id, read_at, done_at)
      VALUES (${`pr-ready:${pr.threadId}:github.com:acme/app:1`}, '2026-12-10T09:00:00.000Z', NULL),
        (${`pr-ready:${other.threadId}:github.com:acme/app:1`}, '2026-12-10T10:00:00.000Z', NULL)
    `;

    const { items } = yield* (yield* boot).list;
    const ready = items.filter((item) => item.kind === "pr-ready");
    assert.deepStrictEqual(
      ready.map((item) => [item.id, item.readAt]),
      [["pr-ready:github.com:acme/app:1", "2026-12-10T10:00:00.000Z"]],
    );
    const rows = yield* sql<{ readonly item_id: string }>`SELECT item_id FROM inbox_item_states`;
    assert.deepStrictEqual(
      rows.map((row) => row.item_id),
      ["pr-ready:github.com:acme/app:1"],
    );
  }).pipe(Effect.provide(layerStore)),
);

it.effect(
  "leaves out a ready pull request its bot merges alone and counts it with the others",
  () => {
    const reads: Array<string> = [];
    const log = mergeLog();
    const tracker = layerTracker(
      { "YB-20": ["risk:medium"], "YB-21": ["risk:high"], "YB-23": ["bug"] },
      reads,
    );
    return Effect.gen(function* () {
      const ready = [
        ["medium", "YB-20", 20],
        ["high", "YB-21", 21],
        ["unreadable", "YB-22", 22],
        ["unlabelled", "YB-23", 23],
        ["no-issue", null, 24],
      ] as const;
      for (const [name, key, number] of ready) {
        yield* createThread(
          `risk-${name}`,
          {
            botId: BotId.make("bea"),
            // On a tracker of its own: a failed read leaves its tracker alone for a minute.
            issues:
              key === null
                ? []
                : [
                    {
                      ...issueLink(key, `Risk ${name}`),
                      host: name === "unreadable" ? "linear.example" : "linear.app",
                    },
                  ],
            pullRequests: [pullRequest(number, "passing")],
          },
          "interrupted",
        );
      }
      const inbox = yield* Inbox.Inbox;
      yield* inbox.rebuild;

      const list = yield* inbox.list;
      assert.deepStrictEqual(
        list.items.map((item) => item.kind === "pr-ready" && item.pullRequest.number).toSorted(),
        [21, 22, 23, 24],
      );
      assert.strictEqual(list.badgeCount, 4);
      assert.strictEqual(list.othersCount, 1);

      // Read again with the pull request unchanged, the issue is not; YB-20 is read once more,
      // past the cache, right before its merge.
      yield* inbox.refreshThread(ThreadId.make("thread:risk-medium"));
      yield* Deferred.await(log.toldOnce);
      assert.deepStrictEqual(reads.toSorted(), ["YB-20", "YB-20", "YB-21", "YB-22", "YB-23"]);
    }).pipe(Effect.provide(layerInbox(tracker, layerBots(["bea"]), layerMerges(log))));
  },
);

it.effect("counts the tickets a bot works on without the owner, until the bots stop", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const working = yield* createThread("working", { botId: BotId.make("ada") }, "running");
      // A ticket with a question for the owner is not one of the others.
      const asking = yield* createThread("asking", { botId: BotId.make("bea") }, "running");
      yield* askQuestion(asking, "asking");
      yield* createThread("idle", { botId: BotId.make("bea") }, "interrupted");
      yield* createThread("no-bot", {}, "running");
      const inbox = yield* Inbox.Inbox;
      yield* inbox.rebuild;
      assert.strictEqual((yield* inbox.list).othersCount, 1);
      const pull = yield* Stream.toPull(inbox.events);
      yield* pull;

      const stopped = {
        id: EventId.make("event:working:stopped"),
        type: "run.updated" as const,
        threadId: working.threadId,
        occurredAt: at,
        payload: firstRun(working.threadId, working.runId, "completed"),
      };
      yield* apply(stopped);
      yield* inbox.handle(stopped);

      const [event] = yield* pull;
      assert.strictEqual(event?.type === "snapshot" && event.list.othersCount, 0);
      assert.strictEqual((yield* inbox.list).othersCount, 0);
    }),
  ).pipe(Effect.provide(layerInbox())),
);

/** A thread of bot bea with a ready pull request and the issue `key` on `host`. */
const readyForIssue = (name: string, key: string, number: number, host = "linear.app") =>
  createThread(
    name,
    {
      botId: BotId.make("bea"),
      issues: [{ ...issueLink(key, name), host }],
      pullRequests: [pullRequest(number, "passing")],
    },
    "interrupted",
  );

const readyNumbers = (items: ReadonlyArray<InboxItem>) =>
  items.flatMap((item) => (item.kind === "pr-ready" ? [item.pullRequest.number] : [])).toSorted();

it.effect("leaves a failing tracker alone for a minute and reads a kept risk again later", () => {
  const reads: Array<string> = [];
  const labels: Record<string, ReadonlyArray<string>> = { "YB-40": ["risk:low"] };
  return Effect.gen(function* () {
    yield* readyForIssue("down-a", "YB-30", 30, "down.example");
    yield* readyForIssue("down-b", "YB-31", 31, "down.example");
    yield* readyForIssue("quiet", "YB-40", 40);
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    assert.deepStrictEqual(readyNumbers((yield* inbox.list).items), [30, 31]);
    assert.deepStrictEqual(reads.filter((key) => key !== "YB-40").length, 1);

    // risk:high added later, the pull request unchanged: seen once the read is five minutes old.
    labels["YB-40"] = ["risk:high"];
    yield* inbox.refreshThread(ThreadId.make("thread:quiet"));
    assert.deepStrictEqual(readyNumbers((yield* inbox.list).items), [30, 31]);
    yield* TestClock.adjust("5 minutes");
    yield* inbox.refreshThread(ThreadId.make("thread:quiet"));
    assert.deepStrictEqual(readyNumbers((yield* inbox.list).items), [30, 31, 40]);
  }).pipe(Effect.provide(layerInbox(layerTracker(labels, reads), layerBots(["bea"]))));
});

it.effect("reads the risk without holding the inbox", () => {
  const reading = Deferred.makeUnsafe<void>();
  const answer = Deferred.makeUnsafe<void>();
  const tracker = Layer.mock(IssueService.IssueService)({
    detail: (input) =>
      Deferred.succeed(reading, undefined).pipe(
        Effect.andThen(Deferred.await(answer)),
        Effect.as(issueDetail(input.key, ["risk:low"])),
      ),
  });
  return Effect.gen(function* () {
    const asking = yield* createThread("asking-meanwhile", { botId: BotId.make("ada") });
    yield* askQuestion(asking, "asking-meanwhile");
    yield* readyForIssue("slow", "YB-50", 50);
    const inbox = yield* Inbox.Inbox;
    yield* inbox.refreshThread(asking.threadId);
    const question = (yield* inbox.list).items.find((item) => item.kind === "question");

    const slow = yield* Effect.forkChild(inbox.refreshThread(ThreadId.make("thread:slow")));
    yield* Deferred.await(reading);
    // Would wait for the tracker if the read held the lock.
    yield* inbox.markRead({ ids: [question?.id ?? InboxItemId.make("missing")], read: true });
    assert.notStrictEqual((yield* inbox.list).items[0]?.readAt, null);
    yield* Deferred.succeed(answer, undefined);
    yield* Fiber.join(slow);
    assert.deepStrictEqual(readyNumbers((yield* inbox.list).items), []);
  }).pipe(Effect.provide(layerInbox(tracker, layerBots(["bea"]))));
});

it.effect("keeps a risk:low pull request for the owner unless its bot may merge alone", () => {
  const reads: Array<string> = [];
  const log = mergeLog();
  return Effect.gen(function* () {
    // ada has no right to merge alone, as every bot today; bea has it.
    yield* createThread(
      "low-ada",
      {
        botId: BotId.make("ada"),
        issues: [issueLink("YB-60", "Low for ada")],
        pullRequests: [pullRequest(60, "passing")],
      },
      "interrupted",
    );
    yield* readyForIssue("low-bea", "YB-61", 61);
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;

    const list = yield* inbox.list;
    assert.deepStrictEqual(readyNumbers(list.items), [60]);
    assert.strictEqual(list.othersCount, 1);
    // Without the right, the tracker is not even asked.
    // Then once more, past the cache, right before its merge.
    yield* Deferred.await(log.toldOnce);
    assert.deepStrictEqual(reads, ["YB-61", "YB-61"]);
  }).pipe(
    Effect.provide(
      layerInbox(
        layerTracker({ "YB-60": ["risk:low"], "YB-61": ["risk:low"] }, reads),
        layerBots(["bea"]),
        layerMerges(log),
      ),
    ),
  );
});

it.effect("leaves the merge of a launched thread's pull request to the owner", () => {
  const reads: Array<string> = [];
  return Effect.gen(function* () {
    // bea may merge alone, but not from a thread an agent of hers launched.
    yield* createThread(
      "launched-bea",
      {
        botId: BotId.make("bea"),
        originBot: { botId: BotId.make("bea") },
        spawnedBy: { threadId: ThreadId.make("thread:bea-home") },
        issues: [issueLink("YB-62", "Low from a launched thread")],
        pullRequests: [pullRequest(62, "passing")],
      },
      "interrupted",
    );
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;

    const list = yield* inbox.list;
    assert.deepStrictEqual(readyNumbers(list.items), [62]);
    assert.strictEqual(list.othersCount, 0);
    assert.deepStrictEqual(reads, []);
  }).pipe(
    Effect.provide(layerInbox(layerTracker({ "YB-62": ["risk:low"] }, reads), layerBots(["bea"]))),
  );
});

it.effect("leaves the merge of a pull request from a link below full access to the owner", () => {
  const log = mergeLog();
  return Effect.gen(function* () {
    const linked = (name: string, key: string, number: number, access: "auto" | "full-access") =>
      createThread(
        name,
        {
          botId: BotId.make("bea"),
          linkOrigin: { sessionId: name, label: "yunoo · laptop", access },
          issues: [issueLink(key, name)],
          pullRequests: [pullRequest(number, "passing")],
        },
        "interrupted",
      );
    yield* linked("limited", "YB-63", 63, "auto");
    yield* linked("trusted", "YB-64", 64, "full-access");
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    yield* Deferred.await(log.toldOnce);

    assert.deepStrictEqual(readyNumbers((yield* inbox.list).items), [63]);
    assert.lengthOf(log.merges, 1);
  }).pipe(
    Effect.provide(
      layerInbox(
        layerTracker({ "YB-63": ["risk:low"], "YB-64": ["risk:low"] }),
        layerBots(["bea"]),
        layerMerges(log),
      ),
    ),
  );
});

/** Whether the event lists a pull request its bot failed to merge. */
const failedMerge = (event: InboxEvent) =>
  (event.type === "snapshot"
    ? event.list.items
    : event.type === "upserted"
      ? [event.item]
      : []
  ).some((item) => item.kind === "pr-ready" && item.pullRequest.mergeFailure !== undefined);

it.effect(
  "merges alone only a risk:low or risk:medium pull request of a bot with the right",
  () => {
    const log = mergeLog();
    return Effect.gen(function* () {
      // ada has no right to merge alone; bea has it.
      yield* createThread(
        "merge-ada",
        {
          botId: BotId.make("ada"),
          issues: [issueLink("YB-70", "Low for ada")],
          pullRequests: [pullRequest(70, "passing")],
        },
        "interrupted",
      );
      yield* readyForIssue("merge-low", "YB-71", 71);
      yield* readyForIssue("merge-high", "YB-72", 72);
      yield* readyForIssue("merge-unlabelled", "YB-73", 73);
      const inbox = yield* Inbox.Inbox;
      yield* inbox.rebuild;
      yield* Deferred.await(log.toldOnce);

      assert.deepStrictEqual(log.merges, [
        {
          projectId: ProjectId.make("project:inbox"),
          host: "github.com",
          repository: "acme/app",
          number: 71,
          action: "merge",
          mergeMethod: "squash",
          expectedHeadSha: "head-71",
        },
      ]);
      assert.include(log.told[0], "#71");
      assert.deepStrictEqual(readyNumbers((yield* inbox.list).items), [70, 72, 73]);

      // Read again while its snapshot still says open, the merged head is not merged twice.
      yield* inbox.rebuild;
      // A second merge would be forked by now; one turn lets it reach the host.
      yield* Effect.yieldNow;
      assert.strictEqual(log.merges.length, 1);
    }).pipe(
      Effect.provide(
        layerInbox(
          layerTracker({
            "YB-70": ["risk:low"],
            "YB-71": ["risk:low"],
            "YB-72": ["risk:high"],
            "YB-73": [],
          }),
          layerBots(["bea"]),
          layerMerges(log),
        ),
      ),
    );
  },
);

it.effect("puts a pull request its bot failed to merge back in the inbox with the reason", () => {
  const log = mergeLog();
  return Effect.gen(function* () {
    yield* readyForIssue("merge-conflict", "YB-80", 80);
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    yield* inbox.events.pipe(Stream.filter(failedMerge), Stream.runHead);
    const list = yield* inbox.list;

    const [item] = list.items;
    assert.strictEqual(item?.kind === "pr-ready" && item.pullRequest.mergeFailure, "Conflict.");
    assert.strictEqual(list.badgeCount, 1);
    assert.strictEqual(list.othersCount, 0);
    assert.deepStrictEqual(log.told, []);

    // The same head is not tried again.
    yield* inbox.rebuild;
    // A second merge would be forked by now; one turn lets it reach the host.
    yield* Effect.yieldNow;
    assert.strictEqual(log.merges.length, 1);
  }).pipe(
    Effect.provide(
      layerInbox(
        layerTracker({ "YB-80": ["risk:medium"] }),
        layerBots(["bea"]),
        layerMerges(log, { 80: "Conflict." }),
      ),
    ),
  );
});

/** A thread of bot bea on the issue `key` with `link` ready. */
const readyLink = (name: string, key: string, link: ThreadPullRequestLink) =>
  createThread(
    name,
    { botId: BotId.make("bea"), issues: [issueLink(key, name)], pullRequests: [link] },
    "interrupted",
  );

it.effect("merges alone only a pull request its thread opened in the project's repository", () => {
  const log = mergeLog();
  return Effect.gen(function* () {
    // Linked by an agent: it may be the pull request of another ticket.
    yield* readyLink("agent-linked", "YB-90", { ...pullRequest(90, "passing"), source: "agent" });
    // Opened in another repository: merging its number here would merge another pull request.
    yield* readyLink("other-repo", "YB-91", {
      ...pullRequest(91, "passing"),
      repository: "acme/lib",
      url: "https://github.com/acme/lib/pull/91",
    });
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    yield* inbox.events.pipe(Stream.filter(failedMerge), Stream.runHead);

    const list = yield* inbox.list;
    assert.deepStrictEqual(readyNumbers(list.items), [90, 91]);
    const failures = Object.fromEntries(
      list.items.flatMap((item) =>
        item.kind === "pr-ready" ? [[item.pullRequest.number, item.pullRequest.mergeFailure]] : [],
      ),
    );
    assert.deepStrictEqual(failures, {
      90: undefined,
      91: "The pull request is not in this project's repository.",
    });
    assert.deepStrictEqual(log.merges, []);
  }).pipe(
    Effect.provide(
      layerInbox(
        layerTracker({ "YB-90": ["risk:low"], "YB-91": ["risk:low"] }),
        layerBots(["bea"]),
        layerMerges(log),
      ),
    ),
  );
});

it.effect("does not merge a pull request whose issue turned risk:high just before", () => {
  const log = mergeLog();
  return Effect.gen(function* () {
    yield* readyForIssue("turned-high", "YB-95", 95);
    const inbox = yield* Inbox.Inbox;
    yield* inbox.rebuild;
    yield* inbox.events.pipe(Stream.filter(failedMerge), Stream.runHead);

    const [item] = (yield* inbox.list).items;
    assert.strictEqual(
      item?.kind === "pr-ready" && item.pullRequest.mergeFailure,
      "Its issue is no longer labelled risk:low or risk:medium.",
    );
    assert.deepStrictEqual(log.merges, []);
  }).pipe(
    Effect.provide(
      layerInbox(
        layerTracker({ "YB-95": ["risk:low"] }, [], { "YB-95": ["risk:high"] }),
        layerBots(["bea"]),
        layerMerges(log),
      ),
    ),
  );
});

it.effect(
  "keeps a question and an approval stopped by the owner in Done, after a restart too",
  () =>
    Effect.gen(function* () {
      const { question, approval } = yield* seed;
      const first = yield* boot;
      for (const [thread, name, kind] of [
        [question, "question", "user_input"],
        [approval, "approval", "command"],
      ] as const) {
        // Stop is requested, then the run cancels what it still waits on.
        yield* apply({
          id: EventId.make(`event:stop:${name}`),
          type: "turn-item.updated",
          threadId: thread.threadId,
          occurredAt: at,
          payload: {
            ...cardFields(thread.threadId, thread.runId, `stop:${name}`),
            status: "completed" as const,
            type: "run_interrupt_request",
            message: "Stopped by user",
          },
        });
        const cancelled = {
          id: EventId.make(`event:cancel:${name}`),
          type: "runtime-request.updated" as const,
          threadId: thread.threadId,
          occurredAt: at,
          payload: request(name, kind, "cancelled"),
        };
        yield* apply(cancelled);
        yield* first.handle(cancelled);
      }
      const outcomes = (inbox: Inbox.Inbox["Service"]) =>
        inbox.list.pipe(
          Effect.map(({ items }) =>
            items
              .filter((item) => item.doneAt !== null)
              .map((item) => `${item.kind}:${item.outcome}`)
              .toSorted(),
          ),
        );
      const expected = ["approval:stopped", "question:stopped"];
      assert.deepStrictEqual(yield* outcomes(first), expected);
      assert.deepStrictEqual(yield* outcomes(yield* boot), expected);
    }).pipe(Effect.provide(layerStore)),
);

it.effect("does not call a request cancelled without a Stop a decision", () =>
  Effect.gen(function* () {
    const { question } = yield* seed;
    const inbox = yield* boot;
    const cancelled = {
      id: EventId.make("event:cancel:alone"),
      type: "runtime-request.updated" as const,
      threadId: question.threadId,
      occurredAt: at,
      payload: request("question", "user_input", "cancelled"),
    };
    yield* apply(cancelled);
    yield* inbox.handle(cancelled);
    const { items } = yield* inbox.list;
    assert.deepStrictEqual(
      items.filter((item) => item.kind === "question"),
      [],
    );
  }).pipe(Effect.provide(layerStore)),
);
