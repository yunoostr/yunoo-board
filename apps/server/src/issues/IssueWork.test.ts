import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  type InboxIssuePlanItem,
  type InboxOutcome,
  type OrchestrationProjectShell,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ThreadId,
  type RuntimeMode,
  type ThreadPullRequestLink,
  type YunooIssueActor,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as Inbox from "../inbox/Inbox.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as IssueWork from "./IssueWork.ts";
import * as YunooIssues from "./YunooIssues.ts";

const claude = ProviderInstanceId.make("claude");
const app = ProjectId.make("project:app");
const owner: YunooIssueActor = { type: "owner" };
const arthurId = BotId.make("arthur");
const arthurActor: YunooIssueActor = { type: "bot", botId: arthurId };

const arthur: BotDetails = {
  id: arthurId,
  name: "Arthur",
  role: "Web developer",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [app],
  model: { instanceId: claude, model: "claude-haiku-4-5" },
  effort: null,
  permissions: "auto-accept-edits",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-11T00:00:00.000Z",
  updatedAt: "2026-12-11T00:00:00.000Z",
  instructions: "",
  folder: "/bots/arthur",
};

const provider: ServerProvider = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-11T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [],
};

/** A fake server around real issue and task stores: launches, messages and the inbox are recorded. */
const harness = (
  options: { readonly maxRuntimeMode?: RuntimeMode; readonly bot?: BotDetails } = {},
) => {
  const launches: Array<ThreadLaunchService.ThreadLaunchInput> = [];
  const sends: Array<ThreadManagementService.ThreadManagementSendInput> = [];
  const interrupts: Array<ThreadId> = [];
  const held: Array<InboxIssuePlanItem> = [];
  const decided: Array<{ id: string; outcome: InboxOutcome }> = [];
  const ended = new Map<ThreadId, string>();
  const modes: Array<RuntimeMode> = [];
  const failSend = { on: false };
  const answer = new Map<ThreadId, string>();
  const pullRequests = new Map<ThreadId, ReadonlyArray<ThreadPullRequestLink>>();
  const failLaunch = { on: false };
  const services = Layer.mergeAll(
    Layer.mock(Inbox.Inbox)({
      putHeld: (item) => Effect.sync(() => void (item.kind === "issue-plan" && held.push(item))),
      decideHeld: (id, outcome) => Effect.sync(() => void decided.push({ id, outcome })),
    }),
    Layer.mock(Bots.Bots)({
      get: () => Effect.succeed(options.bot ?? arthur),
      update: () => Effect.succeed(arthur),
    }),
    Layer.mock(ProjectService.ProjectService)({
      getShell: (projectId) =>
        Effect.succeedSome({ id: projectId, title: "Yunoo board" } as OrchestrationProjectShell),
    }),
    Layer.mock(ServerSettings.ServerSettingsService)(
      options.maxRuntimeMode === undefined
        ? {}
        : {
            managedPolicy: {
              organization: "Acme",
              lockedSettings: [],
              limits: { maxRuntimeMode: options.maxRuntimeMode },
            },
          },
    ),
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([provider]) }),
    Layer.mock(ThreadLaunchService.ThreadLaunchService)({
      resolveClientWorkspaceStrategy: (input) => Effect.succeed(input.workspaceStrategy),
      checkWorktreeBase: () => Effect.void,
      launch: (input) =>
        Effect.sync(() => void launches.push(input)).pipe(
          Effect.andThen(failLaunch.on ? Effect.die(new Error("No worktree.")) : Effect.void),
          Effect.as({} as never),
        ),
    }),
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadShell: (id) =>
        Effect.succeed({ ...liveThreadShell(id), pullRequests: pullRequests.get(id) ?? [] }),
      sendToThread: (input) =>
        failSend.on
          ? Effect.die(new Error("The provider is down."))
          : Effect.sync(() => {
              sends.push(input);
              ended.delete(input.threadId);
            }).pipe(Effect.as({} as never)),
      dispatch: (command) =>
        Effect.sync(
          () =>
            void (command.type === "thread.runtime-mode.set" && modes.push(command.runtimeMode)),
        ).pipe(Effect.as({} as never)),
      interruptThread: (input) =>
        Effect.sync(() => void interrupts.push(input.threadId)).pipe(
          Effect.as({ type: "no_active_run" as const }),
        ),
      getThreadRecords: (threadId) =>
        DateTime.now.pipe(
          Effect.map(
            (requestedAt) =>
              ({
                messages: [{ text: answer.get(threadId) ?? "" }],
                runs: [{ status: ended.get(threadId) ?? "running", requestedAt }],
              }) as never,
          ),
        ),
    }),
    SecureRandom.layerWebCrypto,
  );
  /** New services on the same store, as after a restart. */
  const boot = Layer.build(
    IssueWork.layer.pipe(Layer.provideMerge(YunooIssues.layer), Layer.provideMerge(services)),
  ).pipe(
    Effect.map((context) => ({
      work: Context.get(context, IssueWork.IssueWork),
      issues: Context.get(context, YunooIssues.YunooIssues),
    })),
  );
  /** The bot's run ends, after it said `text` in its thread. */
  const runEnds = (threadId: ThreadId, text = "", status = "completed") => {
    ended.set(threadId, status);
    answer.set(threadId, text);
    return { type: "run.updated", threadId, payload: { status } } as never;
  };
  return {
    boot,
    launches,
    sends,
    interrupts,
    held,
    decided,
    modes,
    runEnds,
    pullRequests,
    failLaunch,
    failSend,
  };
};

it.effect(
  "runs an assigned bot's task from plan to go-ahead to review, and stops it when unassigned",
  () => {
    const test = harness();
    return Effect.gen(function* () {
      const { work, issues } = yield* test.boot;
      const created = yield* issues.create({ projectId: app, title: "Sidebar flickers" }, owner);
      const assigned = yield* issues.update({ id: created.id, assignee: arthurActor }, owner);
      yield* work.sync(assigned, { start: true });
      assert.lengthOf(test.launches, 1);
      const launch = test.launches[0];
      const threadId = launch?.threadId;
      if (threadId === undefined) return assert.fail("the task has no thread");
      assert.equal(launch?.botId, arthurId);
      assert.equal(launch?.runtimeMode, "approval-required");
      assert.include(launch?.initialMessage?.text, "YUN-1");

      yield* TestClock.adjust("1 minute");
      yield* issues.comment({ id: created.id, body: "Plan: debounce the hover." }, arthurActor);
      yield* work.handle(test.runEnds(threadId));
      assert.deepStrictEqual(
        test.held.map((item) => [item.identifier, item.plan]),
        [["YUN-1", "Plan: debounce the hover."]],
      );

      yield* work.decidePlan({
        id: created.id,
        decision: "request-changes",
        text: "Fix the cause instead.",
      });
      assert.include(test.sends.at(-1)?.text, "Fix the cause instead.");
      yield* TestClock.adjust("1 minute");
      // A bot that forgets to comment still gets its last message posted as the plan.
      yield* work.handle(test.runEnds(threadId, "Plan: remove the layout shift."));
      assert.equal(test.held.at(-1)?.plan, "Plan: remove the layout shift.");

      yield* work.decidePlan({ id: created.id, decision: "approve" });
      assert.deepStrictEqual(
        test.decided.map((entry) => entry.outcome),
        ["changes-requested", "approved"],
      );
      assert.equal((yield* issues.get(created.id, owner)).issue.status, "in_progress");
      assert.deepStrictEqual(test.modes, ["auto-accept-edits"]);
      const refused = yield* work
        .decidePlan({ id: created.id, decision: "approve" })
        .pipe(Effect.flip);
      assert.equal(refused.reason, "refused");

      const link = (number: number, source: "created" | "agent" | "manual", linkedAt: string) => ({
        host: "github.com",
        repository: "acme/app",
        number,
        url: `https://github.com/acme/app/pull/${number}`,
        source,
        linkedAt,
        snapshot: null,
        stack: null,
      });
      const linked = () =>
        work.handle({ type: "thread.pull-request-link-updated", threadId } as never);
      // A pull request the user linked, or one the bot only watched while it planned, is not the task's.
      test.pullRequests.set(threadId, [
        link(5, "agent", "1970-01-01T00:01:00.000Z"),
        link(6, "manual", "1970-01-01T00:03:00.000Z"),
      ]);
      yield* linked();
      assert.equal((yield* issues.get(created.id, owner)).issue.pullRequestUrl, null);
      // One the bot opened while it planned, and reused after the approval, is.
      const url = "https://github.com/acme/app/pull/7";
      test.pullRequests.set(threadId, [
        link(5, "agent", "1970-01-01T00:01:00.000Z"),
        link(6, "manual", "1970-01-01T00:03:00.000Z"),
        link(7, "created", "1970-01-01T00:01:00.000Z"),
      ]);
      yield* linked();
      const reviewed = (yield* issues.get(created.id, owner)).issue;
      assert.deepStrictEqual([reviewed.status, reviewed.pullRequestUrl], ["in_review", url]);

      const unassigned = yield* issues.update({ id: created.id, assignee: null }, owner);
      yield* work.sync(unassigned, { start: true });
      assert.deepStrictEqual(test.interrupts, [threadId]);
      const detail = yield* issues.get(created.id, owner);
      assert.deepStrictEqual(
        detail.activity.flatMap((entry) =>
          entry.change.field === "task" ? [[entry.change.state, entry.actor]] : [],
        ),
        [
          ["started", arthurActor],
          ["stopped", arthurActor],
        ],
      );
      assert.deepStrictEqual(
        detail.comments.map((comment) => comment.author.type),
        ["bot", "owner", "bot"],
      );
    }).pipe(Effect.provide(SqlitePersistence.layerMemory));
  },
);

it.effect("starts nothing from a snapshot, and puts a waiting plan back after a restart", () => {
  const test = harness();
  return Effect.gen(function* () {
    const { work, issues } = yield* test.boot;
    const created = yield* issues.create(
      { projectId: app, title: "Old", assignee: arthurActor },
      owner,
    );
    yield* work.sync(created, { start: false });
    yield* work.sync(created, { start: true });
    assert.lengthOf(test.launches, 0);

    yield* work.sync(yield* issues.update({ id: created.id, assignee: null }, owner), {
      start: true,
    });
    yield* work.sync(yield* issues.update({ id: created.id, assignee: arthurActor }, owner), {
      start: true,
    });
    const threadId = test.launches[0]?.threadId;
    if (threadId === undefined) return assert.fail("the task has no thread");
    yield* work.handle(test.runEnds(threadId, "Plan: one line."));
    assert.lengthOf(test.held, 1);

    const restarted = yield* test.boot;
    yield* restarted.work.catchUp;
    assert.deepStrictEqual(
      test.held.map((item) => item.id),
      [test.held[0]?.id, test.held[0]?.id],
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));
});

it.effect(
  "says why a task couldn't start, and tries again only when the bot is assigned again",
  () => {
    const test = harness();
    test.failLaunch.on = true;
    return Effect.gen(function* () {
      const { work, issues } = yield* test.boot;
      const created = yield* issues.create(
        { projectId: app, title: "Broken", assignee: arthurActor },
        owner,
      );
      yield* work.sync(created, { start: true });
      const commented = (yield* issues.get(created.id, owner)).issue;
      yield* work.sync(commented, { start: true });
      assert.lengthOf(test.launches, 1);
      const detail = yield* issues.get(created.id, owner);
      assert.deepStrictEqual(
        detail.comments.map((comment) => comment.body),
        ["I couldn't start on this issue: No worktree."],
      );

      test.failLaunch.on = false;
      yield* work.sync(yield* issues.update({ id: created.id, assignee: null }, owner), {
        start: true,
      });
      yield* work.sync(yield* issues.update({ id: created.id, assignee: arthurActor }, owner), {
        start: true,
      });
      assert.lengthOf(test.launches, 2);
    }).pipe(Effect.provide(SqlitePersistence.layerMemory));
  },
);

it.effect(
  "reports a plan run that ended without a plan, keeps the decision when the bot can't hear it, and stops with the issue",
  () => {
    const test = harness();
    return Effect.gen(function* () {
      const { work, issues } = yield* test.boot;
      const created = yield* issues.create({ projectId: app, title: "Flaky" }, owner);
      yield* work.sync(yield* issues.update({ id: created.id, assignee: arthurActor }, owner), {
        start: true,
      });
      const threadId = test.launches[0]?.threadId;
      if (threadId === undefined) return assert.fail("the task has no thread");
      yield* work.handle(test.runEnds(threadId, "", "failed"));
      assert.equal(test.held.at(-1)?.failed, true);
      const noPlan = yield* work
        .decidePlan({ id: created.id, decision: "approve" })
        .pipe(Effect.flip);
      assert.equal(noPlan.reason, "refused");
      assert.lengthOf(test.modes, 0);

      yield* TestClock.adjust("1 minute");
      yield* work.decidePlan({ id: created.id, decision: "request-changes", text: "Try again." });
      yield* work.handle(test.runEnds(threadId, "Plan: retry.", "completed"));
      assert.equal(test.held.at(-1)?.failed, undefined);

      test.failSend.on = true;
      const refused = yield* work
        .decidePlan({ id: created.id, decision: "approve" })
        .pipe(Effect.flip);
      assert.equal(refused.reason, "refused");
      assert.deepStrictEqual(test.modes, ["auto-accept-edits", "approval-required"]);
      assert.lengthOf(test.decided, 1);
      assert.equal((yield* issues.get(created.id, owner)).issue.status, "backlog");

      test.failSend.on = false;
      yield* work.decidePlan({ id: created.id, decision: "approve" });
      assert.deepStrictEqual(
        test.decided.map((entry) => entry.outcome),
        ["changes-requested", "approved"],
      );

      const done = yield* issues.update({ id: created.id, status: "done" }, owner);
      yield* work.sync(done, { start: true });
      assert.deepStrictEqual(test.interrupts, [threadId]);
      const last = (yield* issues.get(created.id, owner)).activity.at(-1)?.change;
      assert.equal(last?.field === "task" && last.state, "stopped");
    }).pipe(Effect.provide(SqlitePersistence.layerMemory));
  },
);

it.effect("raises an approved task to the bot's mode under the administrator's ceiling", () => {
  const test = harness({
    maxRuntimeMode: "auto-accept-edits",
    bot: { ...arthur, permissions: "full-access" },
  });
  return Effect.gen(function* () {
    const { work, issues } = yield* test.boot;
    const created = yield* issues.create({ projectId: app, title: "Capped" }, owner);
    yield* work.sync(yield* issues.update({ id: created.id, assignee: arthurActor }, owner), {
      start: true,
    });
    const threadId = test.launches[0]?.threadId;
    if (threadId === undefined) return assert.fail("the task has no thread");
    yield* work.handle(test.runEnds(threadId, "Plan: cap it."));
    yield* work.decidePlan({ id: created.id, decision: "approve" });
    assert.deepStrictEqual(test.modes, ["auto-accept-edits"]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));
});
