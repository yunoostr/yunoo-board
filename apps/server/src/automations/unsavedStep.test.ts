// A step that did its work and could not save it: the real engine on a database that refuses its
// writes, for one table or for all of them, until it is repaired.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type AutomationGraph,
  type AutomationInboxItem,
  AutomationStorageError,
  IssueOperationError,
} from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import { runMigrations } from "../persistence/Migrations.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { makeStorageHealth, StorageHealth } from "../workflows/storageWait.ts";
import { step, wait, type WorkflowDefinition, workflow } from "../workflows/workflow.ts";
import * as WorkflowEngine from "../workflows/WorkflowEngine.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as WorkflowStore from "../workflows/WorkflowStore.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { automationDefinition } from "./automationWorkflow.ts";
import { fakeTracker, issueOf, pullRequestOf } from "./testing/fakeTracker.ts";
import { launch, triedRun } from "./testing/launch.ts";
import { noTasks } from "./testing/noTasks.ts";

const text = (value: string) => [{ text: value }];

/** When the database stops taking writes: with the write a step made, or once its result is stored. */
type Moment = "written" | "stored";

const harness = Effect.fnUntraced(function* (
  children: ReadonlyArray<WorkflowDefinition<Schema.Json>> = [],
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-unsaved-" });
  const database = NodeSqliteClient.layer({ filename: path.join(directory, "state.sqlite") });
  yield* Effect.provide(runMigrations(), database);
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-26T09:00:00Z")));
  const storage = Layer.mergeAll(Automations.layer, AutomationInbox.layer).pipe(
    Layer.provideMerge(SecureRandom.layerWebCrypto),
    Layer.provideMerge(ServerSettings.layerTest({ automationsEnabled: true })),
    Layer.provideMerge(database),
  );

  const tracker = fakeTracker();
  const issue = issueOf({ key: "52", createdAt: "2026-12-20T09:00:00Z" });
  const pullRequest = pullRequestOf({ number: 7, createdAt: "2026-12-20T08:00:00Z" });
  tracker.issues.push(issue);
  tracker.pullRequests.push(pullRequest);

  /** Every write a service or a bot's launch got, by what it was. */
  const sent: Array<string> = [];
  /** Run once, as the first write of the step under test is done. */
  const once: { done: Effect.Effect<void> } = { done: Effect.void };
  const written = (what: string) =>
    Effect.suspend(() => {
      sent.push(what);
      const done = once.done;
      once.done = Effect.void;
      return done;
    });
  /** The issue is not found the next `times` this is asked of it, and `done` is run then. */
  const unfound = { what: "read" as "read" | "comment", times: 0, done: Effect.void };
  const looked: Array<"missing" | "found"> = [];
  const look = (what: "read" | "comment") =>
    Effect.suspend(() => {
      if (unfound.what !== what || unfound.times === 0) {
        looked.push("found");
        return Effect.void;
      }
      unfound.times -= 1;
      looked.push("missing");
      const cause = new IssueOperationError({
        operation: "detail",
        detail: "no",
        reason: "not-found",
      });
      return Effect.andThen(
        unfound.done,
        Effect.fail(new WorkflowForgeError({ reason: "Could not find it", cause })),
      );
    });
  const { issues, pullRequests } = tracker.service;
  const forge = WorkflowForge.of({
    ...tracker.service,
    issues: {
      ...issues,
      read: (...input) => Effect.andThen(look("read"), issues.read(...input)),
      comment: (...input) =>
        look("comment").pipe(
          Effect.andThen(issues.comment(...input)),
          Effect.tap(() => written("comment")),
        ),
      setState: (...input) => Effect.tap(issues.setState(...input), () => written("setState")),
      update: (...input) => Effect.tap(issues.update(...input), () => written("update")),
      create: (...input) => Effect.tap(issues.create(...input), () => written("create")),
    },
    pullRequests: {
      ...pullRequests,
      comment: (...input) => Effect.tap(pullRequests.comment(...input), () => written("comment")),
      label: (...input) => Effect.tap(pullRequests.label(...input), () => written("label")),
      act: (...input) =>
        Effect.tap(pullRequests.act(...input), () => {
          tracker.pullRequests[0] = { ...pullRequest, state: "merged" };
          return written("merge");
        }),
    },
  });
  /** Run once, as the result of the step "work" is stored, before the engine's journal has it. */
  const stored: { done: Effect.Effect<void> } = { done: Effect.void };
  /** Run once, as a signal to a wait is stored, before the engine hears of it. */
  const signalled: { done: Effect.Effect<void> } = { done: Effect.void };
  const store = Layer.effect(
    WorkflowStore.WorkflowStore,
    Effect.map(WorkflowStore.WorkflowStore, (kept) =>
      WorkflowStore.WorkflowStore.of({
        ...kept,
        waitSignalled: (...input) =>
          Effect.tap(kept.waitSignalled(...input), () =>
            Effect.suspend(() => {
              const done = signalled.done;
              signalled.done = Effect.void;
              return done;
            }),
          ),
        stepResult: (runId, name, result) =>
          Effect.andThen(
            kept.stepResult(runId, name, result),
            Effect.suspend(() => {
              if (name !== "work") return Effect.void;
              const done = stored.done;
              stored.done = Effect.void;
              return done;
            }),
          ),
      }),
    ),
  ).pipe(Layer.provide(WorkflowStore.layer));
  /** What the server logged, but for what it says of each start. */
  const logged: Array<string> = [];
  const logs = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      if (logLevel !== "Debug" && logLevel !== "Trace") {
        logged.push(`${logLevel} ${[message].flat().map(String).join(" ")}`);
      }
    }),
  ]);
  const threads = new Set<string>();
  const agents = Layer.succeed(
    WorkflowAgents,
    WorkflowAgents.of({
      // As the real one: a start under a key it has already gives the thread of that key.
      start: ({ key }) =>
        Effect.suspend(() => {
          const isNew = !threads.has(key);
          threads.add(key);
          return isNew ? written("thread") : Effect.void;
        }).pipe(Effect.as({ threadId: `thread ${key}`, turnId: "turn" })),
      result: () =>
        Effect.succeed({ ending: "completed" as const, detail: "", reply: "", output: {} }),
      uses: () => Effect.succeed({ used: [], unused: [] }),
      asked: () => Effect.succeed({ waitedMs: 0, waitingSince: null }),
      interrupt: () => Effect.succeed("stopped" as const),
    }),
  );

  /** The server stops for good as this change of the inbox is being stored, or just after. */
  const stops: { at: `${"during" | "after"} ${"runFailed" | "runGoesOn"}` | null } = { at: null };
  const reached = { stop: false };
  /** The disk is full from the moment what a run leaves open is to be closed. */
  const full = { closing: false };
  const stopAt = (moment: NonNullable<typeof stops.at>) =>
    Effect.suspend(() => {
      if (stops.at !== moment) return Effect.void;
      reached.stop = true;
      return Effect.never;
    });
  const stoppable = <E>(
    what: "runFailed" | "runGoesOn",
    change: Effect.Effect<Effect.Effect<void>, E>,
  ) =>
    change.pipe(
      Effect.tap(() => stopAt(`during ${what}`)),
      Effect.map((said) => Effect.andThen(said, stopAt(`after ${what}`))),
    );

  const boot = <A, E>(
    use: Effect.Effect<
      A,
      E,
      | Workflows.Workflows
      | AutomationRuns.AutomationRuns
      | Automations.Automations
      | AutomationInbox.AutomationInbox
      | SqlClient.SqlClient
      | Scope.Scope
    >,
  ) =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const inbox = yield* AutomationInbox.AutomationInbox;
      const definitions = [
        ...(yield* automations.runnable).flatMap((version) =>
          "graph" in version
            ? [
                automationDefinition({
                  ...version,
                  inbox: {
                    ...inbox,
                    runFailed: (...input) => stoppable("runFailed", inbox.runFailed(...input)),
                    runGoesOn: (...input) => stoppable("runGoesOn", inbox.runGoesOn(...input)),
                    closeRequests: (...input) =>
                      Effect.suspend(() =>
                        full.closing ? Effect.fail(diskFull) : inbox.closeRequests(...input),
                      ),
                  },
                  tasks: noTasks,
                  workflowOf: (name) => children.find((each) => each.name === name),
                }),
              ]
            : [],
        ),
        ...children,
      ];
      const server = AutomationRuns.layer.pipe(
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provide(Digest.layerWebCrypto),
        Layer.provide(Layer.succeed(WorkflowForge, forge)),
        Layer.provideMerge(
          WorkflowEngine.layer(definitions, store).pipe(
            Layer.provide(agents),
            Layer.provide(Layer.succeed(WorkflowForge, forge)),
            Layer.provide(NodeCrypto.layer),
          ),
        ),
        Layer.provide(
          Layer.mock(WorkflowDefinitions)({
            health: Effect.succeed({ stopped: false, aside: new Map(), unread: false }),
          }),
        ),
        Layer.provideMerge(Layer.succeed(StorageHealth, makeStorageHealth())),
        Layer.provideMerge(logs),
        Layer.provideMerge(
          Layer.succeedContext(
            yield* Effect.context<
              | Automations.Automations
              | AutomationInbox.AutomationInbox
              | SqlClient.SqlClient
              | ServerSettings.ServerSettingsService
              | SecureRandom.SecureRandom
            >(),
          ),
        ),
      );
      return yield* Effect.provide(use, server);
    }).pipe(
      Effect.scoped,
      Effect.provide(storage),
      Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
    );
  return {
    boot,
    storage,
    tracker,
    sent,
    once,
    unfound,
    looked,
    stored,
    signalled,
    issue,
    pullRequest,
    stops,
    reached,
    full,
    logged,
  };
});

const diskFull = new AutomationStorageError({
  operation: "write",
  cause: Object.assign(new Error("full"), { errcode: 13 }),
});
/** The database takes no write until `repaired`. */
const breaks = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.orDie(sql.unsafe("PRAGMA query_only = ON")),
);
/** One table refuses a change for good: no wait helps. */
const refuses = (table: string, change: "INSERT" | "UPDATE", when = "") =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.orDie(
      sql.unsafe(
        `CREATE TRIGGER refused BEFORE ${change} ON ${table} ${when}
         BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      ),
    ),
  );
const repaired = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe("PRAGMA query_only = OFF");
  yield* sql.unsafe("DROP TRIGGER IF EXISTS refused");
}).pipe(Effect.orDie);

type Step = AutomationGraph["steps"][number];
type Given = { readonly issue: string; readonly pullRequest: string };
interface Case {
  readonly name: string;
  readonly step: (given: Given) => Step;
  readonly sent: string;
}
const onIssue = (action: string, more: object) => (given: Given) =>
  ({
    id: "work",
    title: "",
    type: "issue",
    action,
    project: "project-1",
    issue: text(given.issue),
    ...more,
  }) as Step;
const onPull = (action: string, more: object) => (given: Given) =>
  ({
    id: "work",
    title: "",
    type: "pullRequest",
    action,
    project: "project-1",
    pullRequest: text(given.pullRequest),
    ...more,
  }) as Step;

const cases: ReadonlyArray<Case> = [
  {
    name: "create",
    step: () => ({
      id: "work",
      title: "",
      type: "issue",
      action: "create",
      project: "project-1",
      issueTitle: text("New"),
      body: text("Body"),
    }),
    sent: "create",
  },
  { name: "comment", step: onIssue("comment", { body: text("Hello") }), sent: "comment" },
  { name: "move", step: onIssue("setState", { state: "Todo" }), sent: "setState" },
  { name: "priority", step: onIssue("setPriority", { priority: "high" }), sent: "update" },
  { name: "labels", step: onIssue("replaceLabels", { labels: ["bug"] }), sent: "update" },
  {
    name: "assignee",
    step: onIssue("replaceAssignees", { assignee: text("yunoo") }),
    sent: "update",
  },
  { name: "merge", step: onPull("merge", {}), sent: "merge" },
  { name: "PR comment", step: onPull("comment", { body: text("Hello") }), sent: "comment" },
  { name: "PR label", step: onPull("label", { labels: ["bug"] }), sent: "label" },
  {
    name: "bot",
    step: () => ({ id: "work", title: "", type: "bot", bot: "hugo", brief: text("Look") }) as Step,
    sent: "thread",
  },
];

const said = (items: ReadonlyArray<AutomationInboxItem>) =>
  items.flatMap((item) =>
    item.kind === "runFailed"
      ? [`failed ${item.step} ${item.doneAt === null ? "open" : "closed"}`]
      : item.kind === "message"
        ? [item.text]
        : [],
  );
const itemsNow = Effect.flatMap(AutomationInbox.AutomationInbox, (inbox) =>
  inbox.list.pipe(
    Stream.take(1),
    Stream.runCollect,
    Effect.map((lists) => lists[0]!.items),
  ),
);

const published = (graph: AutomationGraph) =>
  Effect.gen(function* () {
    const automations = yield* Automations.Automations;
    const created = yield* automations.create({ name: "Test", graph });
    yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
    yield* automations.setEnabled({ id: created.id, enabled: true });
    return created.id;
  });
const stopReached = (reached: { readonly stop: boolean }) =>
  Effect.repeat(Effect.sleep("1 second"), { until: () => reached.stop });
const ends = (runId: string) =>
  Effect.gen(function* () {
    const workflows = yield* Workflows.Workflows;
    const ended = yield* workflows
      .waitFor(runId, (run) => run.endedAt !== null)
      .pipe(Effect.timeoutOption("3 hours"));
    return Option.getOrUndefined(Option.map(ended, (run) => run.status));
  });
const answers = (approve: boolean) =>
  Effect.gen(function* () {
    const runs = yield* AutomationRuns.AutomationRuns;
    const approval = (yield* itemsNow).find((item) => item.kind === "approval");
    return yield* runs.answer({ id: approval!.id, approve }, { label: "test", sessionId: "s" });
  });
const after: Step = { id: "after", title: "", type: "notify", message: text("after") };
const inARow = (...steps: ReadonlyArray<Step>): AutomationGraph => ({
  trigger: { type: "manual" },
  steps,
  links: steps.map((each, index) => {
    const from = steps[index - 1];
    return {
      from: from?.id ?? "trigger",
      to: each.id,
      ...(from?.type === "approval" ? { branch: "yes" as const } : {}),
    };
  }),
});
const approval = (more: object = {}): Step =>
  ({ id: "ok", title: "", type: "approval", question: text("Go on?"), ...more }) as Step;
const comment = (issue: string) =>
  onIssue("comment", { body: text("Hello") })({ issue, pullRequest: "" });
const commentThenWait = (issue: string) =>
  inARow(comment(issue), {
    id: "rest",
    title: "",
    type: "wait",
    duration: { amount: 2, unit: "days" },
  });
const DOWN =
  "Warn The database takes no writes: runs keep what they did, and store it once it does";
const BACK = "Info The database takes writes again: runs go on";

for (const moment of ["written", "stored"] as const satisfies ReadonlyArray<Moment>) {
  for (const restarts of [false, true]) {
    it.effect.each(cases)(
      `the database down once the work is ${moment}${restarts ? ", and a restart" : ""}: $name is done once`,
      (each) =>
        Effect.gen(function* () {
          const { boot, storage, sent, once, stored, issue, pullRequest } = yield* harness();
          const work = each.step({ issue: issue.url, pullRequest: pullRequest.url });
          const needsYes = each.name === "merge";
          const id = yield* published(inARow(...(needsYes ? [approval()] : []), work, after)).pipe(
            Effect.provide(storage),
          );
          const { runId, ended } = yield* boot(
            Effect.gen(function* () {
              const workflows = yield* Workflows.Workflows;
              const context = yield* Effect.context<SqlClient.SqlClient>();
              (moment === "written" ? once : stored).done = Effect.provideContext(breaks, context);
              const { runId } = yield* launch({ id });
              if (needsYes) {
                yield* workflows.waitFor(runId, (run) => run.status === "waiting");
                yield* Effect.sleep("5 seconds");
                yield* answers(true);
              }
              yield* Effect.sleep("2 minutes");
              assert.lengthOf(sent, 1);
              assert.strictEqual((yield* workflows.get(runId)).run.endedAt, null);
              yield* repaired;
              return { runId, ended: restarts ? undefined : yield* ends(runId) };
            }),
          );
          const now = yield* boot(Effect.all([ends(runId), itemsNow]));
          assert.strictEqual(restarts ? now[0] : ended, "completed");
          // It goes on by itself, so its owner hears of nothing but what the run says.
          assert.deepStrictEqual(said(now[1]), ["after"]);
          // No service tells a priority back: what the stop left unsaved is written again.
          const twice = restarts && moment === "written" && each.name === "priority";
          assert.deepStrictEqual(sent, twice ? [each.sent, each.sent] : [each.sent]);
        }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
    );
  }
}

it.effect.each(
  (["read", "comment"] as const).flatMap((missing) =>
    (["as it is not found", "before the second look", "as the second look wrote"] as const).flatMap(
      (moment) => [false, true].map((restarts) => ({ missing, moment, restarts })),
    ),
  ),
)(
  "an issue not found at first ($missing), the database down $moment, is written on once; restarts: $restarts",
  ({ missing, moment, restarts }) =>
    Effect.gen(function* () {
      const { boot, storage, sent, once, unfound, looked, issue } = yield* harness();
      const id = yield* published(inARow(comment(issue.url), after)).pipe(Effect.provide(storage));
      let during: ReadonlyArray<string> = [];
      const { runId, ended } = yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const runs = yield* AutomationRuns.AutomationRuns;
          const context = yield* Effect.context<SqlClient.SqlClient | Scope.Scope>();
          const run = yield* triedRun({ id });
          const down = Effect.provideContext(breaks, context);
          if (moment === "as the second look wrote") once.done = down;
          else if (moment === "as it is not found") unfound.done = down;
          else {
            unfound.done = Effect.sleep("5 seconds").pipe(
              Effect.andThen(down),
              Effect.forkScoped,
              Effect.provideContext(context),
              Effect.asVoid,
            );
          }
          Object.assign(unfound, { what: missing, times: 1 });
          looked.length = 0;
          const { runId } = yield* runs.runNow(run, "test");
          yield* Effect.sleep("2 minutes");
          const hasWritten = moment === "as the second look wrote";
          assert.strictEqual(looked.at(-1), hasWritten ? "found" : "missing");
          during = [...looked];
          assert.deepStrictEqual(sent, hasWritten ? ["comment"] : []);
          assert.strictEqual((yield* workflows.get(runId)).run.endedAt, null);
          yield* repaired;
          return { runId, ended: restarts ? undefined : yield* ends(runId) };
        }),
      );
      const now = yield* boot(Effect.all([ends(runId), itemsNow]));
      assert.strictEqual(restarts ? now[0] : ended, "completed");
      assert.deepStrictEqual(said(now[1]), ["after"]);
      assert.deepStrictEqual(sent, ["comment"]);
      assert.lengthOf(
        looked.filter((each) => each === "missing"),
        1,
      );
      // What it had found or written is saved as it was, and not looked for again.
      if (moment === "as the second look wrote" && !restarts) {
        assert.deepStrictEqual(looked, during);
      }
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("an outage of hours is said once as it starts and once as it ends", () =>
  Effect.gen(function* () {
    const { boot, storage, sent, once, issue, logged } = yield* harness();
    const id = yield* published(inARow(comment(issue.url), after)).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const context = yield* Effect.context<SqlClient.SqlClient>();
        yield* Effect.sleep("1 minute");
        logged.length = 0;
        once.done = Effect.provideContext(breaks, context);
        const { runId } = yield* launch({ id });
        yield* Effect.sleep("3 hours");
        assert.deepStrictEqual(
          logged.map((line) => line.slice(0, DOWN.length)),
          [DOWN],
        );
        yield* repaired;
        assert.strictEqual(yield* ends(runId), "completed");
        yield* Effect.sleep("5 minutes");
        assert.deepStrictEqual(
          logged.map((line) => (line.startsWith(BACK) ? BACK : line)),
          [DOWN, BACK],
        );
        assert.deepStrictEqual(sent, ["comment"]);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a server stops at once during an outage, and its runs go on after it", () =>
  Effect.gen(function* () {
    const { boot, storage, sent, once, issue } = yield* harness();
    const id = yield* published(inARow(comment(issue.url), after)).pipe(Effect.provide(storage));
    const { runId, stoppedAt } = yield* boot(
      Effect.gen(function* () {
        const context = yield* Effect.context<SqlClient.SqlClient>();
        once.done = Effect.provideContext(breaks, context);
        const { runId } = yield* launch({ id });
        yield* Effect.sleep("2 minutes");
        assert.deepStrictEqual(sent, ["comment"]);
        return { runId, stoppedAt: yield* Clock.currentTimeMillis };
      }),
    );
    assert.isBelow((yield* Clock.currentTimeMillis) - stoppedAt, 5_000);
    // A new connection takes writes again.
    assert.strictEqual(yield* boot(ends(runId)), "completed");
    assert.deepStrictEqual(sent, ["comment"]);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("many runs waiting for the database each end once it is back, their work done once", () =>
  Effect.gen(function* () {
    const count = 15;
    const { boot, storage, sent, once, issue } = yield* harness();
    const id = yield* published({
      ...inARow(comment(issue.url), after),
      whileRunning: "parallel",
    }).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const context = yield* Effect.context<SqlClient.SqlClient>();
        // Each has written, and none has stored it, when the database goes down.
        const together: Effect.Effect<void> = Effect.suspend(() => {
          once.done = together;
          return Effect.sleep("1 second").pipe(
            Effect.repeat({ until: () => sent.length === count }),
            Effect.andThen(Effect.provideContext(breaks, context)),
          );
        });
        once.done = together;
        const runs = yield* Effect.forEach(Array.from({ length: count }), () => launch({ id }));
        yield* Effect.sleep("10 minutes");
        for (const { runId } of runs) {
          assert.strictEqual((yield* workflows.get(runId)).run.endedAt, null);
        }
        yield* repaired;
        for (const { runId } of runs) assert.strictEqual(yield* ends(runId), "completed");
        assert.lengthOf(sent, count);
        assert.lengthOf(said(yield* itemsNow), count);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a result that can never be stored pauses the run and tells its owner", () =>
  Effect.gen(function* () {
    const { boot, storage, sent, issue } = yield* harness();
    const id = yield* published(inARow(comment(issue.url), after)).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        yield* refuses(
          "workflow_steps",
          "UPDATE",
          "WHEN NEW.name = 'work' AND NEW.status = 'completed'",
        );
        const { runId } = yield* launch({ id });
        yield* Effect.sleep("1 minute");
        assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");
        yield* Effect.sleep("3 hours");
        assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
        yield* repaired;
        yield* workflows.resume(runId);
        assert.strictEqual(yield* ends(runId), "completed");
        assert.deepStrictEqual(sent, ["comment"]);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a run that waits for the database is stopped once that is stored, and not before", () =>
  Effect.gen(function* () {
    const { boot, storage, once, issue } = yield* harness();
    const id = yield* published(inARow(comment(issue.url), after)).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const context = yield* Effect.context<SqlClient.SqlClient>();
        once.done = Effect.provideContext(breaks, context);
        const { runId } = yield* launch({ id });
        yield* Effect.sleep("2 minutes");
        const refused = yield* Effect.flip(workflows.cancel(runId, "Enough."));
        assert.strictEqual(refused._tag, "WorkflowInputError");
        assert.strictEqual((yield* workflows.get(runId)).run.endedAt, null);
        yield* repaired;
        assert.isTrue(yield* workflows.cancel(runId, "Enough."));
        yield* Effect.sleep("5 minutes");
        assert.strictEqual((yield* workflows.get(runId)).run.status, "cancelled");
        assert.deepStrictEqual(said(yield* itemsNow), []);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["approve", "refuse"] as const)(
  "an approval keeps its time to be answered through an outage: %s at its end",
  (onTimeout) =>
    Effect.gen(function* () {
      const { boot, storage, sent, issue } = yield* harness();
      const asks = approval({ timeout: { amount: 1, unit: "hours" }, onTimeout });
      const id = yield* published(inARow(asks, comment(issue.url))).pipe(Effect.provide(storage));
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const { runId } = yield* launch({ id });
          yield* workflows.waitFor(runId, (run) => run.status === "waiting");
          yield* Effect.sleep("30 minutes");
          yield* breaks;
          yield* Effect.sleep("3 hours");
          assert.isTrue(Exit.isFailure(yield* Effect.exit(answers(false))));
          yield* repaired;
          yield* Effect.sleep("20 minutes");
          assert.strictEqual((yield* workflows.get(runId)).run.status, "waiting");
          yield* Effect.sleep("15 minutes");
          assert.strictEqual(yield* ends(runId), "completed");
          assert.lengthOf(sent, onTimeout === "approve" ? 1 : 0);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each([
  { onTimeout: "approve", stops: "as the outage ends", asked: 30, down: 180, off: 0 },
  { onTimeout: "refuse", stops: "as the outage ends", asked: 30, down: 180, off: 0 },
  { onTimeout: "approve", stops: "in the outage, for hours", asked: 30, down: 10, off: 170 },
  // Still to come as the server is back, the deadline has the outage to give back all the same.
  { onTimeout: "approve", stops: "before its deadline", asked: 10, down: 45, off: 0 },
] as const)(
  "an approval keeps its time through a restart: $onTimeout at its end, stopped $stops",
  ({ onTimeout, asked, down, off }) =>
    Effect.gen(function* () {
      const { boot, storage, sent, issue } = yield* harness();
      const asks = approval({ timeout: { amount: 1, unit: "hours" }, onTimeout });
      const id = yield* published(inARow(asks, comment(issue.url))).pipe(Effect.provide(storage));
      const runId = yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const { runId } = yield* launch({ id });
          yield* workflows.waitFor(runId, (run) => run.status === "waiting");
          yield* Effect.sleep(`${asked} minutes`);
          yield* breaks;
          yield* Effect.sleep(`${down} minutes`);
          return runId;
        }),
      );
      yield* TestClock.adjust(`${off} minutes`);
      // A new connection takes writes again.
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          yield* Effect.sleep(`${55 - asked} minutes`);
          assert.strictEqual((yield* workflows.get(runId)).run.status, "waiting");
          assert.lengthOf(sent, 0);
          yield* Effect.sleep("7 minutes");
          assert.strictEqual(yield* ends(runId), "completed");
          assert.lengthOf(sent, onTimeout === "approve" ? 1 : 0);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a question of a workflow of a project keeps its time through a restart too", () =>
  Effect.gen(function* () {
    const child = workflow(
      "child",
      { version: 1, payload: Schema.Json },
      Effect.fn(function* () {
        yield* wait("answer", { returns: Schema.Null, timeout: "1 hour" });
      }),
    );
    const { boot } = yield* harness([child as WorkflowDefinition<Schema.Json>]);
    const runId = yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* workflows.start("child", null, { idempotencyKey: "one" });
        yield* workflows.waitFor(runId, (run) => run.status === "waiting");
        yield* Effect.sleep("30 minutes");
        yield* breaks;
        yield* Effect.sleep("3 hours");
        return runId;
      }),
    );
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        yield* Effect.sleep("25 minutes");
        assert.strictEqual((yield* workflows.get(runId)).run.status, "waiting");
        yield* Effect.sleep("7 minutes");
        assert.strictEqual(yield* ends(runId), "completed");
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a workflow of a project waits for the database too, and its waits keep their time", () =>
  Effect.gen(function* () {
    let done = 0;
    let context: Context.Context<SqlClient.SqlClient> | undefined;
    const child = workflow(
      "child",
      { version: 1, payload: Schema.Json },
      Effect.fn(function* () {
        yield* step(
          "work",
          { returns: Schema.Null },
          Effect.suspend(() => {
            done++;
            return context === undefined
              ? Effect.succeed(null)
              : Effect.as(Effect.provideContext(breaks, context), null);
          }),
        );
        yield* wait("answer", { returns: Schema.Null, timeout: "1 hour" });
      }),
    );
    const { boot } = yield* harness([child as WorkflowDefinition<Schema.Json>]);
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        context = yield* Effect.context<SqlClient.SqlClient>();
        const { runId } = yield* workflows.start("child", null, { idempotencyKey: "one" });
        yield* Effect.sleep("2 hours");
        yield* repaired;
        yield* workflows.waitFor(runId, (run) => run.status === "waiting");
        yield* Effect.sleep("30 minutes");
        yield* breaks;
        yield* Effect.sleep("2 hours");
        yield* repaired;
        yield* Effect.sleep("20 minutes");
        assert.strictEqual((yield* workflows.get(runId)).run.status, "waiting");
        yield* Effect.sleep("15 minutes");
        assert.strictEqual(yield* ends(runId), "completed");
        assert.strictEqual(done, 1);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a stop the disk fills up during is undone whole, and made once there is room", () =>
  Effect.gen(function* () {
    const { boot, storage, tracker, issue, full } = yield* harness();
    tracker.can.comment = false;
    const id = yield* published(commentThenWait(issue.url)).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* launch({ id });
        yield* waitsForOwner(runId);
        full.closing = true;
        assert.strictEqual(
          (yield* Effect.flip(workflows.cancel(runId)))._tag,
          "WorkflowInputError",
        );
        assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");
        assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
        full.closing = false;
        assert.isTrue(yield* workflows.cancel(runId));
        assert.strictEqual((yield* workflows.get(runId)).run.status, "cancelled");
        assert.deepStrictEqual(said(yield* itemsNow), ["failed work closed"]);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const waitsForOwner = (runId: string) =>
  Effect.flatMap(Workflows.Workflows, (workflows) =>
    workflows.waitFor(runId, (run) => run.status === "paused" && run.resumesAt === null),
  );

it.effect.each(["during runGoesOn", "after runGoesOn"] as const)(
  "a run whose server stops %s waits for its owner again, its message open",
  (at) =>
    Effect.gen(function* () {
      const { boot, storage, tracker, issue, stops, reached } = yield* harness();
      tracker.can.comment = false;
      const id = yield* published(commentThenWait(issue.url)).pipe(Effect.provide(storage));
      const runId = yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const { runId } = yield* launch({ id });
          yield* waitsForOwner(runId);
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
          stops.at = at;
          const resuming = yield* Effect.forkScoped(workflows.resume(runId));
          yield* stopReached(reached);
          yield* Fiber.interrupt(resuming);
          return runId;
        }),
      );
      stops.at = null;
      yield* boot(
        Effect.gen(function* () {
          yield* waitsForOwner(runId);
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["during runFailed", "after runFailed"] as const)(
  "a run whose server stops %s has a message open only while it waits for its owner",
  (at) =>
    Effect.gen(function* () {
      const { boot, storage, tracker, issue, stops, reached } = yield* harness();
      tracker.can.comment = false;
      const id = yield* published(commentThenWait(issue.url)).pipe(Effect.provide(storage));
      const runId = yield* boot(
        Effect.gen(function* () {
          stops.at = at;
          const { runId } = yield* launch({ id });
          yield* stopReached(reached);
          return runId;
        }),
      );
      stops.at = null;
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          yield* Effect.sleep("1 minute");
          yield* waitsForOwner(runId);
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
          tracker.can.comment = true;
          yield* workflows.resume(runId);
          yield* workflows.waitFor(runId, (run) => run.status === "waiting");
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work closed"]);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each([
  // What the stop left unsaved is done again: here, one read.
  { stop: "while its pause is stored", at: "during runFailed", looks: 3 },
  { stop: "once its pause is stored", at: "after runFailed", looks: 2 },
  { stop: "with its failure stored and no pause", at: null, looks: 2 },
] as const)(
  "a run on a missing issue whose server stops $stop waits for its owner, told once",
  ({ at, looks }) =>
    Effect.gen(function* () {
      const { boot, storage, issue, stops, reached, unfound, looked } = yield* harness();
      const id = yield* published(commentThenWait(issue.url)).pipe(Effect.provide(storage));
      const runId = yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const run = yield* triedRun({ id });
          Object.assign(unfound, { what: "read", times: 99 });
          looked.length = 0;
          stops.at = at;
          const { runId } = yield* runs.runNow(run, "test");
          if (at === null) {
            yield* waitsForOwner(runId);
            // Its journal has the failure too.
            yield* Effect.sleep("5 seconds");
          } else yield* stopReached(reached);
          return runId;
        }),
      );
      assert.deepStrictEqual(looked, ["missing", "missing"]);
      stops.at = null;
      if (at === null) {
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`UPDATE workflow_runs SET status = 'running', detail = NULL, held = 0, pauses = 0`;
          yield* sql`DELETE FROM automation_inbox`;
        }).pipe(Effect.provide(storage));
      }
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          yield* Effect.sleep("3 hours");
          const { run, steps } = yield* workflows.get(runId);
          assert.deepInclude(run, { status: "paused", pauses: 1, resumesAt: null });
          assert.deepInclude(steps.at(-1)?.failure, { code: "missingItem" });
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
          assert.lengthOf(looked, looks);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["done", "again", "stop"] as const)(
  "what the owner says of a doubtful write is stored with what follows, or not at all: %s",
  (choice) =>
    Effect.gen(function* () {
      const { boot, storage, tracker, sent, issue } = yield* harness();
      const id = yield* published(commentThenWait(issue.url)).pipe(Effect.provide(storage));
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          tracker.cut.afterNextWrite = true;
          const { runId } = yield* launch({ id });
          yield* workflows.waitFor(runId, (run) => run.status === "paused");
          // The service rewrote the text: nothing says for sure whose it is.
          const [first] = tracker.issueComments.get(issue.url)!;
          tracker.issueComments.set(issue.url, [{ ...first!, body: "Rewritten" }]);
          const { updatedAt: pausedAt } = yield* waitsForOwner(runId);
          const says = Effect.suspend(() =>
            choice === "stop"
              ? workflows.cancel(runId, undefined, { pausedAt })
              : workflows.resume(runId, { pausedAt, isStepDone: choice === "done" }),
          );
          yield* breaks;
          assert.strictEqual((yield* Effect.flip(says))._tag, "WorkflowInputError");
          yield* Effect.sleep("1 minute");
          yield* repaired;
          yield* Effect.sleep("1 minute");
          const { run } = yield* workflows.get(runId);
          assert.deepInclude(run, { status: "paused", resumesAt: null, updatedAt: pausedAt });
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
          assert.isTrue(yield* says);
          yield* Effect.sleep("1 minute");
          assert.strictEqual(
            (yield* workflows.get(runId)).run.status,
            choice === "stop" ? "cancelled" : "waiting",
          );
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work closed"]);
          assert.lengthOf(tracker.issueComments.get(issue.url)!, choice === "again" ? 2 : 1);
          assert.isAtMost(sent.length, 2);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "an inbox that alone refuses a message pauses the run, and tells it once it takes it",
  () =>
    Effect.gen(function* () {
      const { boot, storage, tracker, issue } = yield* harness();
      tracker.can.comment = false;
      const id = yield* published(commentThenWait(issue.url)).pipe(Effect.provide(storage));
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          yield* refuses("automation_inbox", "INSERT");
          const { runId } = yield* launch({ id });
          yield* waitsForOwner(runId);
          yield* Effect.sleep("5 minutes");
          assert.deepStrictEqual(said(yield* itemsNow), []);
          yield* repaired;
          yield* Effect.sleep("1 minute");
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
          assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");
          // Stopped all the same, and its message goes once it can.
          yield* refuses("automation_inbox", "UPDATE");
          assert.isTrue(yield* workflows.cancel(runId));
          yield* Effect.sleep("1 minute");
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work open"]);
          yield* repaired;
          yield* Effect.sleep("10 minutes");
          assert.deepStrictEqual(said(yield* itemsNow), ["failed work closed"]);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const TODO = "Todo";
const watched: ReadonlyArray<{
  readonly name: string;
  readonly trigger: NonNullable<AutomationGraph["trigger"]>;
  readonly step: (issue: string) => Step;
}> = [
  {
    name: "create",
    trigger: { type: "issueOpened", project: "project-1" },
    step: () => cases[0]!.step({ issue: "", pullRequest: "" }),
  },
  { name: "comment", trigger: { type: "issueOpened", project: "project-1" }, step: comment },
  {
    name: "setState",
    trigger: { type: "issueChanged", project: "project-1", change: "state", to: TODO },
    step: (issue) => onIssue("setState", { state: TODO })({ issue, pullRequest: "" }),
  },
];
it.effect.each(
  watched.flatMap((each) =>
    (["at once", "minutes later", "after an outage"] as const).map((answer) => ({
      ...each,
      answer,
    })),
  ),
)(
  "a run stopped while its $name is being written, answered $answer, starts no other",
  ({ name, trigger, step: work, answer }) =>
    Effect.gen(function* () {
      const { boot, storage, tracker, sent, once, issue } = yield* harness();
      const about = issueOf({ key: "60", createdAt: "2026-12-20T09:30:00Z" });
      if (trigger.type === "issueChanged") tracker.issues.push(about);
      yield* published({ ...inARow(work(issue.url), after), trigger }).pipe(
        Effect.provide(storage),
      );
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const sql = yield* SqlClient.SqlClient;
          const context = yield* Effect.context<SqlClient.SqlClient | Scope.Scope>();
          const open = sql<{ readonly id: string }>`
            SELECT run_id AS "id" FROM workflow_runs WHERE ended_at IS NULL
          `.pipe(Effect.orDie);
          const stop = Effect.gen(function* () {
            const [run] = yield* open;
            return yield* workflows.cancel(run!.id, "Enough.");
          });
          once.done =
            answer === "after an outage"
              ? Effect.provideContext(breaks, context)
              : Effect.andThen(
                  Effect.forkScoped(stop),
                  Effect.sleep(answer === "at once" ? "2 seconds" : "3 minutes"),
                ).pipe(Effect.provideContext(context));
          yield* Effect.sleep("2 minutes");
          const at = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { seconds: 5 }));
          if (trigger.type === "issueChanged") {
            tracker.issues[tracker.issues.indexOf(about)] = {
              ...about,
              state: { name: TODO, category: "open" },
              updatedAt: at,
            };
          } else tracker.issues.push(issueOf({ key: "60", createdAt: at, title: "Report" }));
          if (answer === "after an outage") {
            yield* Effect.sleep("4 minutes");
            assert.strictEqual((yield* Effect.flip(stop))._tag, "WorkflowInputError");
            yield* repaired;
            assert.isTrue(yield* stop);
          }
          yield* Effect.sleep("15 minutes");
          assert.deepStrictEqual(sent, [name]);
          const runs = yield* sql<{ readonly status: string }>`SELECT status FROM workflow_runs`;
          assert.deepStrictEqual(
            runs.map(({ status }) => status),
            ["cancelled"],
          );
          const notes = yield* sql<{ readonly kind: string }>`SELECT kind FROM automation_intents`;
          assert.deepStrictEqual(
            notes.map(({ kind }) => kind),
            name === "create" ? ["issueCreate"] : [],
          );
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const NOT_SAVED = "Yunoo could not save this, so nothing changed. Try again in a moment.";
it.effect.each(["automations.answer", "workflows.answer"] as const)(
  "%s during an outage says nothing changed, and counts once the database is back",
  (way) =>
    Effect.gen(function* () {
      const { boot, storage, sent, issue, logged } = yield* harness();
      const id = yield* published(inARow(approval(), comment(issue.url))).pipe(
        Effect.provide(storage),
      );
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const sql = yield* SqlClient.SqlClient;
          const { runId } = yield* launch({ id });
          yield* workflows.waitFor(runId, (run) => run.status === "waiting");
          yield* Effect.sleep("1 minute");
          const [question] = (yield* workflows.get(runId)).questions;
          const answer =
            way === "automations.answer"
              ? Effect.mapError(answers(true), (error) =>
                  "problem" in error ? error.problem : error._tag,
                )
              : Effect.mapError(
                  workflows.answer(runId, question!.name, { choice: "approve" }),
                  ({ message }) => message,
                );
          yield* breaks;
          for (let times = 0; times < 2; times++) {
            assert.strictEqual(yield* Effect.flip(answer), NOT_SAVED);
          }
          const kept = yield* sql`
            SELECT 1 FROM workflow_waits WHERE name = ${question!.name} AND signalled_at IS NOT NULL
            UNION ALL SELECT 1 FROM workflow_signals WHERE signal_id LIKE 'answer:%'
            UNION ALL SELECT 1 FROM workflow_mail
          `;
          assert.lengthOf(kept, 0);
          assert.lengthOf(
            (yield* itemsNow).filter((item) => item.kind === "approval" && item.outcome === null),
            1,
          );
          yield* repaired;
          yield* answer;
          assert.strictEqual(yield* ends(runId), "completed");
          assert.deepStrictEqual(sent, ["comment"]);
        }),
      );
      assert.deepStrictEqual(
        logged.filter((line) => line !== DOWN && line !== BACK),
        [],
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("an answer stored just before an outage counts, and its run goes on after it", () =>
  Effect.gen(function* () {
    const { boot, storage, sent, signalled, issue } = yield* harness();
    const id = yield* published(inARow(approval(), comment(issue.url))).pipe(
      Effect.provide(storage),
    );
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const context = yield* Effect.context<SqlClient.SqlClient>();
        const { runId } = yield* launch({ id });
        yield* workflows.waitFor(runId, (run) => run.status === "waiting");
        yield* Effect.sleep("1 minute");
        signalled.done = Effect.provideContext(breaks, context);
        const answering = yield* Effect.forkScoped(answers(true));
        yield* Effect.sleep("2 minutes");
        assert.deepStrictEqual(sent, []);
        yield* repaired;
        yield* Fiber.join(answering);
        assert.strictEqual(yield* ends(runId), "completed");
        assert.deepStrictEqual(sent, ["comment"]);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
