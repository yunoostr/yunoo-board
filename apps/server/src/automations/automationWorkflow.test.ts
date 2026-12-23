// Automations run by the real workflow engine, on one database a second engine can boot from, as
// the server does after a restart.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type AutomationGraph, type AutomationInboxList } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import { runMigrations } from "../persistence/Migrations.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { Issue, unavailable, WorkflowForge } from "../workflows/WorkflowForge.ts";
import * as WorkflowEngine from "../workflows/WorkflowEngine.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { automationDefinition } from "./automationWorkflow.ts";

const text = (value: string) => [{ text: value }];

const harness = Effect.fnUntraced(function* (forge: WorkflowForge["Service"] = unavailable) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-automations-" });
  const database = NodeSqliteClient.layer({ filename: path.join(directory, "state.sqlite") });
  yield* Effect.provide(runMigrations(), database);
  /** What a server stores, on its own connection to the file. */
  const storage = Layer.mergeAll(Automations.layer, AutomationInbox.layer).pipe(
    Layer.provideMerge(SecureRandom.layerWebCrypto),
    Layer.provideMerge(ServerSettings.layerTest({ automationsEnabled: true })),
    Layer.provideMerge(database),
  );
  /** A server up on what is published now, until `use` is done. */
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
      const definitions = (yield* automations.runnable).map((version) =>
        automationDefinition({ ...version, inbox, workflowOf: () => undefined }),
      );
      const server = AutomationRuns.layerTest.pipe(
        Layer.provideMerge(
          WorkflowEngine.layer(definitions).pipe(
            Layer.provide(Layer.mock(WorkflowAgents)({})),
            Layer.provide(Layer.succeed(WorkflowForge, forge)),
            Layer.provide(NodeCrypto.layer),
          ),
        ),
        Layer.provide(Layer.mock(WorkflowDefinitions)({})),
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
      // The engine shuts down on the clock, so time runs until the server is down.
      Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
    );
  return { boot, storage };
});

const automationWith = (graph: AutomationGraph) =>
  Effect.gen(function* () {
    const automations = yield* Automations.Automations;
    const created = yield* automations.create({ name: "Version du vendredi", graph });
    yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
    yield* automations.setEnabled({ id: created.id, enabled: true });
    return created.id;
  });

/** The inbox once `ready` holds for it. */
const inboxWhen = (ready: (list: AutomationInboxList) => boolean) =>
  Effect.flatMap(AutomationInbox.AutomationInbox, (inbox) =>
    inbox.list.pipe(
      Stream.filter(ready),
      Stream.take(1),
      Stream.runCollect,
      Effect.map((lists) => lists[0]!),
    ),
  );

const messages = (list: AutomationInboxList) =>
  list.items.flatMap((item) => (item.kind === "message" ? [item.text] : [])).toSorted();

it.effect("a time writes in the inbox, and a paused automation starts no more", () =>
  Effect.gen(function* () {
    const { boot, storage } = yield* harness();
    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-25T08:00:00Z")));
    const id = yield* automationWith({
      trigger: { type: "time", time: "09:00", timeZone: "UTC" },
      steps: [{ id: "tell", title: "Me prévenir", type: "notify", message: text("C'est l'heure") }],
      links: [{ from: "trigger", to: "tell" }],
    }).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        yield* runs.sweep;
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-25T09:00:05Z")),
        );
        yield* runs.sweep;
        const list = yield* inboxWhen((current) => current.items.length > 0);
        assert.deepStrictEqual(messages(list), ["C'est l'heure"]);

        yield* automations.setEnabled({ id, enabled: false });
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-26T09:00:05Z")),
        );
        yield* runs.sweep;
        const refused = yield* Effect.flip(runs.runNow({ id }, "test"));
        assert.strictEqual(refused._tag, "AutomationPausedError");
        const workflows = yield* Workflows.Workflows;
        assert.lengthOf(yield* workflows.list(), 1);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect(
  "a run resumes at its step after a restart, on its own version, and does nothing twice",
  () =>
    Effect.gen(function* () {
      const { boot, storage } = yield* harness();
      const graphSaying = (last: string): AutomationGraph => ({
        trigger: { type: "manual" },
        steps: [
          { id: "before", title: "", type: "notify", message: text("avant") },
          { id: "ok", title: "", type: "approval", question: text("On continue ?") },
          { id: "last", title: "", type: "notify", message: text(last) },
        ],
        links: [
          { from: "trigger", to: "before" },
          { from: "before", to: "ok" },
          { from: "ok", to: "last", branch: "yes" },
        ],
      });
      const id = yield* automationWith(graphSaying("v1")).pipe(Effect.provide(storage));
      const runId = yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const { runId } = yield* runs.runNow({ id }, "test");
          yield* inboxWhen((list) => list.items.some((item) => item.kind === "approval"));
          return runId;
        }),
      );
      // While the server is down, the owner publishes a new version.
      yield* Effect.gen(function* () {
        const automations = yield* Automations.Automations;
        const current = yield* automations.get({ id });
        yield* automations.updateDraft({
          id,
          revision: current.draft.revision,
          graph: graphSaying("v2"),
        });
        yield* automations.publish({ id, baseVersion: 1, revision: current.draft.revision + 1 });
      }).pipe(Effect.provide(storage));

      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const workflows = yield* Workflows.Workflows;
          const approval = (yield* inboxWhen(() => true)).items.find(
            (item) => item.kind === "approval",
          );
          assert.isDefined(approval);
          // Up again, the engine takes the run back before its question is open to an answer.
          yield* workflows.get(runId).pipe(
            Effect.repeat({
              until: (run) => run.questions.some((question) => question.name === "ok"),
              schedule: Schedule.spaced("100 millis"),
            }),
          );
          yield* runs.answer(
            { id: approval!.id, approve: true },
            { label: "test", sessionId: "s" },
          );
          const done = yield* workflows.waitFor(runId, (run) => run.status === "completed");
          assert.strictEqual(done.version, 1);
          const { steps } = yield* workflows.get(runId);
          assert.deepStrictEqual(
            steps.filter((each) => each.name === "before").map((each) => each.status),
            ["completed"],
          );
          const list = yield* inboxWhen((current) => messages(current).includes("v1"));
          assert.deepStrictEqual(messages(list), ["avant", "v1"]);
          assert.strictEqual(
            list.items.find((item) => item.kind === "approval" && item.outcome === "approved")?.id,
            approval!.id,
          );
          const again = yield* runs
            .answer({ id: approval!.id, approve: false }, { label: "test", sessionId: "s" })
            .pipe(Effect.flip);
          assert.strictEqual(again._tag, "AutomationAnswerClosedError");
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a step that fails pauses its run, which the engine tries again later", () =>
  Effect.gen(function* () {
    const { boot, storage } = yield* harness();
    const id = yield* automationWith({
      trigger: { type: "manual" },
      steps: [
        {
          id: "big",
          title: "Plus de 100 € ?",
          type: "condition",
          rules: [{ left: text("cent euros"), operator: "greaterThan", right: text("100") }],
        },
      ],
      links: [{ from: "trigger", to: "big" }],
    }).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* runs.runNow({ id }, "test");
        const paused = yield* workflows.waitFor(runId, (run) => run.status === "paused");
        assert.strictEqual(paused.pauses, 1);
        assert.isNotNull(paused.resumesAt);
        assert.include(paused.detail ?? "", "not one");
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const at = (iso: string) => TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(iso)));

it.effect("a wait keeps its time to wake through restarts, and ends once it is past", () =>
  Effect.gen(function* () {
    const { boot, storage } = yield* harness();
    yield* at("2026-12-23T08:00:00Z");
    const id = yield* automationWith({
      trigger: { type: "manual" },
      steps: [
        { id: "pause", title: "", type: "wait", duration: { amount: 2, unit: "hours" } },
        { id: "tell", title: "", type: "notify", message: text("réveillé") },
      ],
      links: [
        { from: "trigger", to: "pause" },
        { from: "pause", to: "tell" },
      ],
    }).pipe(Effect.provide(storage));
    const runId = yield* boot(
      Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* runs.runNow({ id }, "test");
        yield* workflows.waitFor(runId, (run) => run.detail === "pause");
        return runId;
      }),
    );
    const stillWaiting = boot(
      Effect.gen(function* () {
        yield* (yield* AutomationRuns.AutomationRuns).sweep;
        const workflows = yield* Workflows.Workflows;
        assert.strictEqual((yield* workflows.get(runId)).run.status, "waiting");
      }),
    );
    // Down from 08:00 to 08:30, then up a moment, then down again until 09:30.
    yield* at("2026-12-23T08:30:00Z");
    yield* stillWaiting;
    yield* at("2026-12-23T09:30:00Z");
    yield* stillWaiting;
    // Its time came while the server was down: once up, it ends at once, not two hours later.
    yield* at("2026-12-23T10:05:00Z");
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        // As the server does, every half minute.
        yield* (yield* AutomationRuns.AutomationRuns).sweep.pipe(
          Effect.repeat(Schedule.spaced("30 seconds")),
          Effect.forkScoped,
        );
        const done = yield* workflows
          .waitFor(runId, (run) => run.status === "completed")
          .pipe(Effect.timeout("1 minute"));
        assert.isNotNull(done.endedAt);
        assert.isTrue(
          DateTime.makeUnsafe(done.endedAt!) < DateTime.makeUnsafe("2026-12-23T10:06:05Z"),
        );
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a wait forgets its time to wake as soon as its run is stopped", () =>
  Effect.gen(function* () {
    const { boot, storage } = yield* harness();
    const id = yield* automationWith({
      trigger: { type: "manual" },
      steps: [{ id: "pause", title: "", type: "wait", duration: { amount: 2, unit: "hours" } }],
      links: [{ from: "trigger", to: "pause" }],
    }).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const workflows = yield* Workflows.Workflows;
        const sql = yield* SqlClient.SqlClient;
        const wakes = sql<{ readonly count: number }>`
          SELECT count(*) AS count FROM automation_wakes
        `.pipe(Effect.map((rows) => rows[0]?.count ?? 0));
        const { runId } = yield* runs.runNow({ id }, "test");
        yield* workflows.waitFor(runId, (run) => run.detail === "pause");
        assert.strictEqual(yield* wakes, 1);
        yield* runs.delete({ id });
        yield* wakes.pipe(
          Effect.repeat({ until: (count) => count === 0, schedule: Schedule.spaced("1 second") }),
          Effect.timeout("1 minute"),
        );
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const waitingForApproval = (whileRunning: AutomationGraph["whileRunning"]): AutomationGraph => ({
  trigger: { type: "manual" },
  steps: [{ id: "ok", title: "", type: "approval", question: text("On y va ?") }],
  links: [{ from: "trigger", to: "ok" }],
  ...(whileRunning === undefined ? {} : { whileRunning }),
});

it.effect(
  "paused, an automation stops the runs waiting their turn, and the one going on ends",
  () =>
    Effect.gen(function* () {
      const { boot, storage } = yield* harness();
      const id = yield* automationWith(waitingForApproval("queue")).pipe(Effect.provide(storage));
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const workflows = yield* Workflows.Workflows;
          const first = yield* runs.runNow({ id }, "test");
          yield* inboxWhen((list) => list.items.some((item) => item.kind === "approval"));
          const second = yield* runs.runNow({ id }, "test");
          yield* workflows.waitFor(second.runId, (run) => run.detail?.startsWith("queue") === true);
          yield* runs.setEnabled({ id, enabled: false });
          const stopped = yield* workflows.waitFor(second.runId, (run) => run.endedAt !== null);
          assert.strictEqual(stopped.status, "cancelled");
          assert.strictEqual((yield* workflows.get(first.runId)).run.status, "waiting");
          const list = yield* inboxWhen(() => true);
          assert.lengthOf(
            list.items.filter((item) => item.kind === "approval"),
            1,
            "the run that never started asked nothing",
          );
          const sql = yield* SqlClient.SqlClient;
          assert.deepStrictEqual(yield* sql`SELECT kind, count FROM automation_events`, [
            { kind: "cancelled", count: 1 },
          ]);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a start by hand follows what a run going on says, and says why it is turned down", () =>
  Effect.gen(function* () {
    const { boot, storage } = yield* harness();
    const id = yield* automationWith(waitingForApproval("skip")).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const workflows = yield* Workflows.Workflows;
        const first = yield* runs.runNow({ id }, "test");
        yield* workflows.waitFor(first.runId, (run) => run.status === "waiting");
        const refused = yield* Effect.flip(runs.runNow({ id }, "test"));
        assert.strictEqual(refused._tag, "AutomationRunError");
        assert.include(refused.message, "skips a start");
        assert.lengthOf(yield* workflows.list(), 1);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const decodeIssue = Schema.decodeSync(Issue);
const issueAt = (key: string, createdAt: string, state: string) =>
  decodeIssue({
    projectId: "project-1",
    projectTitle: "atelier",
    tracker: "linear",
    host: "linear.app",
    scope: "VEL",
    key: `VEL-${key}`,
    displayKey: `VEL-${key}`,
    title: `Issue ${key}`,
    url: `https://linear.app/atelier/issue/VEL-${key}`,
    author: null,
    state: { name: state, category: "open" },
    createdAt,
    updatedAt: createdAt,
    closedAt: null,
    assignees: [],
    labels: [],
    commentCount: 0,
  });

/** A tracker with the issues the test opens, which writes comments and states down. */
const fakeTracker = () => {
  const issues: Array<Issue> = [];
  const comments: Array<string> = [];
  const states: Array<string> = [];
  const detail = (url: string) => ({
    displayKey: url.slice(url.lastIndexOf("/") + 1),
    viewer: "yunoo",
    states: [{ name: "Triage" }, { name: "Todo" }],
    comments: comments.map((body) => ({ body, author: { login: "yunoo" } })),
  });
  const service = WorkflowForge.of({
    ...unavailable,
    issues: {
      ...unavailable.issues,
      list: () => Effect.sync(() => [...issues].toReversed()),
      read: (address) => Effect.sync(() => detail("url" in address ? address.url : "") as never),
      comment: (_address, body) => Effect.sync(() => void comments.push(body)),
      setState: (_address, state) => Effect.sync(() => void states.push(state)),
    },
  });
  return { issues, comments, states, service };
};

const triage = (state: string): AutomationGraph => ({
  trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
  steps: [
    {
      id: "ask",
      title: "Poser les questions",
      type: "issue",
      action: "comment",
      project: "project-1",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      body: text("Pouvez-vous préciser ?"),
    },
    {
      id: "sort",
      title: "Ranger l'issue",
      type: "issue",
      action: "setState",
      project: "project-1",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      state,
    },
  ],
  links: [
    { from: "trigger", to: "ask" },
    { from: "ask", to: "sort" },
  ],
});

it.effect(
  "an issue opened in triage starts a run once, through a restart, and its comment is posted once",
  () =>
    Effect.gen(function* () {
      const tracker = fakeTracker();
      const { boot, storage } = yield* harness(tracker.service);
      yield* at("2026-12-23T09:00:00Z");
      yield* automationWith(triage("Todo")).pipe(Effect.provide(storage));
      const sweepUntil = (done: () => boolean) =>
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          while (!done()) {
            yield* workflows.sweep;
            yield* TestClock.adjust("1 minute");
          }
        });
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          // The first look only notes when it looked: what was there already starts nothing.
          yield* workflows.sweep;
          tracker.issues.push(issueAt("52", "2026-12-23T09:00:30Z", "Triage"));
          tracker.issues.push(issueAt("53", "2026-12-23T09:00:40Z", "Backlog"));
          yield* sweepUntil(() => tracker.states.length > 0);
          // The comment is there already, as after a cut between posting it and the journal.
          yield* workflows.sweep;
        }),
      );
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          yield* workflows.sweep;
          yield* TestClock.adjust("2 minutes");
          yield* workflows.sweep;
          const runs = yield* workflows.list({ status: "completed" });
          assert.lengthOf(runs, 1);
          const skipped = yield* workflows.list({ status: "skipped" });
          assert.lengthOf(skipped, 1, "the issue in Backlog is not one the trigger asked for");
        }),
      );
      assert.deepStrictEqual(tracker.comments, ["Pouvez-vous préciser ?"]);
      assert.deepStrictEqual(tracker.states, ["Todo"]);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a state the tracker no longer has pauses the run with its name", () =>
  Effect.gen(function* () {
    const tracker = fakeTracker();
    const { boot, storage } = yield* harness(tracker.service);
    yield* at("2026-12-23T09:00:00Z");
    yield* automationWith(triage("Done")).pipe(Effect.provide(storage));
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        yield* workflows.sweep;
        tracker.issues.push(issueAt("60", "2026-12-23T09:00:30Z", "Triage"));
        while ((yield* workflows.list({ status: "paused" })).length === 0) {
          yield* TestClock.adjust("1 minute");
          yield* workflows.sweep;
        }
        const [run] = yield* workflows.list({ status: "paused" });
        assert.include(run?.detail ?? "", '"Done" no longer exists');
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
