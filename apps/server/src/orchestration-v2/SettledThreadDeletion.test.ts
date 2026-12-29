import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EnvironmentId,
  EventId,
  GitManagerError,
  MessageId,
  NodeId,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeRequestId,
  type ServerSettings as Settings,
  SourceControlProviderKind,
  RunId,
  ThreadId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  type ThreadPullRequestLink,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { TestClock } from "effect/testing";

import * as ServerConfig from "../config.ts";
import * as GitManager from "../git/GitManager.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as StorageCleanup from "../storageCleanup.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as PendingSettleScripts from "./PendingSettleScripts.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as SettledThreadDeletion from "./SettledThreadDeletion.ts";
import { type CapturedTurn, makeCapturingCodexAdapter } from "./testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

// Real threads in a real database: only Git, the host and terminals are stand-ins, and say what a
// test sets in its world.

const START_MS = Date.parse("2026-06-10T12:00:00.000Z");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" };
const project = ProjectId.make("project:one");
const otherProject = ProjectId.make("project:two");
const thread = (name: string) =>
  ThreadId.make(name.startsWith("bot-main:") ? name : `thread:${name}`);

type PullRequestState = "open" | "closed" | "merged";
interface World {
  /** What the working copy check answers. */
  copy: StorageCleanup.UnsentWork;
  /** By branch. A branch without one has no pull request; "unreachable" fails the lookup. */
  branches: Record<string, PullRequestState | "unreachable">;
  linked: PullRequestState | "unreachable";
  busyTerminals: Array<ThreadId>;
  waitingScripts: Array<ThreadId>;
  /** How far the wall clock jumped ahead of the monotonic one, in milliseconds. */
  jumpedMs: number;
  /** Runs while the pass asks about the working copy, before it takes the thread's lock. */
  whileChecking: Effect.Effect<void>;
}
const sent: StorageCleanup.UnsentWork = { reason: null, recheck: Effect.succeed(null) };
const makeWorld = (): World => ({
  copy: sent,
  branches: {},
  linked: "merged",
  busyTerminals: [],
  waitingScripts: [],
  jumpedMs: 0,
  whileChecking: Effect.void,
});

const unreachable = new GitManagerError({
  operation: "test",
  cwd: "/repo",
  detail: "The host does not answer.",
});

/** The shared test layer never says that a setting changed. */
const layerSettings = (settings: Partial<Settings>) =>
  Layer.effect(
    ServerSettings.ServerSettingsService,
    Effect.gen(function* () {
      const service = yield* ServerSettings.ServerSettingsService;
      const changes = yield* PubSub.unbounded<Settings>();
      return {
        ...service,
        updateSettings: (change) =>
          service
            .updateSettings(change)
            .pipe(Effect.tap((changed) => PubSub.publish(changes, changed))),
        subscribeChanges: PubSub.subscribe(changes).pipe(Effect.map(Stream.fromSubscription)),
      } satisfies ServerSettings.ServerSettingsService["Service"];
    }),
  ).pipe(Layer.provide(ServerSettings.layerTest(settings)));

const layerWorld = (world: World, settings: Partial<Settings>) => {
  const layerDatabase = SqlitePersistence.layerMemory;
  const adapters = ProviderAdapterRegistry.layerFromAdapters([
    makeCapturingCodexAdapter(Ref.makeUnsafe<ReadonlyArray<CapturedTurn>>([]), {
      response: "Done.",
      modelSelection,
    }),
  ]);
  return SettledThreadDeletion.layer.pipe(
    // Kept in reach, so that a test can start the service again.
    Layer.provideMerge(ThreadManagementService.layer),
    Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(StorageCleanup.StorageCleanup)({
          unsentWorkInspector: Effect.succeed(() =>
            Effect.suspend(() => world.whileChecking).pipe(Effect.map(() => world.copy)),
          ),
        }),
        Layer.mock(GitManager.GitManager)({
          branchPullRequest: ({ branch }) =>
            Effect.suspend(() => {
              const state = world.branches[branch];
              if (state === "unreachable") return Effect.fail(unreachable);
              return Effect.succeed(
                state === undefined
                  ? null
                  : {
                      number: 42,
                      title: "Pull request",
                      url: "https://example.test/owner/repository/pull/42",
                      baseRef: "main",
                      headRef: branch,
                      state,
                      repositoryKey: "example.test/owner/repository",
                      updatedAt: null,
                      closedAt: null,
                      mergedAt: null,
                    },
              );
            }),
        }),
        Layer.mock(PullRequestService.PullRequestService)({
          summary: ({ projectId, repository, number }) =>
            Effect.suspend(() =>
              world.linked === "unreachable"
                ? Effect.die("The host does not answer.")
                : Effect.succeed({
                    provider: SourceControlProviderKind.make("github"),
                    projectId,
                    repository,
                    number,
                    title: "Pull request",
                    url: `https://example.test/${repository}/pull/${number}`,
                    state: world.linked,
                    headBranch: "feature",
                    baseBranch: "main",
                    updatedAt: "2026-06-01T12:00:00.000Z",
                  }),
            ),
        }),
        Layer.mock(TerminalManager.TerminalManager)({
          hasActiveSubprocess: ({ threadId }) =>
            Effect.sync(() => world.busyTerminals.some((id) => id === threadId)),
        }),
        Layer.mock(PendingSettleScripts.PendingSettleScripts)({
          has: (threadId) => world.waitingScripts.includes(threadId),
          track: () => (effect) => effect,
          unstarted: [],
        }),
        Layer.mock(ProjectStore.ProjectStoreV2)({
          listShells: () =>
            Effect.succeed(
              [project, otherProject].map((id) => ({
                id,
                title: id,
                workspaceRoot: `/repo/${id}`,
                defaultModelSelection: null,
                scripts: [],
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
              })),
            ),
        }),
      ),
    ),
    Layer.provideMerge(layerSettings(settings)),
    Layer.provideMerge(
      Layer.mergeAll(
        layerDatabase,
        ProjectionStore.layer.pipe(
          Layer.provide(NodeCrypto.layerDigest),
          Layer.provide(layerDatabase),
        ),
        ProviderReplayHarness.layerWithRegistry({ name: "settled-thread-deletion" }, adapters, {
          databaseLayer: layerDatabase,
          runEffectWorker: false,
        }),
      ),
    ),
    Layer.provideMerge(SecureRandom.layerWebCrypto),
    Layer.provideMerge(
      ServerConfig.ServerConfig.layerTest("/repo", { prefix: "yunoo-settled-deletion-" }),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
};

let commands = 0;
const commandId = () => CommandId.make(`test:${(commands += 1)}`);
const dispatch = (command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0]) =>
  Orchestrator.OrchestratorV2.use((orchestrator) => orchestrator.dispatch(command)).pipe(
    Effect.orDie,
  );

type Create = Extract<OrchestrationV2Command, { readonly type: "thread.create" }>;
const create = (name: string, more: Partial<Create> = {}) =>
  dispatch({
    type: "thread.create",
    commandId: commandId(),
    threadId: thread(name),
    projectId: project,
    title: name,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
    ...more,
  });
const settle = (name: string, settledAt?: DateTime.Utc) =>
  dispatch({
    type: "thread.settle",
    commandId: commandId(),
    threadId: thread(name),
    ...(settledAt === undefined ? {} : { settledAt }),
  });
const unsettle = (name: string) =>
  dispatch({
    type: "thread.unsettle",
    commandId: commandId(),
    threadId: thread(name),
    reason: "user",
  });
const createSettled = (name: string, more: Partial<Create> = {}) =>
  create(name, more).pipe(Effect.andThen(settle(name)));

const stored = (name: string) =>
  ProjectionStore.ProjectionStoreV2.use((store) => store.getThread(thread(name))).pipe(
    Effect.orDie,
  );
/** Writes a state that a thread can be in and that no single command gives it once settled. */
const patch = (name: string, change: Partial<OrchestrationV2AppThread>) =>
  Effect.gen(function* () {
    const current = yield* stored(name);
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          id: EventId.make(`event:${commandId()}`),
          type: "thread.settled",
          threadId: current.id,
          occurredAt: yield* DateTime.now,
          payload: { ...current, ...change },
        },
      ],
    });
  }).pipe(Effect.orDie);

const days = (count: number) => TestClock.adjust(Duration.days(count));
const pass = SettledThreadDeletion.SettledThreadDeletion.use((service) => service.sweep);
const hour = TestClock.adjust("1 hour");
/** A server that starts again: only the disk remembers the passes before. */
const afterRestart = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(Layer.fresh(SettledThreadDeletion.layer)), Effect.scoped);
const recordFile = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  return (yield* Path.Path).join(stateDir, "settled-thread-deletion.json");
});
const chooseDelay = (settledThreadDeleteAfterDays: number | null) =>
  ServerSettings.ServerSettingsService.use((settings) =>
    settings.updateSettings({ settledThreadDeleteAfterDays }),
  ).pipe(Effect.orDie);
/** Moves the wall clock alone, as a correction or a wrong time source does. */
const jump = (state: World, count: number) =>
  Effect.gen(function* () {
    const ms = Duration.toMillis(Duration.days(Math.abs(count))) * Math.sign(count);
    // The test clock moves its monotonic time forward only.
    state.jumpedMs += Math.max(0, ms);
    yield* TestClock.setTime((yield* Clock.currentTimeMillis) + ms);
  });
const countFor = (afterDays: number, projectId: ProjectId | null = null) =>
  SettledThreadDeletion.SettledThreadDeletion.use((service) =>
    service.count({ projectId, afterDays }),
  ).pipe(Effect.map(({ count }) => count));
/** The names of the threads that are left. */
const left = SqlClient.SqlClient.use(
  (sql) => sql<{ readonly id: string }>`
    SELECT thread_id AS id FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL ORDER BY thread_id
  `,
).pipe(Effect.map((rows) => rows.map(({ id }) => id.replace(/^thread:/, ""))));

const world = <A, E>(
  settings: Partial<Settings>,
  test: (
    world: World,
  ) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof layerWorld>> | Scope.Scope>,
) => {
  const state = makeWorld();
  return Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const monotonic = () => clock.monotonicTimeNanosUnsafe() - BigInt(state.jumpedMs) * 1_000_000n;
    yield* TestClock.setTime(START_MS);
    // As the server does when it starts, long before a thread is due.
    return yield* pass.pipe(
      Effect.andThen(test(state)),
      Effect.provide(layerWorld(state, settings)),
      Effect.provideService(Clock.Clock, {
        ...clock,
        monotonicTimeNanosUnsafe: monotonic,
        monotonicTimeNanos: Effect.sync(monotonic),
      }),
    );
  });
};
const afterThreeDays = { settledThreadDeleteAfterDays: 3 };

it.effect("deletes nothing until someone chooses a delay", () =>
  world({}, () =>
    Effect.gen(function* () {
      yield* createSettled("old");
      yield* days(400);
      yield* pass;
      assert.deepStrictEqual(yield* left, ["old"]);
    }),
  ),
);

it.effect("deletes a thread settled 4 days ago and keeps one settled 2 days ago", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* createSettled("four-days");
      yield* create("open");
      yield* days(2);
      yield* createSettled("two-days");
      yield* days(2);
      assert.strictEqual(yield* countFor(3), 1);
      yield* pass;
      assert.deepStrictEqual(yield* left, ["open", "two-days"]);
    }),
  ),
);

it.effect("counts the delay from the settling, not from the last activity it is dated from", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* create("quiet");
      const lastActivity = yield* DateTime.now;
      yield* days(30);
      // As auto-settle does.
      yield* settle("quiet", lastActivity);
      yield* pass;
      assert.deepStrictEqual(yield* left, ["quiet"]);
      yield* days(2);
      yield* pass;
      assert.deepStrictEqual(yield* left, ["quiet"]);
      yield* days(1);
      yield* pass;
      assert.deepStrictEqual(yield* left, []);
    }),
  ),
);

it.effect("goes by the last change of a thread settled before the settling was recorded", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* createSettled("before");
      yield* days(30);
      yield* patch("before", { settleRecordedAt: undefined, updatedAt: yield* DateTime.now });
      yield* pass;
      assert.deepStrictEqual(yield* left, ["before"]);
      yield* days(3);
      yield* pass;
      assert.deepStrictEqual(yield* left, []);
    }),
  ),
);

it.effect("starts from zero when a thread is reopened and settled again", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* createSettled("again");
      yield* days(2);
      yield* unsettle("again");
      yield* settle("again");
      yield* days(2);
      yield* pass;
      assert.deepStrictEqual(yield* left, ["again"]);
      yield* days(1);
      yield* pass;
      assert.deepStrictEqual(yield* left, []);
    }),
  ),
);

const link = (state: PullRequestState | null): ThreadPullRequestLink => ({
  host: "example.test",
  repository: "owner/repository",
  number: 42,
  url: "https://example.test/owner/repository/pull/42",
  source: "manual",
  linkedAt: "2026-06-01T12:00:00.000Z",
  snapshot:
    state === null
      ? null
      : {
          state,
          title: "Pull request",
          headBranch: "feature",
          baseBranch: "main",
          isDraft: false,
          updatedAt: "2026-06-01T12:00:00.000Z",
          syncedAt: "2026-06-01T12:00:00.000Z",
        },
  stack: null,
});
const reference = {
  projectId: project,
  repository: "owner/repository",
  number: 42,
  url: "https://example.test/owner/repository/pull/42",
};
const checkout = { branch: "feature", worktreePath: "/worktrees/feature" };
const insert = (
  statement: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError>,
) => SqlClient.SqlClient.use(statement).pipe(Effect.orDie);
const now = "2026-06-10T12:00:00.000Z";
const workflowStep = (endedAt: string | null) =>
  insert((sql) =>
    Effect.all([
      sql`INSERT INTO workflow_runs ${sql.insert({
        run_id: "run",
        workflow: "fix",
        version: 1,
        engine_tag: "engine",
        idempotency_key: "key",
        title: "Fix",
        status: endedAt === null ? "running" : "completed",
        started_at: now,
        updated_at: now,
        ended_at: endedAt,
      })}`,
      sql`INSERT INTO workflow_steps ${sql.insert({
        run_id: "run",
        name: "write",
        kind: "agent",
        status: "completed",
        thread_id: thread("kept"),
        started_at: now,
      })}`,
    ]),
  );
const botMessage = (side: "from" | "to", status: string) =>
  insert(
    (sql) =>
      sql`INSERT INTO bot_messages ${sql.insert({
        message_id: "message",
        exchange_id: "exchange",
        type: "question",
        from_bot_id: "hugo",
        from_thread_id: side === "from" ? thread("kept") : "thread:elsewhere",
        to_bot_id: "zoe",
        to_thread_id: side === "to" ? thread("kept") : "thread:elsewhere",
        subject: "A question",
        body: "Which one?",
        links_json: "{}",
        in_reply_to: null,
        status,
        created_at: now,
      })}`,
  );
type Recorded = Extract<
  OrchestrationV2DomainEvent,
  { readonly type: "runtime-request.updated" | "plan.updated" | "subagent.updated" }
>;
const record = (
  event: (
    now: DateTime.Utc,
  ) => Recorded extends infer One
    ? One extends Recorded
      ? Pick<One, "type" | "payload">
      : never
    : never,
) =>
  Effect.gen(function* () {
    const occurredAt = yield* DateTime.now;
    yield* (yield* EventSink.EventSinkV2).write({
      events: [
        {
          id: EventId.make(`event:${commandId()}`),
          threadId: thread("kept"),
          occurredAt,
          ...event(occurredAt),
        } as Recorded,
      ],
    });
  }).pipe(Effect.orDie);
/** A nested thread of "kept", which its deletion would take along. */
const nested = (relation: "subagent" | "side chat", change: Partial<OrchestrationV2AppThread>) =>
  create("nested").pipe(
    Effect.andThen(
      patch("nested", {
        lineage: {
          parentThreadId: thread("kept"),
          rootThreadId: thread("kept"),
          relationshipToParent: relation === "subagent" ? "subagent" : "fork",
          ...(relation === "side chat" ? { sideChat: true } : {}),
        },
        ...change,
      }),
    ),
  );

type Case<A = unknown> = Effect.Effect<
  A,
  never,
  Layer.Success<ReturnType<typeof layerWorld>> | Scope.Scope
>;
interface KeptCase {
  readonly why: string;
  readonly more?: Partial<Create>;
  readonly inWorld?: (world: World) => void;
  /** Runs once the delay has passed. */
  readonly arrange?: Case;
}
const change = (value: Partial<OrchestrationV2AppThread>) => ({ arrange: patch("kept", value) });
const far = DateTime.makeUnsafe(START_MS + Duration.toMillis(Duration.days(90)));
const past = DateTime.makeUnsafe(START_MS);
const elsewhere = EnvironmentId.make("elsewhere");

const kept: ReadonlyArray<KeptCase> = [
  { why: "is pinned", ...change({ pinnedAt: past }) },
  { why: "never settles by itself", ...change({ autoSettleDisabledAt: past }) },
  { why: "is archived", ...change({ archivedAt: past }) },
  {
    why: "goes on by itself once its usage limit resets",
    ...change({
      limitRecovery: {
        runId: RunId.make("run"),
        resetAt: "2027-06-01T00:00:00.000Z",
        autoResume: true,
      },
    }),
  },
  { why: "is snoozed", ...change({ snoozedUntil: far, snoozedAt: past }) },
  {
    why: "waits in the queue",
    ...change({
      queue: {
        queuedAt: now,
        waitsFor: [],
        hold: { type: "place" },
        message: { messageId: MessageId.make("queued"), text: "Later", attachments: [] },
      },
    }),
  },
  {
    why: "is running",
    arrange: Effect.gen(function* () {
      const { settledOverride, settledAt, settleRecordedAt } = yield* stored("kept");
      yield* dispatch({
        type: "message.dispatch",
        commandId: commandId(),
        threadId: thread("kept"),
        messageId: MessageId.make("message:kept"),
        text: "Go on",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* patch("kept", { settledOverride, settledAt, settleRecordedAt });
    }),
  },
  {
    why: "waits for an answer",
    arrange: record((createdAt) => ({
      type: "runtime-request.updated",
      payload: {
        id: RuntimeRequestId.make("request"),
        nodeId: NodeId.make("node"),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt,
        resolvedAt: null,
      },
    })),
  },
  {
    why: "proposed a plan that waits for approval",
    arrange: record(() => ({
      type: "plan.updated",
      payload: {
        id: PlanId.make("plan"),
        threadId: thread("kept"),
        runId: null,
        nodeId: NodeId.make("node"),
        status: "active",
        kind: "proposed_plan",
        markdown: "Do it",
      },
    })),
  },
  {
    why: "has a cancelled task still at work on another machine",
    arrange: record((startedAt) => ({
      type: "subagent.updated",
      payload: {
        id: NodeId.make("task"),
        threadId: thread("kept"),
        runId: null,
        parentNodeId: NodeId.make("node"),
        origin: "app_owned",
        createdBy: "agent",
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: modelSelection.instanceId,
        providerThreadId: null,
        childThreadId: null,
        remoteChild: { environmentId: elsewhere, threadId: thread("remote"), label: "Elsewhere" },
        nativeTaskRef: null,
        prompt: "Do it",
        title: null,
        model: null,
        status: "cancelled",
        result: "Cancelled",
        startedAt,
        completedAt: startedAt,
        updatedAt: startedAt,
      },
    })),
  },
  {
    why: "is moving to another machine",
    ...change({
      handoff: {
        state: "pending",
        handoffId: "handoff",
        environmentId: elsewhere,
        label: "Elsewhere",
      },
    }),
  },
  {
    why: "was opened by a thread on another machine",
    ...change({
      delegatedFrom: { environmentId: elsewhere, threadId: thread("parent"), title: "Parent" },
    }),
  },
  {
    why: "watches a pull request",
    ...change({
      pullRequests: [
        {
          ...link("merged"),
          watch: {
            startedAt: now,
            headSha: null,
            failedChecks: [],
            passed: false,
            passedChecks: [],
            remarksThrough: now,
            remarkIds: [],
            conflicting: false,
            wakes: 0,
          },
        },
      ],
    }),
  },
  {
    why: "has a program running in its terminal",
    inWorld: (state) => state.busyTerminals.push(thread("kept")),
  },
  {
    why: "has a settle script to run",
    inWorld: (state) => state.waitingScripts.push(thread("kept")),
  },
  {
    why: "has work that is not sent",
    more: checkout,
    inWorld: (state) => {
      state.copy = { ...sent, reason: "has uncommitted changes (1 file)" };
    },
  },
  {
    why: "has an open pull request",
    ...change({ pullRequests: [link("merged"), { ...link("open"), number: 43 }] }),
  },
  { why: "has a pull request not read yet", ...change({ pullRequests: [link(null)] }) },
  {
    why: "has a closed pull request that was opened again",
    ...change({ pullRequests: [link("closed")] }),
    inWorld: (state) => {
      state.linked = "open";
    },
  },
  {
    why: "has a closed pull request the host says nothing about",
    ...change({ pullRequests: [link("closed")] }),
    inWorld: (state) => {
      state.linked = "unreachable";
    },
  },
  {
    why: "has an open pull request linked the old way",
    ...change({ linkedPullRequest: reference }),
    inWorld: (state) => {
      state.linked = "open";
    },
  },
  {
    why: "has a branch with an open pull request",
    more: checkout,
    inWorld: (state) => {
      state.branches = { feature: "open" };
    },
  },
  {
    why: "has a branch the host says nothing about",
    more: checkout,
    inWorld: (state) => {
      state.branches = { feature: "unreachable" };
    },
  },
  {
    why: "is where a scheduled task goes on",
    arrange: insert(
      (sql) =>
        sql`INSERT INTO scheduled_tasks ${sql.insert({
          task_id: "task",
          title: "Every morning",
          project_id: project,
          thread_id: thread("kept"),
          prompt: "Look",
          schedule_json: "{}",
          model_selection_json: "{}",
          runtime_mode: "full-access",
          interaction_mode: "default",
          workspace_strategy_json: "{}",
          // A paused one may be resumed.
          enabled: 0,
          created_by: "user",
          creation_source: "web",
          created_at: now,
          updated_at: now,
          last_run_status: "never",
          run_count: 0,
        })}`,
    ),
  },
  {
    why: "is where an automation goes on",
    arrange: insert((sql) =>
      Effect.gen(function* () {
        yield* sql`PRAGMA foreign_keys = OFF`;
        yield* sql`INSERT INTO automation_tasks ${sql.insert({
          automation_id: "automation",
          task_id: "task",
          thread_id: thread("kept"),
          created_by: "user",
          creation_source: "web",
        })}`;
      }),
    ),
  },
  {
    why: "proposed an automation that has no answer",
    arrange: insert(
      (sql) =>
        sql`INSERT INTO automation_proposals ${sql.insert({
          proposal_id: "proposal",
          bot_id: "hugo",
          thread_id: thread("kept"),
          name: "Every morning",
          graph_json: "{}",
          created_at: now,
          updated_at: now,
        })}`,
    ),
  },
  { why: "took part in a workflow run that goes on", arrange: workflowStep(null) },
  { why: "asked another bot and has no answer", arrange: botMessage("from", "delivered") },
  { why: "owes another bot an answer", arrange: botMessage("to", "delivered") },
  {
    why: "is awaited by a queued thread",
    arrange: create("waiting", {
      createdBy: "agent",
      creationSource: "mcp",
      spawnedBy: { threadId: thread("opener") },
      queue: { waitsFor: [thread("kept")] },
      initialMessage: { messageId: MessageId.make("waiting"), text: "Then", attachments: [] },
    }).pipe(Effect.andThen(patch("kept", { pullRequests: [] }))),
  },
  {
    why: "has a subagent that was active since",
    arrange: nested("subagent", {}),
  },
  {
    why: "has a side chat that was active since",
    arrange: nested("side chat", {}),
  },
  {
    why: "has a pinned side chat",
    arrange: nested("side chat", { createdAt: past, pinnedAt: past }),
  },
  {
    why: "has an archived side chat",
    arrange: nested("side chat", { createdAt: past, archivedAt: past }),
  },
];

it.effect.each(kept)("keeps a thread that $why", ({ more, inWorld, arrange }) =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* createSettled("kept", more);
      yield* createSettled("other");
      yield* days(4);
      // Without the reason, it would go.
      assert.strictEqual(yield* countFor(3), 2);
      inWorld?.(state);
      if (arrange !== undefined) yield* arrange;
      const others = (yield* left).filter((name) => name !== "other");
      // What holds one thread back is not to hold back the rest, unless the whole world changed.
      yield* pass;
      const after = yield* left;
      assert.include(after, "kept");
      assert.includeMembers(after, others);
      assert.strictEqual(yield* countFor(3), 0);
    }),
  ),
);

it.effect("keeps a bot's main chat", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* createSettled("bot-main:hugo:1");
      yield* days(4);
      yield* pass;
      assert.deepStrictEqual(yield* left, ["bot-main:hugo:1"]);
    }),
  ),
);

it.effect("deletes a kept thread on a later pass, once nothing keeps it", () =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* createSettled("kept", checkout);
      yield* workflowStep(null);
      state.branches = { feature: "open" };
      yield* days(4);
      yield* pass;
      assert.deepStrictEqual(yield* left, ["kept"]);
      state.branches = { feature: "merged" };
      yield* pass;
      assert.deepStrictEqual(yield* left, ["kept"]);
      yield* insert((sql) => sql`UPDATE workflow_runs SET ended_at = ${now}`);
      yield* pass;
      assert.deepStrictEqual(yield* left, []);
    }),
  ),
);

it.effect("deletes a thread with its finished subagents and side chats", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* createSettled("kept");
      yield* nested("subagent", {});
      yield* days(4);
      assert.strictEqual(yield* countFor(3), 1);
      yield* pass;
      assert.deepStrictEqual(yield* left, []);
    }),
  ),
);

const meanwhile: ReadonlyArray<{ readonly what: string; readonly happens: Case }> = [
  { what: "is reopened", happens: unsettle("raced") },
  {
    what: "is reopened and settled again",
    happens: unsettle("raced").pipe(Effect.andThen(settle("raced"))),
  },
  {
    what: "gets a pull request",
    happens: dispatch({
      type: "thread.pull-request.link",
      commandId: commandId(),
      threadId: thread("raced"),
      host: "github.com",
      repository: "example/garden",
      number: 7,
      url: "https://github.com/example/garden/pull/7",
      source: "manual",
    }),
  },
  {
    what: "gets a side chat",
    happens: createSettled("side").pipe(
      Effect.andThen(
        patch("side", {
          createdAt: past,
          lineage: {
            parentThreadId: thread("raced"),
            rootThreadId: thread("raced"),
            relationshipToParent: "fork",
            sideChat: true,
          },
        }),
      ),
    ),
  },
  {
    what: "loses its delay",
    happens: chooseDelay(null),
  },
  {
    what: "gets an automation",
    happens: insert((sql) =>
      sql`PRAGMA foreign_keys = OFF`.pipe(
        Effect.andThen(
          sql`INSERT INTO automation_tasks ${sql.insert({
            automation_id: "automation",
            task_id: "task",
            thread_id: thread("raced"),
            created_by: "user",
            creation_source: "web",
          })}`,
        ),
      ),
    ),
  },
];
it.effect.each(meanwhile)("keeps a thread that $what during the pass", ({ happens }) =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* createSettled("raced", checkout);
      yield* days(4);
      assert.strictEqual(yield* countFor(3), 1);
      const services = yield* Effect.context<Layer.Success<ReturnType<typeof layerWorld>>>();
      let happened = false;
      state.whileChecking = Effect.suspend(() => {
        if (happened) return Effect.void;
        happened = true;
        return happens.pipe(Effect.scoped, Effect.provide(services), Effect.asVoid);
      });
      yield* pass;
      assert.isTrue(happened);
      assert.include(yield* left, "raced");
    }),
  ),
);

it.effect("keeps a thread whose worktree got new work since the check", () =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* createSettled("raced", checkout);
      yield* days(4);
      state.copy = { reason: null, recheck: Effect.succeed("has uncommitted changes (1 file)") };
      yield* pass;
      assert.deepStrictEqual(yield* left, ["raced"]);
    }),
  ),
);

it.effect("follows each project's own delay, and counts only the threads a change is about", () =>
  world(
    {
      settledThreadDeleteAfterDays: 3,
      projectSettingsOverrides: { [otherProject]: { settledThreadDeleteAfterDays: null } },
    },
    () =>
      Effect.gen(function* () {
        yield* createSettled("one");
        yield* createSettled("two", { projectId: otherProject });
        yield* days(4);
        assert.strictEqual(yield* countFor(3), 1);
        assert.strictEqual(yield* countFor(7), 0);
        assert.strictEqual(yield* countFor(3, otherProject), 1);
        yield* pass;
        assert.deepStrictEqual(yield* left, ["two"]);
      }),
  ),
);

it.effect("rests between batches", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      const names = Array.from({ length: 12 }, (_, index) => `t${String(index).padStart(2, "0")}`);
      yield* Effect.forEach(names, (name) => createSettled(name), { discard: true });
      yield* days(4);
      const deletions = yield* (yield* Orchestrator.OrchestratorV2).streamDomainEvents.pipe(
        Stream.filter((event) => event.type === "thread.deleted"),
        Stream.take(10),
        Stream.runDrain,
        Effect.forkScoped({ startImmediately: true }),
      );
      const running = yield* Effect.forkScoped(pass, { startImmediately: true });
      yield* Fiber.join(deletions);
      // Lets the pass go on as far as it can without the clock.
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 5_000 }));
      assert.strictEqual((yield* left).length, 2);
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(running);
      assert.deepStrictEqual(yield* left, []);
    }),
  ),
);

it.effect("starts a pass by itself when a delay is chosen", () =>
  world({}, () =>
    Effect.gen(function* () {
      yield* createSettled("old");
      yield* days(4);
      yield* (yield* SettledThreadDeletion.SettledThreadDeletion).start();
      yield* pass;
      const deleted = yield* (yield* Orchestrator.OrchestratorV2).streamDomainEvents.pipe(
        Stream.filter((event) => event.type === "thread.deleted"),
        Stream.runHead,
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* chooseDelay(3);
      yield* Fiber.join(deleted);
      assert.deepStrictEqual(yield* left, []);
    }),
  ),
);

const jumpAndPass = (state: World, count: number) => jump(state, count).pipe(Effect.andThen(pass));
/** Runs hourly passes until just before the delay is over, then until just after. */
const goesAfter = (name: string, count: number) =>
  Effect.gen(function* () {
    yield* days(count - 1);
    yield* TestClock.adjust("22 hours");
    yield* pass;
    assert.include(yield* left, name);
    yield* TestClock.adjust("2 hours");
    yield* pass;
    assert.notInclude(yield* left, name);
  });

it.effect("deletes a thread on time when the clock is right", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* create("old");
      yield* days(10);
      yield* settle("old");
      yield* goesAfter("old", 3);
    }),
  ),
);

it.effect.each([
  { by: "a person", dated: false },
  { by: "itself, for being quiet", dated: true },
])("keeps a quiet thread settled by $by while the clock was 4 days behind", ({ dated }) =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* create("quiet");
      const lastActivity = yield* DateTime.now;
      yield* days(10);
      yield* jumpAndPass(state, -4);
      yield* settle("quiet", dated ? lastActivity : undefined);
      yield* TestClock.adjust("1 minute");
      yield* jumpAndPass(state, 4);
      yield* goesAfter("quiet", 3);
    }),
  ),
);

it.effect("counts from the creation of a thread settled while the clock was behind", () =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* days(10);
      yield* create("new");
      // No pass sees the clock change.
      yield* jump(state, -4);
      yield* settle("new");
      yield* jump(state, 4);
      yield* goesAfter("new", 3);
    }),
  ),
);

it.effect("keeps a recent thread for as long as the clock is ahead, and deletes it on time", () =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* createSettled("recent");
      yield* jumpAndPass(state, 30);
      yield* hour;
      yield* pass;
      yield* days(1);
      yield* pass;
      assert.deepStrictEqual(yield* left, ["recent"]);
      yield* TestClock.adjust("23 hours");
      yield* jumpAndPass(state, -30);
      // Two days went by.
      yield* goesAfter("recent", 1);
    }),
  ),
);

it.effect("adds up jumps in a row, and still deletes what is old without them", () =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* createSettled("old");
      yield* days(4);
      yield* createSettled("recent");
      yield* hour;
      yield* jumpAndPass(state, 2);
      yield* jumpAndPass(state, 2);
      assert.deepStrictEqual(yield* left, ["recent"]);
      yield* goesAfter("recent", 3);
    }),
  ),
);

it.effect("knows of a jump from before the delay was chosen, and announces the same number", () =>
  world({}, (state) =>
    Effect.gen(function* () {
      yield* createSettled("recent");
      yield* jumpAndPass(state, 30);
      yield* hour;
      yield* afterRestart(
        Effect.gen(function* () {
          // The first pass has not run.
          assert.strictEqual(yield* countFor(3), 0);
          yield* pass;
          yield* chooseDelay(3);
          yield* jump(state, 30);
          // No pass has seen this one.
          assert.strictEqual(yield* countFor(3), 0);
          yield* pass;
          assert.deepStrictEqual(yield* left, ["recent"]);
        }),
      );
    }),
  ),
);

it.effect("goes by the time a pass started when the clock jumps during it", () =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* createSettled("old", checkout);
      yield* days(4);
      yield* createSettled("recent");
      yield* hour;
      state.whileChecking = TestClock.setTime(START_MS + Duration.toMillis(Duration.days(60)));
      yield* pass;
      assert.deepStrictEqual(yield* left, ["recent"]);
    }),
  ),
);

it.effect("does not count the days a server was off", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* createSettled("old");
      yield* days(1);
      yield* pass;
      yield* days(4);
      yield* afterRestart(
        Effect.gen(function* () {
          yield* pass;
          // The clock is set right after the start: the days off are not forgotten.
          yield* TestClock.setTime((yield* Clock.currentTimeMillis) - 5 * 60_000);
          yield* pass;
          yield* goesAfter("old", 2);
        }),
      );
    }),
  ),
);

it.effect("counts on through a quick restart", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* createSettled("old");
      yield* TestClock.adjust("71 hours");
      yield* pass;
      yield* hour;
      yield* afterRestart(pass);
      assert.deepStrictEqual(yield* left, []);
    }),
  ),
);

it.effect("takes back a jump when a restart finds the clock right again", () =>
  world(afterThreeDays, (state) =>
    Effect.gen(function* () {
      yield* createSettled("old");
      yield* days(2);
      yield* jumpAndPass(state, 30);
      yield* jump(state, -30);
      yield* afterRestart(pass.pipe(Effect.andThen(goesAfter("old", 1))));
    }),
  ),
);

it.effect("deletes nothing in a pass that cannot read the time of the last one", () =>
  world(afterThreeDays, () =>
    Effect.gen(function* () {
      yield* createSettled("old");
      yield* days(4);
      yield* (yield* FileSystem.FileSystem).writeFileString(yield* recordFile, "{");
      yield* afterRestart(
        Effect.gen(function* () {
          yield* pass;
          assert.deepStrictEqual(yield* left, ["old"]);
          yield* pass;
          assert.deepStrictEqual(yield* left, []);
        }),
      );
    }),
  ),
);

it.effect("forgets a jump once every thread from before it is due", () =>
  world({ settledThreadDeleteAfterDays: 365 }, (state) =>
    Effect.gen(function* () {
      const jumps = Effect.gen(function* () {
        const contents = yield* (yield* FileSystem.FileSystem).readFileString(yield* recordFile);
        return contents.split("atMs").length - 1;
      });
      yield* createSettled("old");
      yield* jumpAndPass(state, 4);
      yield* jumpAndPass(state, 400);
      yield* goesAfter("old", 365);
      assert.strictEqual(yield* jumps, 2);
      yield* days(2);
      yield* pass;
      assert.strictEqual(yield* jumps, 0);
    }),
  ),
);
