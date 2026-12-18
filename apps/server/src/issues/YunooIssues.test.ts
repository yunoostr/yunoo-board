import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  EnvironmentId,
  type OrchestrationProjectShell,
  ProjectId,
  ThreadId,
  type YunooIssueActor,
  YunooIssueId,
  YunooIssueProjectKey,
  YunooIssueUpdateInput,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as YunooIssuesHandlers from "../mcp/toolkits/yunooIssues/handlers.ts";
import { YunooIssuesToolkit } from "../mcp/toolkits/yunooIssues/tools.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as YunooIssues from "./YunooIssues.ts";

const app = ProjectId.make("project:app");
const site = ProjectId.make("project:site");
const titles = new Map([
  [app, "Yunoo board"],
  [site, "Yunoo site"],
]);
const owner: YunooIssueActor = { type: "owner" };
const arthurId = BotId.make("arthur");
const arthurActor: YunooIssueActor = { type: "bot", botId: arthurId };
const arthurThread = ThreadId.make("thread:arthur");

const arthur: BotDetails = {
  id: arthurId,
  name: "Arthur",
  role: "Web developer",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [app],
  model: null,
  effort: null,
  permissions: "auto-accept-edits",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-11T00:00:00.000Z",
  updatedAt: "2026-12-11T00:00:00.000Z",
  instructions: "",
  folder: "/bots/arthur",
};

const services = Layer.mergeAll(
  Layer.mock(Bots.Bots)({
    get: (id) =>
      id === arthurId ? Effect.succeed(arthur) : Effect.fail(new BotNotFoundError({ id })),
  }),
  Layer.mock(ProjectService.ProjectService)({
    getShell: (projectId) => {
      const title = titles.get(projectId);
      return Effect.succeed(
        title === undefined
          ? Option.none()
          : Option.some({ id: projectId, title } as OrchestrationProjectShell),
      );
    },
  }),
  SecureRandom.layerWebCrypto,
);
const layer = Layer.merge(services, SqlitePersistence.layerMemory);
/** A new service on the same store, as after a restart. */
const boot = Layer.build(YunooIssues.layer).pipe(
  Effect.map((context) => Context.get(context, YunooIssues.YunooIssues)),
);

it.effect("creates, updates and comments an issue, and keeps it all after a restart", () =>
  Effect.gen(function* () {
    const issues = yield* boot;
    const created = yield* issues.create(
      { projectId: app, title: "Sidebar flickers", labels: ["bug", "bug"] },
      owner,
    );
    assert.equal(created.identifier, "YUN-1");
    assert.equal(created.status, "backlog");
    assert.deepStrictEqual(created.labels, ["bug"]);
    yield* issues.create({ projectId: app, title: "Other", labels: ["ui"] }, owner);
    yield* issues.create({ projectId: app, title: "Unlabeled" }, owner);
    const listed = (labels: ReadonlyArray<string>) =>
      issues.list({ labels }, owner).pipe(Effect.map((found) => found.map((issue) => issue.title)));
    assert.sameMembers(yield* listed(["bug", "ui"]), ["Sidebar flickers", "Other"]);
    assert.lengthOf(yield* listed([]), 3);

    yield* TestClock.adjust("1 minute");
    const updated = yield* issues.update(
      {
        id: created.id,
        status: "in_progress",
        priority: "high",
        assignee: arthurActor,
        description: "It flickers on **hover**.",
      },
      owner,
    );
    assert.equal(updated.status, "in_progress");
    assert.notEqual(updated.updatedAt, created.updatedAt);
    yield* issues.comment({ id: created.id, body: "Seen on Safari too." }, owner);

    const restarted = yield* boot;
    const detail = yield* restarted.get("YUN-1", owner);
    assert.equal(detail.issue.description, "It flickers on **hover**.");
    assert.deepStrictEqual(detail.issue.assignee, arthurActor);
    assert.deepStrictEqual(
      detail.comments.map((comment) => [comment.author, comment.body]),
      [[owner, "Seen on Safari too."]],
    );
    assert.deepStrictEqual(
      detail.activity.map((entry) => entry.change),
      [
        { field: "status", from: "backlog", to: "in_progress" },
        { field: "priority", from: "none", to: "high" },
        { field: "assignee", from: null, to: arthurActor },
      ],
    );
    const assigned = yield* restarted.list({ assignee: arthurActor, priority: ["high"] }, owner);
    assert.deepStrictEqual(
      assigned.map((issue) => issue.identifier),
      ["YUN-1"],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("numbers each project's issues in turn and never reuses a deleted number", () =>
  Effect.gen(function* () {
    const issues = yield* boot;
    const first = yield* issues.create({ projectId: app, title: "One" }, owner);
    const second = yield* issues.create({ projectId: app, title: "Two" }, owner);
    const other = yield* issues.create({ projectId: site, title: "Elsewhere" }, owner);
    assert.deepStrictEqual(
      [first.identifier, second.identifier, other.identifier],
      ["YUN-1", "YUN-2", "YUN2-1"],
    );

    const deleted = yield* issues.remove(second.id, owner);
    assert.equal(deleted.status, "canceled");
    const restarted = yield* boot;
    const third = yield* restarted.create({ projectId: app, title: "Three" }, owner);
    assert.equal(third.number, 3);
    const kept = yield* restarted.get(second.id, owner);
    assert.deepStrictEqual(
      kept.activity.map((entry) => entry.change),
      [{ field: "status", from: "backlog", to: "canceled" }],
    );

    const renamed = yield* restarted.setProjectKey({
      projectId: app,
      key: YunooIssueProjectKey.make("APP"),
    });
    assert.sameMembers(
      renamed.map((issue) => issue.identifier),
      ["APP-1", "APP-2", "APP-3"],
    );
    const taken = yield* restarted
      .setProjectKey({ projectId: site, key: YunooIssueProjectKey.make("APP") })
      .pipe(Effect.flip);
    assert.equal(taken.reason, "refused");
    const old = yield* restarted.get("YUN-1", owner);
    assert.equal(old.issue.identifier, "APP-1");
    const reused = yield* restarted
      .setProjectKey({ projectId: site, key: YunooIssueProjectKey.make("YUN") })
      .pipe(Effect.flip);
    assert.equal(reused.reason, "refused");
  }).pipe(Effect.provide(layer)),
);

it.effect("numbers issues created at the same time without a gap or a twin", () =>
  Effect.gen(function* () {
    const issues = yield* boot;
    const created = yield* Effect.forEach(
      Array.from({ length: 8 }, (_, index) => index),
      (index) => issues.create({ projectId: app, title: `Issue ${index}` }, owner),
      { concurrency: "unbounded" },
    );
    assert.sameMembers(
      created.map((issue) => issue.number),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
  }).pipe(Effect.provide(layer)),
);

it("links only http and https pull requests", () => {
  const accepts = Schema.is(YunooIssueUpdateInput);
  const id = YunooIssueId.make("YUN-1");
  assert.isTrue(accepts({ id, pullRequestUrl: "https://github.com/acme/app/pull/1" }));
  assert.isFalse(accepts({ id, pullRequestUrl: "javascript:alert(1)" }));
  assert.isFalse(accepts({ id, pullRequestUrl: "file:///etc/passwd" }));
});

it.effect("streams every issue first, then each one that is added or changes", () =>
  Effect.gen(function* () {
    const issues = yield* boot;
    const existing = yield* issues.create({ projectId: app, title: "Existing" }, owner);
    const events = yield* issues.events.pipe(Stream.take(4), Stream.runCollect, Effect.forkChild);
    yield* Effect.yieldNow;
    const added = yield* issues.create({ projectId: app, title: "Added" }, owner);
    yield* issues.remove(added.id, owner);
    const [snapshot, views, upserted, canceled] = yield* Fiber.join(events);
    assert.deepStrictEqual(snapshot, { type: "snapshot", issues: [existing] });
    assert.deepStrictEqual(views, { type: "views", views: [] });
    assert.deepStrictEqual(upserted, { type: "upserted", issue: added });
    assert.equal(canceled?.type === "upserted" && canceled.issue.status, "canceled");
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps saved views after a restart and streams them as they change", () =>
  Effect.gen(function* () {
    const issues = yield* boot;
    const events = yield* issues.events.pipe(Stream.take(4), Stream.runCollect, Effect.forkChild);
    yield* Effect.yieldNow;
    const filters = {
      status: ["todo" as const],
      priority: ["urgent" as const, "high" as const],
      assignee: [{ type: "bots" as const }, { type: "owner" as const }],
      createdBy: [],
      labels: ["bug"],
      projectIds: [app],
    };
    const saved = yield* issues.saveView({ name: "Urgent for bots", filters, display: "board" });
    yield* TestClock.adjust("1 minute");
    const other = yield* issues.saveView({
      name: "Everything",
      filters: { ...filters, status: [], priority: [], assignee: [], labels: [], projectIds: [] },
      display: "list",
    });
    yield* issues.deleteView(other.id);
    const streamed = yield* Fiber.join(events);
    assert.deepStrictEqual(
      streamed.map((event) => event.type === "views" && event.views.map((view) => view.name)),
      [false, [], ["Urgent for bots"], ["Urgent for bots", "Everything"]],
    );

    const restarted = yield* boot;
    assert.deepStrictEqual(yield* restarted.views, [saved]);
    const missing = yield* restarted.deleteView(other.id).pipe(Effect.flip);
    assert.equal(missing.reason, "not-found");
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps a bot to the issues of its own projects", () =>
  Effect.gen(function* () {
    const issues = yield* boot;
    const mine = yield* issues.create({ projectId: app, title: "Mine" }, owner);
    const theirs = yield* issues.create({ projectId: site, title: "Theirs" }, owner);

    const listed = yield* issues.list({}, arthurActor);
    assert.deepStrictEqual(
      listed.map((issue) => issue.id),
      [mine.id],
    );
    const comment = yield* issues.comment({ id: mine.id, body: "On it." }, arthurActor);
    assert.deepStrictEqual(comment.author, arthurActor);

    const refusals = yield* Effect.all([
      issues.get(theirs.id, arthurActor).pipe(Effect.flip),
      issues.comment({ id: theirs.id, body: "Hi" }, arthurActor).pipe(Effect.flip),
      issues.update({ id: theirs.id, status: "done" }, arthurActor).pipe(Effect.flip),
      issues.create({ projectId: site, title: "Sneaky" }, arthurActor).pipe(Effect.flip),
      issues.list({ projectId: site }, arthurActor).pipe(Effect.flip),
    ]);
    assert.deepStrictEqual(
      refusals.map((error) => error.reason),
      ["refused", "refused", "refused", "refused", "refused"],
    );
    const untouched = yield* issues.get(theirs.id, owner);
    assert.equal(untouched.issue.status, "backlog");
    assert.lengthOf(untouched.comments, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect("gives the tool to a bot's task, acting as that bot", () =>
  Effect.gen(function* () {
    const issues = yield* boot;
    const toolLayer = Layer.mergeAll(
      Layer.succeed(YunooIssues.YunooIssues, issues),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (threadId) =>
          Effect.succeed({ ...liveThreadShell(threadId), projectId: app, botId: arthurId }),
      }),
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment"),
        requestNamespace: "test",
        thread: {
          threadId: arthurThread,
          providerSessionId: "session",
          providerInstanceId: liveThreadShell(arthurThread).providerInstanceId,
        },
        client: undefined,
        capabilities: new Set(["orchestration", "bot-memory"] as const),
        issuedAt: 0,
      }),
    );
    const toolkit = yield* YunooIssuesToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(YunooIssuesHandlers.layer).pipe(Layer.provide(toolLayer)),
      ),
    );
    const call = (params: Parameters<typeof toolkit.handle<"yunoo_issues">>[1]) =>
      toolkit.handle("yunoo_issues", params).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((results) => results[0]?.result),
        Effect.provide(toolLayer),
      );

    const created = yield* call({ action: "create", title: "From Arthur" });
    assert.nestedInclude(created, { "issue.identifier": "YUN-1" });
    const commented = yield* call({ action: "comment", issue: "YUN-1", body: "Plan: fix it." });
    assert.nestedInclude(commented, { "comments[0].body": "Plan: fix it." });
    const theirs = yield* issues.create({ projectId: site, title: "Theirs" }, owner);
    const refused = yield* call({ action: "comment", issue: theirs.identifier, body: "Hi" });
    assert.include(refused, { _tag: "OrchestratorMcpFailure", code: "invalid_request" });
    const detail = yield* issues.get(YunooIssueId.make("YUN-1"), owner);
    assert.deepStrictEqual(detail.issue.createdBy, arthurActor);
  }).pipe(Effect.provide(layer)),
);
