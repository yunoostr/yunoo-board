// What the owner can read of an automation's runs, from the real engine: the history, the message
// once a run waits for them, one resume at a time, and no secret of the server anywhere in it.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type AutomationGraph,
  type AutomationHistoryEntry,
  type AutomationId,
  automationHistoryPlace,
  AutomationInboxList,
  type AutomationValue,
  type IssueDetail,
  IssueOperationError,
  IssueTrackerKind,
} from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import { IssueTrackerError } from "@yunoo/source-control-core/server/IssueTracker";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { WITHHELD } from "../scheduledTasks/webhookUrlToken.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowAgentError, WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import * as WorkflowEngine from "../workflows/WorkflowEngine.ts";
import { WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { issueReference, noteReference } from "../workflows/runReferences.ts";
import { webhook, WebhookRequest } from "../workflows/triggers.ts";
import { invoke, step, wait, workflow } from "../workflows/workflow.ts";
import { agent, ask } from "../workflows/workflowAgent.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationHistory from "./AutomationHistory.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { automationDefinition } from "./automationWorkflow.ts";
import { fakeTracker, issueOf, VIEWER } from "./testing/fakeTracker.ts";
import { launch, triedRun } from "./testing/launch.ts";
import { noTasks } from "./testing/noTasks.ts";

const SECRET = "planted-9f27c1d4e8b05a63";
const OTHER_SECRET = "planted-41d7a90be2c6385f";

const text = (value: string) => [{ text: value }];
const fromTrigger = (field: string) => [{ ref: { step: "trigger", path: [field] } }];
const at = (iso: string) => TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(iso)));

const down = (trouble: "disconnected" | "unavailable") =>
  new WorkflowForgeError({
    reason: trouble === "disconnected" ? "Linear is not connected." : "Linear does not answer.",
    trouble,
    service: "linear",
    account: "linear.app",
  });

/** A tracker whose reads or comments fail while told to, and how many comments were tried. */
const tracked = () => {
  const tracker = fakeTracker();
  const comments = { tried: 0, failure: null as WorkflowForgeError | null };
  const reads = { failure: null as WorkflowForgeError | null };
  const service = WorkflowForge.of({
    ...tracker.service,
    issues: {
      ...tracker.service.issues,
      read: (address) =>
        Effect.suspend(() =>
          reads.failure === null
            ? tracker.service.issues.read(address)
            : Effect.fail(reads.failure),
        ),
      comment: (address, body, ...rest) =>
        Effect.suspend(() => {
          comments.tried += 1;
          return comments.failure === null
            ? Effect.andThen(
                tracker.service.issues.comment(address, body, ...rest),
                // As the real one does: what a run shows of its steps comes from here.
                noteReference(issueReference(tracker.issues[0]!, tracker.issues[0]!)),
              )
            : Effect.fail(comments.failure);
        }),
    },
  });
  return { ...tracker, comments, reads, service };
};

type Services =
  | Workflows.Workflows
  | AutomationHistory.AutomationHistory
  | AutomationRuns.AutomationRuns
  | Automations.Automations
  | AutomationInbox.AutomationInbox
  | MilestoneHub.MilestoneHub
  | SecureRandom.SecureRandom
  | SqlClient.SqlClient
  | Scope.Scope;

/** A workflow a call starts, whose own code refuses every one and quotes what it knows. */
const refusing = workflow(
  "refusing",
  {
    version: 1,
    payload: WebhookRequest,
    triggers: [
      webhook("call", {
        key: ({ query }) => {
          throw new Error(`No key with ${query}${SECRET}.`);
        },
      }),
    ],
  },
  () => Effect.succeed(""),
);

const KEEP = `Keep ${SECRET}`;
const DROP = `Drop ${SECRET}`;
const REPLACE = `Replace ${SECRET}`;
const REPLACE_OTHER = `Replace ${OTHER_SECRET}`;

/** Asks once it is let through, and keeps the answer it received. */
const asking = workflow(
  "asking",
  { version: 1, payload: Schema.Struct({}) },
  Effect.fnUntraced(function* () {
    yield* wait("go", { returns: Schema.Null });
    const answer = yield* ask("pick", {
      title: "Which one?",
      choices: [KEEP, { value: DROP, requireReason: true }, REPLACE, REPLACE_OTHER],
    });
    received.push(answer._tag === "Some" ? answer.value.choice : "none");
    return "";
  }),
);
const received: Array<string> = [];

/** Waits for a text it never takes, and says so at a length that is cut in the middle of SECRET. */
const unreadable = workflow(
  "unreadable",
  { version: 1, payload: Schema.Struct({}) },
  Effect.fnUntraced(function* () {
    yield* wait("go", {
      returns: Schema.String.check(Schema.makeFilter(() => `${"-".repeat(1_920)}${SECRET}`)),
    });
    return "";
  }),
);

/** A text cut in the middle of SECRET when it is cut at 2 000 characters. */
const LONG = `${"-".repeat(1_985)}${SECRET}`;
const neverFits = Schema.String.check(Schema.makeFilter(() => LONG));

/** Goes on with why each of its steps failed, all at a length that is cut. */
const reasons = workflow(
  "reasons",
  { version: 1, payload: Schema.Struct({}), returns: Schema.Array(Schema.String) },
  Effect.fnUntraced(function* () {
    const ended = [
      yield* step.try("try", { returns: Schema.Null }, Effect.fail(LONG)),
      yield* agent.try("refused", { brief: "refused", project: "p" }),
      yield* agent.try("lost", { brief: "lost", project: "p" }),
      yield* agent.try("misfit", { brief: "misfit", project: "p", returns: neverFits }),
    ];
    return ended.map((each) => ("reason" in each ? each.reason : "done"));
  }),
);

/** Pauses at a result the journal cannot store, quoted at a length that is cut. */
const unstorable = workflow("unstorable", { version: 1, payload: Schema.Struct({}) }, () =>
  Effect.as(step("keep", { returns: neverFits }, Effect.succeed("")), ""),
);

/** Stops at an error of its own, outside any step. */
const broken = workflow("broken", { version: 1, payload: Schema.Struct({}) }, () =>
  Effect.die(new Error(LONG)),
);

const picky = workflow("picky", { version: 1, payload: Schema.Struct({ item: neverFits }) }, () =>
  Effect.succeed(""),
);

/** Ends with a result nobody can read back, which pauses whoever invoked it. */
const unread = workflow(
  "unread",
  {
    version: 1,
    payload: Schema.Struct({}),
    returns: Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.forbidden(() => LONG),
        encode: SchemaGetter.passthrough(),
      }),
    ),
  },
  () => Effect.succeed(""),
);
const invoking = workflow("invoking", { version: 1, payload: Schema.Struct({}) }, () =>
  Effect.as(invoke("child", unread, {}), ""),
);

/** Waits to be cancelled, and then fails to clean up. */
const messy = workflow(
  "messy",
  { version: 1, payload: Schema.Struct({}), onEnd: () => Effect.fail(LONG) },
  () => Effect.as(wait("go", { returns: Schema.Null }), ""),
);

const failingAgents = Layer.mock(WorkflowAgents)({
  start: ({ key, prompt }) =>
    prompt === "refused"
      ? Effect.fail(new WorkflowAgentError({ reason: LONG }))
      : Effect.succeed({ threadId: key, turnId: key }),
  asked: () => Effect.succeed({ waitedMs: 0, waitingSince: null }),
  interrupt: () => Effect.succeed("ended"),
  result: ({ turnId }) =>
    turnId.includes("/lost/")
      ? Effect.fail(new WorkflowAgentError({ reason: LONG }))
      : Effect.succeed({ ending: "completed", detail: "", reply: "", output: "" }),
});

/** A server that holds SECRET and OTHER_SECRET, with the automation `graph` on, until `use` is done. */
const withAutomation = <A, E>(
  graph: AutomationGraph,
  forge: WorkflowForge["Service"],
  use: (id: AutomationId) => Effect.Effect<A, E, Services>,
) =>
  Effect.gen(function* () {
    // Before the server is up: its own timers would go through every second of a longer jump.
    yield* at("2026-12-23T09:00:00Z");
    const files = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* files.makeTempDirectoryScoped({ prefix: "yunoo-history-" });
    yield* files.writeFileString(path.join(directory, "tracker-token.bin"), SECRET);
    yield* files.writeFileString(path.join(directory, "other-token.bin"), OTHER_SECRET);
    const storage = Layer.mergeAll(Automations.layer, AutomationInbox.layer).pipe(
      Layer.provideMerge(Layer.merge(KnownSecrets.layer, MilestoneHub.layer)),
      Layer.provide(Layer.mock(ServerSecretStore.ServerSecretStore)({ directory })),
      Layer.provideMerge(SecureRandom.layerWebCrypto),
      Layer.provideMerge(ServerSettings.layerTest({ automationsEnabled: true })),
      Layer.provideMerge(
        NodeSqliteClient.layer({ filename: path.join(directory, "state.sqlite") }),
      ),
    );
    return yield* Effect.gen(function* () {
      yield* runMigrations();
      const automations = yield* Automations.Automations;
      const inbox = yield* AutomationInbox.AutomationInbox;
      const { id } = yield* automations.create({ name: "Triage", graph });
      yield* automations.publish({ id, baseVersion: null, revision: 0 });
      yield* automations.setEnabled({ id, enabled: true });
      const definitions = (yield* automations.runnable).flatMap((version) =>
        "graph" in version
          ? [
              automationDefinition({
                ...version,
                inbox,
                tasks: noTasks,
                workflowOf: () => undefined,
              }),
            ]
          : [],
      );
      const forged = Layer.succeed(WorkflowForge, forge);
      const server = Layer.merge(AutomationRuns.layerTest, AutomationHistory.layer).pipe(
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provide(Digest.layerWebCrypto),
        Layer.provide(forged),
        Layer.provideMerge(
          WorkflowEngine.layer([
            ...definitions,
            refusing,
            asking,
            unreadable,
            reasons,
            unstorable,
            picky,
            messy,
            unread,
            invoking,
            broken,
          ]).pipe(
            Layer.provide(failingAgents),
            Layer.provide(forged),
            Layer.provide(NodeCrypto.layer),
          ),
        ),
        Layer.provide(
          Layer.mock(WorkflowDefinitions)({
            health: Effect.succeed({ stopped: false, aside: new Map(), unread: false }),
          }),
        ),
        Layer.provideMerge(
          Layer.succeedContext(
            yield* Effect.context<
              | Automations.Automations
              | AutomationInbox.AutomationInbox
              | KnownSecrets.KnownSecrets
              | MilestoneHub.MilestoneHub
              | SqlClient.SqlClient
              | ServerSettings.ServerSettingsService
              | SecureRandom.SecureRandom
            >(),
          ),
        ),
      );
      return yield* Effect.provide(use(id), server);
    }).pipe(
      Effect.scoped,
      Effect.provide(storage),
      // The engine shuts down on the clock, so time runs until the server is down.
      Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const inboxCodec = Schema.toCodecJson(AutomationInboxList);
const sentInbox = (list: AutomationInboxList) =>
  Schema.encodeEffect(inboxCodec)(list).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(inboxCodec)),
    Effect.orDie,
  );
const inboxNow = Effect.flatMap(AutomationInbox.AutomationInbox, (inbox) =>
  inbox.list.pipe(
    Stream.take(1),
    Stream.runCollect,
    // As it is sent: a list with one item no app takes would reach none.
    Effect.flatMap((lists) => sentInbox(lists[0]!)),
    Effect.map(({ items }) => items),
  ),
);
/** What the owner was told of runs that failed, open or put away. */
const told = Effect.map(inboxNow, (items) =>
  items.flatMap((item) => (item.kind === "runFailed" ? [item] : [])),
);

const pageOf = (id: AutomationId, before?: string, limit?: number) =>
  Effect.flatMap(AutomationHistory.AutomationHistory, (history) =>
    history.page({
      id,
      ...(before === undefined ? {} : { before }),
      ...(limit === undefined ? {} : { limit }),
    }),
  );

const commenting = (body: AutomationValue = text("Pouvez-vous préciser ?")): AutomationGraph => ({
  trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
  steps: [
    {
      id: "ask",
      title: "Poser les questions",
      type: "issue",
      action: "comment",
      project: "project-1",
      issue: fromTrigger("url"),
      body,
    },
  ],
  links: [{ from: "trigger", to: "ask" }],
});

/** The run an issue opened now starts. */
const openedIssue = Effect.fnUntraced(function* (
  tracker: ReturnType<typeof tracked>,
  title: string,
) {
  const runs = yield* AutomationRuns.AutomationRuns;
  yield* runs.sweep;
  tracker.issues.push(issueOf({ key: "1", createdAt: "2026-12-23T09:01:00.000Z", title }));
  yield* at("2026-12-23T09:02:00Z");
  yield* runs.sweep;
  const [run] = yield* (yield* Workflows.Workflows).list();
  return run!.runId;
});

const paused = (runId: string, pauses: number) =>
  Effect.flatMap(Workflows.Workflows, (workflows) =>
    workflows.waitFor(runId, (run) => run.status === "paused" && run.pauses === pauses),
  );

it.effect("a run of a version that cannot be read is a line, and hides no other", () => {
  const tracker = tracked();
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* workflows.waitFor(runId, (run) => run.endedAt !== null);
      yield* sql`
        INSERT INTO automation_versions (automation_id, version, graph_json, published_at)
        VALUES (${id}, 7, '{"steps":["x"]}', '2026-12-23T08:00:00.000Z')
      `;
      yield* sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status,
          started_at, updated_at, ended_at
        ) VALUES (
          'older', ${Automations.workflowName(id)}, 7, 'tag', 'older', 'older', 'succeeded',
          '2026-12-23T08:30:00.000Z', '2026-12-23T08:31:00.000Z', '2026-12-23T08:31:00.000Z'
        )
      `;
      const { entries } = yield* pageOf(id);
      assert.lengthOf(entries, 2);
      assert.deepInclude(entries[0], { kind: "run", runId });
      assert.deepInclude(entries[1], { kind: "run", runId: "older", status: "succeeded", did: [] });
    }),
  );
});

it.effect("a disconnected account stops the tries and tells the owner at once", () => {
  const tracker = tracked();
  tracker.comments.failure = down("disconnected");
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      const stopped = yield* workflows.waitFor(runId, (run) => run.status === "paused");
      assert.isNull(stopped.resumesAt);

      const failure = {
        code: "disconnected",
        service: "linear",
        account: "linear.app",
        project: "project-1",
        writes: "Pouvez-vous préciser ?",
      };
      const item = {
        name: "VEL-1",
        title: "La page est vide",
        url: "https://linear.app/atelier/issue/VEL-1",
      };
      const [message, ...others] = yield* told;
      assert.lengthOf(others, 0);
      assert.deepInclude(message, {
        runId,
        step: "ask",
        stepTitle: "Poser les questions",
        tries: 1,
        failure,
        about: item,
        doneAt: null,
      });
      const [line] = (yield* pageOf(id)).entries;
      assert.deepInclude(line, {
        kind: "run",
        runId,
        status: "paused",
        resumesAt: null,
        item,
        did: [],
        failed: { step: "ask", tries: 1, failure },
      });

      yield* at("2026-12-23T12:00:00Z");
      yield* workflows.sweep;
      assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");
      assert.strictEqual(tracker.comments.tried, 1);

      tracker.comments.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.strictEqual(tracker.comments.tried, 2);
      assert.lengthOf(tracker.issueComments.get(item.url) ?? [], 1);
      const [after] = yield* told;
      assert.isNotNull(after?.doneAt);
      const [done] = (yield* pageOf(id)).entries;
      assert.deepInclude(done, {
        status: "completed",
        did: [{ step: "ask", type: "issue", action: "comment", count: 1, item }],
      });
      assert.notProperty(done, "failed");
    }),
  );
});

it.effect("a description that cannot be read is told as such, and read again on a resume", () => {
  const tracker = tracked();
  tracker.reads.failure = down("disconnected");
  return withAutomation(
    commenting([...text("Vu : "), ...fromTrigger("body")]),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* workflows.waitFor(runId, (run) => run.status === "paused");
      const [message, ...others] = yield* told;
      assert.lengthOf(others, 0);
      assert.deepInclude(message, { runId, onTrigger: true, stepTitle: "", tries: 1 });
      assert.strictEqual(message?.failure.code, "disconnected");
      assert.strictEqual(message?.about?.name, "VEL-1");
      const [line] = (yield* pageOf(id)).entries;
      assert.strictEqual(line?.kind === "run" ? line.failed?.step : null, "trigger");

      tracker.reads.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.strictEqual(tracker.comments.tried, 1);
      assert.isNotNull((yield* told)[0]?.doneAt);
    }),
  );
});

it.effect("the message of a failure is put away as the run goes on, before it ends", () => {
  const tracker = tracked();
  tracker.comments.failure = down("disconnected");
  const { trigger, steps, links } = commenting();
  return withAutomation(
    {
      trigger,
      steps: [...steps, { id: "ok", title: "", type: "approval", question: text("On continue ?") }],
      links: [...links, { from: "ask", to: "ok" }],
    },
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      assert.isNull((yield* told)[0]?.doneAt);
      tracker.comments.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "waiting");
      assert.isString((yield* told)[0]?.doneAt);
    }),
  );
});

it.effect(
  "the owner hears of a failure once the run's own tries are over, and of a new one",
  () => {
    const tracker = tracked();
    tracker.comments.failure = down("unavailable");
    return withAutomation(
      commenting(),
      tracker.service,
      Effect.fnUntraced(function* () {
        const workflows = yield* Workflows.Workflows;
        const runId = yield* openedIssue(tracker, "La page est vide");
        for (const pauses of [1, 2, 3]) {
          const stopped = yield* paused(runId, pauses);
          assert.isNotNull(stopped.resumesAt);
          assert.lengthOf(yield* told, 0);
        }
        assert.isNull((yield* paused(runId, 4)).resumesAt);
        const [message] = yield* told;
        assert.deepInclude(message, { tries: 4, doneAt: null });
        assert.strictEqual(message?.failure.code, "unavailable");

        // Put away and resumed by hand while the service is still down: the same message is open again.
        yield* (yield* AutomationInbox.AutomationInbox).done([message!.id]);
        assert.isString((yield* told)[0]?.doneAt);
        yield* workflows.resume(runId);
        yield* workflows.waitFor(
          runId,
          (run) => run.status === "paused" && tracker.comments.tried === 5,
        );
        const again = yield* told;
        assert.lengthOf(again, 1);
        assert.deepInclude(again[0], { id: message!.id, tries: 5, doneAt: null });
      }),
    );
  },
);

it.effect.each([
  { name: "succeeds", stillDown: false },
  { name: "fails again", stillDown: true },
])(
  "clicks on resume and the run's own try at one moment are one try, that $name",
  ({ stillDown }) => {
    const tracker = tracked();
    tracker.comments.failure = down("unavailable");
    return withAutomation(
      commenting(),
      tracker.service,
      Effect.fnUntraced(function* () {
        const workflows = yield* Workflows.Workflows;
        const sql = yield* SqlClient.SqlClient;
        const runId = yield* openedIssue(tracker, "La page est vide");
        yield* paused(runId, 1);
        if (!stillDown) tracker.comments.failure = null;
        // Its own try is due from now on, without the clock going past it.
        yield* sql`UPDATE workflow_runs SET updated_at = '2026-12-23T08:50:00.000Z'`;
        assert.strictEqual(tracker.comments.tried, 1);
        yield* Effect.all([workflows.resume(runId), workflows.sweep, workflows.resume(runId)], {
          concurrency: "unbounded",
        });
        yield* workflows.waitFor(
          runId,
          (run) => run.status === (stillDown ? "paused" : "completed"),
        );
        yield* Effect.sleep("2 minutes");
        assert.strictEqual(tracker.comments.tried, 2);
        assert.lengthOf([...tracker.issueComments.values()].flat(), stillDown ? 0 : 1);
        const step = (yield* workflows.get(runId)).steps.find((each) => each.name === "ask");
        assert.strictEqual(step?.attempts, 2);
      }),
    );
  },
);

it.effect("a refused comment waits for a person, with the service's words and no secret", () => {
  const tracker = tracked();
  tracker.comments.failure = new WorkflowForgeError({
    reason: "Could not comment on the issue",
    cause: new IssueOperationError({
      operation: "comment",
      detail: "no",
      cause: new IssueTrackerError({
        tracker: IssueTrackerKind.make("linear"),
        operation: "createComment",
        reason: "failed",
        detail: "no",
        refusal: `Linear cannot take ${SECRET}`,
      }),
    }),
  });
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      const { resumesAt } = yield* paused(runId, 1);
      assert.isNull(resumesAt);
      yield* Effect.sleep("40 minutes");
      yield* workflows.sweep;
      assert.strictEqual(tracker.comments.tried, 1);
      const step = (yield* workflows.get(runId)).steps.find((each) => each.name === "ask");
      assert.strictEqual(step?.failure?.code, "refused");
      assert.isUndefined(step?.failure?.unsure);
      assert.include(step?.failure?.said ?? "", "Linear cannot take");
      assert.notInclude(JSON.stringify(step), SECRET);

      tracker.comments.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.lengthOf([...tracker.issueComments.values()].flat(), 1);
    }),
  );
});

it.effect("a service that asks to wait is asked again without anyone", () => {
  const tracker = tracked();
  tracker.comments.failure = new WorkflowForgeError({
    reason: "Could not comment on the issue",
    cause: new IssueOperationError({
      operation: "comment",
      detail: "no",
      reason: "rate-limited",
    }),
  });
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      assert.isNotNull((yield* paused(runId, 1)).resumesAt);
      tracker.comments.failure = null;
      yield* Effect.sleep("40 minutes");
      yield* workflows.sweep;
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.lengthOf([...tracker.issueComments.values()].flat(), 1);
    }),
  );
});

it.effect.each([{ first: "stop" }, { first: "resume" }])(
  "a stop and a resume of one pause, $first first: one is done, the other says it is not",
  ({ first }) => {
    const tracker = tracked();
    tracker.comments.failure = down("disconnected");
    return withAutomation(
      commenting(),
      tracker.service,
      Effect.fnUntraced(function* () {
        const workflows = yield* Workflows.Workflows;
        const runId = yield* openedIssue(tracker, "La page est vide");
        const { updatedAt: pausedAt } = yield* paused(runId, 1);
        tracker.comments.failure = null;
        const stop = workflows.cancel(runId, undefined, { pausedAt });
        const resume = workflows.resume(runId, { pausedAt });
        const [one, other] = yield* Effect.all(first === "stop" ? [stop, resume] : [resume, stop], {
          concurrency: "unbounded",
        });
        assert.sameMembers([one, other], [true, false]);
        const ended = yield* workflows.waitFor(runId, (run) => run.endedAt !== null);
        const stopped = first === "stop" ? one : other;
        assert.strictEqual(ended.status, stopped ? "cancelled" : "completed");
        assert.lengthOf([...tracker.issueComments.values()].flat(), stopped ? 0 : 1);
      }),
    );
  },
);

it.effect("a click on resume counts for the pause it was shown, and no later one", () => {
  const tracker = tracked();
  tracker.comments.failure = down("disconnected");
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      const { updatedAt: pausedAt } = yield* paused(runId, 1);
      const clicks = yield* Effect.all(
        [workflows.resume(runId, { pausedAt }), workflows.resume(runId, { pausedAt })],
        { concurrency: "unbounded" },
      );
      // One of the two did it, and the other is told so.
      assert.sameMembers(clicks, [true, false]);
      const again = yield* paused(runId, 2);
      assert.strictEqual(tracker.comments.tried, 2);

      // A window left open on the first pause clicks now that the account works.
      tracker.comments.failure = null;
      assert.isFalse(yield* workflows.resume(runId, { pausedAt }));
      assert.isFalse(yield* workflows.cancel(runId, undefined, { pausedAt }));
      yield* Effect.sleep("2 minutes");
      assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");
      assert.strictEqual(tracker.comments.tried, 2);

      assert.isTrue(yield* workflows.resume(runId, { pausedAt: again.updatedAt }));
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.strictEqual(tracker.comments.tried, 3);
      assert.lengthOf([...tracker.issueComments.values()].flat(), 1);
    }),
  );
});

it.effect.each([
  { when: "while its automation is off" },
  { when: "as its automation is turned on" },
])("a run resumed $when leaves the starts kept meanwhile as they are", ({ when }) => {
  const tracker = tracked();
  tracker.comments.failure = down("disconnected");
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const automations = yield* Automations.Automations;
      const runs = yield* AutomationRuns.AutomationRuns;
      const sql = yield* SqlClient.SqlClient;
      const workflows = yield* Workflows.Workflows;
      const kept = sql`SELECT start_key FROM automation_held_starts ORDER BY held_at`;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* workflows.waitFor(runId, (run) => run.status === "paused");
      yield* automations.setEnabled({ id, enabled: false }, "starts");
      for (const [key, minute] of [
        ["2", "03"],
        ["3", "04"],
      ] as const) {
        tracker.issues.push(issueOf({ key, createdAt: `2026-12-23T09:${minute}:00.000Z` }));
      }
      yield* at("2026-12-23T09:30:00Z");
      yield* runs.sweep;
      assert.lengthOf(yield* kept, 2);

      tracker.comments.failure = null;
      const turnedOn = runs.setEnabled({ id, enabled: true });
      if (when === "while its automation is off") {
        assert.isTrue(yield* workflows.resume(runId));
        yield* workflows.waitFor(runId, (run) => run.status === "completed");
        assert.lengthOf(yield* kept, 2);
        assert.lengthOf(yield* workflows.list(), 1);
        yield* turnedOn;
      } else {
        yield* Effect.all([workflows.resume(runId), turnedOn], { concurrency: 2 });
      }
      // Those kept go one after the other, each once the run before it ended.
      for (let turn = 0; turn < 3; turn++) {
        for (const run of yield* workflows.list()) {
          yield* workflows.waitFor(run.runId, (now) => now.status === "completed");
        }
        yield* runs.sweep;
      }
      assert.lengthOf(yield* workflows.list(), 3);
      assert.lengthOf(yield* kept, 0);
      // Each issue once: the resumed one first, in its old turn, then those kept, as they came.
      const said = [...tracker.issueComments].map(([url, comments]) => [url, comments.length]);
      assert.deepStrictEqual(
        said,
        tracker.issues.map(({ url }) => [url, 1]),
      );
      assert.lengthOf(yield* sql`SELECT 1 FROM workflow_pool_places`, 0);
    }),
  );
});

it.effect("a step that may have written says so until it is known, and writes once", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const failure = Effect.fnUntraced(function* (runId: string) {
        const [line] = (yield* pageOf(id)).entries;
        const step = (yield* workflows.get(runId)).steps.find((each) => each.name === "ask");
        const shown = line?.kind === "run" ? line.failed?.failure : undefined;
        assert.deepStrictEqual(shown, step?.failure);
        return shown;
      });
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      assert.strictEqual((yield* failure(runId))?.unsure, true);

      // The account is lost before the step could look: still not known.
      tracker.reads.failure = down("disconnected");
      yield* workflows.resume(runId);
      yield* paused(runId, 2);
      assert.deepInclude(yield* failure(runId), { code: "disconnected", unsure: true });
      assert.deepInclude((yield* told)[0]?.failure, { code: "disconnected", unsure: true });

      tracker.reads.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.lengthOf([...tracker.issueComments.values()].flat(), 1);
      assert.strictEqual(tracker.comments.tried, 1);
    }),
  );
});

it.effect("a run for real whose answer was lost writes once when it is resumed", () => {
  const tracker = tracked();
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      tracker.issues.push(issueOf({ key: "1", createdAt: "2026-12-23T08:00:00.000Z" }));
      const { url } = tracker.issues[0]!;
      const toRun = yield* triedRun({ id });
      assert.strictEqual(tracker.comments.tried, 0);
      tracker.cut.afterNextWrite = true;
      const { runId } = yield* (yield* AutomationRuns.AutomationRuns).runNow(toRun, "test");
      yield* paused(runId, 1);
      assert.deepInclude(yield* failureOf(runId), { unsure: true, checkable: true });

      const { updatedAt } = (yield* workflows.get(runId)).run;
      yield* workflows.resume(runId, { pausedAt: updatedAt });
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.strictEqual(tracker.comments.tried, 1);
      assert.lengthOf(commentsOf(tracker), 1);
      // The one found there is the one its page opens.
      assert.deepStrictEqual(
        (yield* workflows.get(runId)).steps.find((each) => each.name === "ask")?.result,
        { commented: true, url: `${url}#comment-1` },
      );
    }),
  );
});

it.effect("a run for real writes what its try only showed", () => {
  const tracker = tracked();
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const runs = yield* AutomationRuns.AutomationRuns;
      const workflows = yield* Workflows.Workflows;
      const issue = issueOf({ key: "1", createdAt: "2026-12-22T09:01:00.000Z" });
      tracker.issues.push(issue);
      const run = yield* triedRun({ id, item: issue.url });
      assert.strictEqual(tracker.comments.tried, 0);
      const { runId } = yield* runs.runNow(run, "test");
      yield* workflows.waitFor(runId, (each) => each.status === "completed");
      assert.lengthOf(commentsOf(tracker), 1);
    }),
  );
});

it.effect("a tool missing for a write leaves no doubt, and waits for a person", () => {
  const tracker = tracked();
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      tracker.comments.failure = new WorkflowForgeError({
        reason: "gh is not installed.",
        trouble: "missingTool",
        service: "github",
      });
      const runId = yield* openedIssue(tracker, "La page est vide");
      assert.isNull((yield* paused(runId, 1)).resumesAt);
      const failure = yield* failureOf(runId);
      assert.deepInclude(failure, { code: "missingTool", service: "github" });
      assert.notProperty(failure, "unsure");

      tracker.comments.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.lengthOf(commentsOf(tracker), 1);
    }),
  );
});

/** `tracker`, its issues read through `change`. */
const readingAs = (
  tracker: ReturnType<typeof tracked>,
  change: (detail: IssueDetail) => IssueDetail,
) =>
  WorkflowForge.of({
    ...tracker.service,
    issues: {
      ...tracker.service.issues,
      read: (address) => Effect.map(tracker.service.issues.read(address), change),
    },
  });

const commentsOf = (tracker: ReturnType<typeof tracked>) =>
  [...tracker.issueComments.values()].flat();

const failureOf = (runId: string) =>
  Effect.map(
    Effect.flatMap(Workflows.Workflows, (workflows) => workflows.get(runId)),
    ({ steps }) => steps.find((each) => each.status === "failed")?.failure,
  );

/** Hours go by, with every try the run makes by itself. */
const hoursLater = Effect.gen(function* () {
  const workflows = yield* Workflows.Workflows;
  for (let hour = 0; hour < 3; hour += 1) {
    yield* TestClock.adjust("1 hour");
    yield* workflows.sweep;
  }
});

it.effect("a comment is found again once another account is connected in its place", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  let viewer = VIEWER;
  return withAutomation(
    commenting(),
    readingAs(tracker, (detail) => ({ ...detail, viewer })),
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      viewer = "camille";
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.lengthOf(commentsOf(tracker), 1);
    }),
  );
});

it.effect.each([
  { sent: "Question R&D : quel navigateur ?", read: "Question R\\&D : quel navigateur ?" },
  { sent: "* le navigateur\n* la page", read: "- le navigateur\n- la page" },
  { sent: "Voir [la page] *vide*", read: "Voir \\[la page\\] _vide_" },
  { sent: "Ligne 1\nLigne 2", read: "Ligne 1\\\nLigne 2" },
])("a comment is found again though the service gives it back as $read", ({ sent, read }) => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    commenting(text(sent)),
    readingAs(tracker, (detail) => ({
      ...detail,
      comments: detail.comments.map((comment) => ({ ...comment, body: read })),
    })),
    Effect.fnUntraced(function* () {
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      assert.deepInclude(yield* failureOf(runId), { unsure: true, checkable: true });
      // It looks before it writes: there is nothing to warn of.
      yield* (yield* Workflows.Workflows).resume(runId, { isDoubtShown: false });
      yield* (yield* Workflows.Workflows).waitFor(runId, (run) => run.status === "completed");
      assert.lengthOf(commentsOf(tracker), 1);
    }),
  );
});

const filing: AutomationGraph = {
  ...commenting(),
  steps: [
    {
      id: "ask",
      title: "",
      type: "issue",
      action: "create",
      project: "project-1",
      issueTitle: text("Suivi"),
    },
  ],
};
const filed = (tracker: ReturnType<typeof tracked>) =>
  tracker.issues.filter((issue) => issue.title === "Suivi");

it.effect.each([
  { what: "comment", graph: commenting(), written: commentsOf },
  { what: "new issue", graph: filing, written: filed },
])(
  "a $what on a service that names no account is written again only once its owner says so",
  ({ graph, written }) => {
    const tracker = tracked();
    tracker.cut.afterNextWrite = true;
    return withAutomation(
      graph,
      readingAs(tracker, (detail) => ({ ...detail, viewer: null })),
      Effect.fnUntraced(function* () {
        const workflows = yield* Workflows.Workflows;
        const runId = yield* openedIssue(tracker, "La page est vide");
        assert.isNull((yield* paused(runId, 1)).resumesAt);
        assert.deepInclude(yield* failureOf(runId), { unsure: true });
        assert.notProperty(yield* failureOf(runId), "checkable");
        assert.deepInclude((yield* told)[0]?.failure, { unsure: true });
        yield* hoursLater;
        assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");
        assert.lengthOf(written(tracker), 1);

        // Asked for by someone the doubt was not shown to, it is not written either.
        const { updatedAt: pausedAt } = (yield* workflows.get(runId)).run;
        const unwarned = workflows.resume(runId, { pausedAt, isDoubtShown: false });
        const refused = yield* Effect.flip(unwarned);
        assert.deepInclude(refused, { _tag: "WorkflowDoubtError", pausedAt });
        assert.strictEqual((yield* workflows.get(runId)).run.updatedAt, pausedAt);
        assert.lengthOf(written(tracker), 1);

        yield* workflows.resume(runId, { pausedAt, isDoubtShown: true });
        yield* workflows.waitFor(runId, (run) => run.status === "completed");
        assert.lengthOf(written(tracker), 2);
      }),
    );
  },
);

const nameless = (detail: IssueDetail): IssueDetail => ({ ...detail, viewer: null });

it.effect.each([{ started: "by a new issue" }, { started: "for real, by hand" }])(
  "a comment found there is taken as done, and the run goes on after it, $started",
  ({ started }) => {
    const tracker = tracked();
    tracker.cut.afterNextWrite = true;
    const after: AutomationGraph = {
      ...commenting(),
      steps: [
        ...commenting().steps,
        { id: "tell", title: "", type: "notify", message: text("Question posée") },
      ],
      links: [...commenting().links, { from: "ask", to: "tell" }],
    };
    return withAutomation(
      after,
      readingAs(tracker, nameless),
      Effect.fnUntraced(function* (id) {
        const workflows = yield* Workflows.Workflows;
        let runId: string;
        if (started === "by a new issue") {
          runId = yield* openedIssue(tracker, "La page est vide");
        } else {
          const issue = issueOf({ key: "1", createdAt: "2026-12-22T09:01:00.000Z" });
          tracker.issues.push(issue);
          ({ runId } = yield* launch({ id, item: issue.url }));
        }
        const { updatedAt: pausedAt } = yield* paused(runId, 1);
        assert.deepInclude(yield* failureOf(runId), { unsure: true, skippable: true });
        // Without the pause it was shown, an answer counts for none.
        assert.isFalse(yield* workflows.resume(runId, { isStepDone: true }));
        assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");

        const { tried } = tracker.comments;
        assert.isTrue(yield* workflows.resume(runId, { pausedAt, isStepDone: true }));
        yield* workflows.waitFor(runId, (run) => run.status === "completed");
        assert.strictEqual(tracker.comments.tried, tried);
        assert.lengthOf(commentsOf(tracker), 1);

        const { steps } = yield* workflows.get(runId);
        assert.deepStrictEqual(steps.find((each) => each.name === "ask")?.result, {
          commented: true,
          isSaidDone: true,
        });
        const [line] = (yield* pageOf(id)).entries;
        assert.strictEqual(line?.kind, "run");
        assert.deepStrictEqual(
          line?.kind === "run" ? line.did.map(({ type, isSaidDone }) => [type, isSaidDone]) : [],
          [
            ["issue", true],
            ["notify", undefined],
          ],
        );
        assert.isString((yield* told)[0]?.doneAt);
      }),
    );
  },
);

it.effect.each([{ first: "done" }, { first: "again" }])(
  "a step taken as done and done again at once, $first first: only one counts",
  ({ first }) => {
    const tracker = tracked();
    tracker.cut.afterNextWrite = true;
    return withAutomation(
      commenting(),
      readingAs(tracker, nameless),
      Effect.fnUntraced(function* () {
        const workflows = yield* Workflows.Workflows;
        const runId = yield* openedIssue(tracker, "La page est vide");
        const { updatedAt: pausedAt } = yield* paused(runId, 1);
        const done = workflows.resume(runId, { pausedAt, isStepDone: true });
        const again = workflows.resume(runId, { pausedAt });
        const [one, other] = yield* Effect.all(first === "done" ? [done, again] : [again, done], {
          concurrency: "unbounded",
        });
        assert.sameMembers([one, other], [true, false]);
        yield* workflows.waitFor(runId, (run) => run.status === "completed");
        const isDone = first === "done" ? one : other;
        assert.lengthOf(commentsOf(tracker), isDone ? 1 : 2);
        const { steps } = yield* workflows.get(runId);
        assert.deepStrictEqual(steps.find((each) => each.name === "ask")?.result, {
          commented: true,
          ...(isDone ? { isSaidDone: true } : {}),
        });
      }),
    );
  },
);

/** A server stopped as its owner answered: the run is paused again as it was, `answer` noted. */
const stoppedAtAnswer = Effect.fnUntraced(function* (runId: string, answer: "allowed" | "done") {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE automation_intents SET body = json_set(body, '$.look', ${answer})
    WHERE run_id = ${runId} AND kind = 'sending'
  `;
});

it.effect.each([
  { left: "allowed", chosen: "done" },
  { left: "done", chosen: "allowed" },
] as const)(
  "the last answer counts: $chosen, though a server stopped at $left",
  ({ left, chosen }) => {
    const tracker = tracked();
    tracker.cut.afterNextWrite = true;
    return withAutomation(
      commenting(),
      readingAs(tracker, nameless),
      Effect.fnUntraced(function* () {
        const workflows = yield* Workflows.Workflows;
        const runId = yield* openedIssue(tracker, "La page est vide");
        const { updatedAt: pausedAt } = yield* paused(runId, 1);
        yield* stoppedAtAnswer(runId, left);
        const isStepDone = chosen === "done";
        assert.isTrue(yield* workflows.resume(runId, { pausedAt, isStepDone }));
        yield* workflows.waitFor(runId, (run) => run.status === "completed");
        assert.lengthOf(commentsOf(tracker), isStepDone ? 1 : 2);
        const { steps } = yield* workflows.get(runId);
        assert.deepStrictEqual(steps.find((each) => each.name === "ask")?.result, {
          commented: true,
          ...(isStepDone ? { isSaidDone: true } : {}),
        });
      }),
    );
  },
);

it.effect("an answer is noted for the step it was given to, and no other", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    commenting(),
    readingAs(tracker, nameless),
    Effect.fnUntraced(function* () {
      const inbox = yield* AutomationInbox.AutomationInbox;
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      // Two steps answered before it, one whose name starts the same.
      for (const step of ["first/sending", "ask2/sending"]) {
        yield* sql`
          INSERT INTO automation_intents (run_id, step, automation_id, kind, target, body, created_at)
          SELECT run_id, ${step}, automation_id, kind, target,
            json_set(body, '$.look', 'done'), created_at
          FROM automation_intents WHERE run_id = ${runId} AND step = 'ask/sending'
        `;
      }
      yield* Effect.flatten(inbox.runGoesOn(runId, { answer: { step: "ask", said: "allowed" } }));
      const noted = yield* sql<{ step: string; look: string | null }>`
        SELECT step, json_extract(body, '$.look') AS "look" FROM automation_intents
        WHERE kind = 'sending' ORDER BY step
      `;
      assert.deepStrictEqual(
        noted.map(({ step, look }) => [step, look]),
        [
          ["ask/sending", "allowed"],
          ["ask2/sending", "done"],
          ["first/sending", "done"],
        ],
      );
    }),
  );
});

it.effect("a run that goes on by itself keeps the answer its owner gave", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    commenting(),
    readingAs(tracker, nameless),
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      yield* stoppedAtAnswer(runId, "done");
      yield* sql`UPDATE workflow_runs SET held = 0 WHERE run_id = ${runId}`;
      yield* hoursLater;
      assert.strictEqual((yield* workflows.get(runId)).run.status, "completed");
      assert.lengthOf(commentsOf(tracker), 1);
    }),
  );
});

it.effect("an answer stands for its own doubt: the next one asks again", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    commenting(),
    readingAs(tracker, nameless),
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, "La page est vide");
      const { updatedAt: first } = yield* paused(runId, 1);
      tracker.cut.afterNextWrite = true;
      yield* workflows.resume(runId, { pausedAt: first });
      assert.isNull((yield* paused(runId, 2)).resumesAt);
      assert.deepInclude(yield* failureOf(runId), { unsure: true, skippable: true });
      // Going on by itself, it finds no answer to that doubt and writes nothing.
      yield* sql`UPDATE workflow_runs SET held = 0 WHERE run_id = ${runId}`;
      yield* hoursLater;
      const { status, updatedAt: pausedAt } = (yield* workflows.get(runId)).run;
      assert.strictEqual(status, "paused");
      assert.lengthOf(commentsOf(tracker), 2);
      yield* workflows.resume(runId, { pausedAt, isStepDone: true });
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.lengthOf(commentsOf(tracker), 2);
    }),
  );
});

it.effect("only a doubt no look can settle, on a step nothing needs, is taken as done", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    filing,
    readingAs(tracker, nameless),
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      const { updatedAt: pausedAt } = yield* paused(runId, 1);
      assert.deepInclude(yield* failureOf(runId), { unsure: true });
      assert.notProperty(yield* failureOf(runId), "skippable");
      assert.isFalse(yield* workflows.resume(runId, { pausedAt, isStepDone: true }));
      assert.strictEqual((yield* workflows.get(runId)).run.status, "paused");
      assert.lengthOf(filed(tracker), 1);
    }),
  );
});

const reworded = (detail: IssueDetail): IssueDetail => ({
  ...detail,
  comments: detail.comments.map((comment) => ({ ...comment, body: "Autre chose" })),
});

it.effect("a step that cannot tell what it wrote waits for its owner, each time", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    commenting(text(`Vu : ${SECRET}`)),
    readingAs(tracker, reworded),
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      assert.isNotNull((yield* paused(runId, 1)).resumesAt);
      // Its own try looks, finds a comment of its account it does not know, and writes nothing.
      assert.isNull((yield* paused(runId, 2)).resumesAt);
      const doubt = yield* failureOf(runId);
      assert.deepInclude(doubt, { code: "unverified", service: "linear", unsure: true });
      assert.notProperty(doubt, "checkable");
      assert.strictEqual(doubt?.writes, `Vu : ${WITHHELD}`);
      const shown = [yield* workflows.get(runId), yield* told];
      assert.notInclude(JSON.stringify(shown), SECRET);
      yield* hoursLater;
      assert.lengthOf(commentsOf(tracker), 1);

      // Its owner looked: it writes, and what they said stands for that write only.
      tracker.cut.afterNextWrite = true;
      yield* workflows.resume(runId);
      yield* paused(runId, 3);
      assert.lengthOf(commentsOf(tracker), 2);
      yield* hoursLater;
      assert.deepInclude(yield* failureOf(runId), { code: "unverified" });
      assert.lengthOf(commentsOf(tracker), 2);
    }),
  );
});

it.effect("a write noted before its account was kept is not made again by itself", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    commenting(),
    // Not even its text tells: it could be anyone's.
    readingAs(tracker, reworded),
    Effect.fnUntraced(function* () {
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      yield* sql`DELETE FROM automation_intents WHERE run_id = ${runId} AND kind = 'sending'`;
      yield* paused(runId, 2);
      assert.deepInclude(yield* failureOf(runId), { code: "unverified" });
      yield* hoursLater;
      assert.lengthOf(commentsOf(tracker), 1);
    }),
  );
});

it.effect("a new issue is not filed again while a service of the project says nothing", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    filing,
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      tracker.muted.add("linear");
      yield* paused(runId, 2);
      assert.deepInclude(yield* failureOf(runId), { code: "unavailable", unsure: true });
      tracker.muted.clear();
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.lengthOf(filed(tracker), 1);
    }),
  );
});

it.effect("a comment the service took is done, though reading it back fails", () => {
  const tracker = tracked();
  const service = WorkflowForge.of({
    ...tracker.service,
    issues: {
      ...tracker.service.issues,
      comment: (address, body) =>
        Effect.tap(tracker.service.issues.comment(address, body), () =>
          Effect.sync(() => {
            tracker.reads.failure = down("unavailable");
          }),
        ),
    },
  });
  return withAutomation(
    commenting(),
    service,
    Effect.fnUntraced(function* () {
      const runId = yield* openedIssue(tracker, "La page est vide");
      const { pauses } = yield* (yield* Workflows.Workflows).waitFor(
        runId,
        (run) => run.status === "completed" || run.status === "paused",
      );
      assert.strictEqual(pauses, 0);
      assert.lengthOf(commentsOf(tracker), 1);
    }),
  );
});

const changing = (step: object): AutomationGraph => ({
  ...commenting(),
  steps: [
    {
      id: "ask",
      title: "",
      type: "issue",
      project: "project-1",
      issue: fromTrigger("url"),
      ...step,
    },
  ],
});
const CHANGES = [
  { what: "state", step: { action: "setState", state: "Todo" } },
  { what: "labels", step: { action: "replaceLabels", labels: ["Bug"] } },
  { what: "assignee", step: { action: "replaceAssignees", assignee: text("camille") } },
];
/** `tracker`, counting the changes sent to it, and refusing one while `failure` says so. */
const changed = (tracker: ReturnType<typeof tracked>) => {
  const changes = { sent: 0, failure: null as WorkflowForgeError | null };
  const sent = <A, E>(write: Effect.Effect<A, E>) =>
    Effect.suspend((): Effect.Effect<A, E | WorkflowForgeError> => {
      changes.sent += 1;
      return changes.failure === null ? write : Effect.fail(changes.failure);
    });
  const { issues } = tracker.service;
  const service = WorkflowForge.of({
    ...tracker.service,
    issues: {
      ...issues,
      setState: (address, state) => sent(issues.setState(address, state)),
      update: (address, change) => sent(issues.update(address, change)),
    },
  });
  return { changes, service };
};

it.effect.each(CHANGES)(
  "a $what set without an answer says so, and is taken as done",
  ({ step }) => {
    const tracker = tracked();
    const { changes, service } = changed(tracker);
    tracker.cut.afterNextWrite = true;
    return withAutomation(
      changing(step),
      service,
      Effect.fnUntraced(function* () {
        const workflows = yield* Workflows.Workflows;
        const runId = yield* openedIssue(tracker, "La page est vide");
        yield* paused(runId, 1);
        assert.deepInclude(yield* failureOf(runId), { unsure: true, checkable: true });
        // The service goes silent: every try fails, and the last pause still says so.
        tracker.reads.failure = down("unavailable");
        yield* paused(runId, 4);
        assert.deepInclude(yield* failureOf(runId), { code: "unavailable", unsure: true });
        assert.deepInclude((yield* told)[0]?.failure, { unsure: true, checkable: true });

        tracker.reads.failure = null;
        yield* workflows.resume(runId);
        yield* workflows.waitFor(runId, (run) => run.status === "completed");
        assert.strictEqual(changes.sent, 1);
      }),
    );
  },
);

it.effect(
  "a change that did not go through is made by the next try, and no longer in doubt",
  () => {
    const tracker = tracked();
    const { changes, service } = changed(tracker);
    changes.failure = down("unavailable");
    return withAutomation(
      changing(CHANGES[0]!.step),
      service,
      Effect.fnUntraced(function* () {
        const runId = yield* openedIssue(tracker, "La page est vide");
        yield* paused(runId, 1);
        assert.deepInclude(yield* failureOf(runId), { unsure: true });
        // Read again, the state is the old one; then the account may no longer write.
        changes.failure = down("disconnected");
        yield* paused(runId, 2);
        assert.deepInclude(yield* failureOf(runId), { code: "disconnected" });
        assert.notProperty(yield* failureOf(runId), "unsure");
        changes.failure = null;
        const workflows = yield* Workflows.Workflows;
        yield* workflows.resume(runId);
        yield* workflows.waitFor(runId, (run) => run.status === "completed");
        assert.strictEqual(tracker.issues[0]?.state.name, "Todo");
        assert.strictEqual(changes.sent, 3);
      }),
    );
  },
);

it.effect("a priority, which no service gives back, stays in doubt until it is set", () => {
  const tracker = tracked();
  const { changes, service } = changed(tracker);
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    changing({ action: "setPriority", priority: "high" }),
    service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* paused(runId, 1);
      changes.failure = down("disconnected");
      yield* paused(runId, 2);
      assert.deepInclude(yield* failureOf(runId), { code: "disconnected", unsure: true });
      changes.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.strictEqual(changes.sent, 3);
    }),
  );
});

it.effect("a step the service turned down does not say it may have written", () => {
  const tracker = tracked();
  tracker.comments.failure = down("disconnected");
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      const failure = Effect.map(
        workflows.get(runId),
        ({ steps }) => steps.find((each) => each.name === "ask")?.failure,
      );
      yield* paused(runId, 1);
      assert.notProperty(yield* failure, "unsure");
      // Still disconnected, so its look for an earlier write fails too: there was none.
      tracker.reads.failure = down("disconnected");
      yield* workflows.resume(runId);
      yield* paused(runId, 2);
      assert.deepInclude(yield* failure, { code: "disconnected" });
      assert.notProperty(yield* failure, "unsure");
    }),
  );
});

it.effect(
  "a run stopped at its failure puts its message away, and the history says stopped",
  () => {
    const tracker = tracked();
    tracker.comments.failure = down("disconnected");
    return withAutomation(
      commenting(),
      tracker.service,
      Effect.fnUntraced(function* (id) {
        const workflows = yield* Workflows.Workflows;
        const runId = yield* openedIssue(tracker, "La page est vide");
        const { updatedAt: pausedAt } = yield* paused(runId, 1);
        assert.isNull((yield* told)[0]?.doneAt);
        assert.isTrue(yield* workflows.cancel(runId, undefined, { pausedAt }));
        assert.isString((yield* told)[0]?.doneAt);
        assert.deepInclude((yield* pageOf(id)).entries[0], { runId, status: "cancelled" });

        tracker.comments.failure = null;
        yield* workflows.resume(runId, { pausedAt });
        yield* workflows.resume(runId);
        yield* Effect.sleep("2 minutes");
        assert.strictEqual(tracker.comments.tried, 1);
        assert.strictEqual((yield* workflows.get(runId)).run.status, "cancelled");
      }),
    );
  },
);

const keyOf = (entry: AutomationHistoryEntry) =>
  entry.kind === "run" ? entry.runId : `event ${entry.id}`;

it.effect("a run a pause stopped has one line, whether its turn had come or not", () => {
  const tracker = tracked();
  return withAutomation(
    {
      trigger: { type: "issueOpened", project: "project-1" },
      steps: [
        { id: "tell", title: "", type: "notify", message: text("Vue") },
        { id: "ok", title: "", type: "approval", question: text("On continue ?") },
      ],
      links: [
        { from: "trigger", to: "tell" },
        { from: "tell", to: "ok" },
      ],
      whileRunning: "queue",
    },
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const runs = yield* AutomationRuns.AutomationRuns;
      const workflows = yield* Workflows.Workflows;
      const begun = yield* openedIssue(tracker, "Première");
      yield* workflows.waitFor(begun, (run) => run.detail === "ok");
      tracker.issues.push(
        issueOf({ key: "2", createdAt: "2026-12-23T09:03:00.000Z", title: "Deuxième" }),
        issueOf({ key: "3", createdAt: "2026-12-23T09:03:30.000Z", title: "Troisième" }),
      );
      yield* at("2026-12-23T09:04:00Z");
      yield* runs.sweep;
      yield* runs.setEnabled({ id, enabled: false });
      yield* workflows.cancel(begun, "Stopped by hand.");

      const { entries } = yield* pageOf(id);
      const lines = entries.flatMap((entry) =>
        entry.kind === "run"
          ? [
              {
                item: entry.item?.name,
                status: entry.status,
                pausedBeforeStart: entry.pausedBeforeStart ?? false,
                did: entry.did.map((each) => each.type),
              },
            ]
          : [],
      );
      assert.lengthOf(entries, 3);
      assert.sameDeepMembers(lines, [
        { item: "VEL-3", status: "cancelled", pausedBeforeStart: true, did: [] },
        { item: "VEL-2", status: "cancelled", pausedBeforeStart: true, did: [] },
        { item: "VEL-1", status: "cancelled", pausedBeforeStart: false, did: ["notify"] },
      ]);
      const history = yield* AutomationHistory.AutomationHistory;
      for (const entry of entries) {
        if (entry.kind !== "run") continue;
        const source = yield* history.run({ id, runId: entry.runId });
        assert.strictEqual(source.pausedBeforeStart, entry.pausedBeforeStart);
      }
    }),
  );
});

/** Runs of `id` that ended long ago, from `from` on, three to each second. */
const addRuns = Effect.fnUntraced(function* (id: AutomationId, from: number, count: number) {
  const sql = yield* SqlClient.SqlClient;
  const rows = Arr.makeBy(count, (index) => {
    const number = from + index;
    const started_at = DateTime.formatIso(
      DateTime.add(DateTime.makeUnsafe("2026-12-23T10:00:00Z"), {
        seconds: Math.floor(number / 3),
      }),
    );
    return {
      run_id: `past-${String(number * 7919).padStart(9, "0")}`,
      workflow: Automations.workflowName(id),
      version: 1,
      engine_tag: "none",
      idempotency_key: `past-${number}`,
      title: "",
      status: "completed",
      started_at,
      updated_at: started_at,
      ended_at: started_at,
    };
  });
  for (const some of Arr.chunksOf(rows, 1_000)) {
    yield* sql`INSERT INTO workflow_runs ${sql.insert(some)}`;
  }
});

it.effect("a page that ends on a place takes the new runs, and gives half once it is full", () =>
  withAutomation(
    commenting(),
    tracked().service,
    Effect.fnUntraced(function* (id) {
      const { page } = yield* AutomationHistory.AutomationHistory;
      yield* addRuns(id, 0, 30);
      const first = yield* page({ id, limit: 10 });
      const until = first.next!;
      const again = page({ id, until, limit: 20 });
      assert.deepStrictEqual((yield* again).entries, first.entries);
      assert.isNull((yield* again).next);

      // Some at the very second the page ends on, and up to the limit: still one page.
      yield* addRuns(id, 30, 10);
      const full = yield* again;
      assert.lengthOf(full.entries, 20);
      assert.isNull(full.next);
      assert.deepStrictEqual(full.entries.slice(10), first.entries);

      yield* addRuns(id, 40, 1);
      const top = yield* again;
      assert.lengthOf(top.entries, 10);
      const rest = yield* page({ id, before: top.next!, until, limit: 20 });
      assert.isNull(rest.next);
      const whole = yield* page({ id, limit: 21 });
      assert.deepStrictEqual([...top.entries, ...rest.entries], whole.entries);
      const older = yield* page({ id, before: until, limit: 100 });
      assert.lengthOf(older.entries, 20);
    }),
  ),
);

it.effect("five thousand runs are read page by page, each once, however full the history", () =>
  withAutomation(
    commenting(),
    tracked().service,
    Effect.fnUntraced(function* (id) {
      const { page } = yield* AutomationHistory.AutomationHistory;
      yield* addRuns(id, 0, 5_000);
      const seen = new Set<string>();
      let before: string | undefined;
      let pages = 0;
      do {
        const read = yield* page({ id, limit: 100, ...(before === undefined ? {} : { before }) });
        for (const entry of read.entries) {
          const key = automationHistoryPlace(entry);
          assert.isFalse(seen.has(key));
          seen.add(key);
        }
        pages += 1;
        before = read.next ?? undefined;
      } while (before !== undefined);
      assert.strictEqual(seen.size, 5_000);
      assert.strictEqual(pages, 50);
    }),
  ),
);

it.effect("a secret written in a step is withheld from the page of a run, and still used", () => {
  const tracker = tracked();
  tracker.comments.failure = down("unavailable");
  return withAutomation(
    commenting([{ text: `Clé : ${SECRET}, ` }, ...fromTrigger("title")]),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const history = yield* AutomationHistory.AutomationHistory;
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, "Bonjour");
      yield* paused(runId, 1);
      const before = yield* sql`SELECT graph_json FROM automation_versions`;
      const { graph } = yield* history.run({ id, runId });
      assert.notInclude(JSON.stringify(graph), SECRET);
      const written = commenting([{ text: `Clé : ${WITHHELD}, ` }, ...fromTrigger("title")]);
      assert.deepStrictEqual(graph, written);

      assert.deepStrictEqual(yield* sql`SELECT graph_json FROM automation_versions`, before);
      tracker.comments.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.strictEqual(
        [...tracker.issueComments.values()].flat()[0]?.body,
        `Clé : ${SECRET}, Bonjour`,
      );
    }),
  );
});

it.effect(
  "a service that gives no answer is named, and one that refuses is not called down",
  () => {
    const tracker = tracked();
    const failing = (reason: { readonly _tag: string; readonly status?: number }) =>
      new WorkflowForgeError({
        reason: "Could not comment on the issue",
        cause: new IssueOperationError({
          operation: "comment",
          detail: "Linear could not be reached.",
          cause: new IssueTrackerError({
            tracker: IssueTrackerKind.make("linear"),
            operation: "createComment",
            reason: "failed",
            detail: "Linear could not be reached.",
            cause: { _tag: "GraphQLClientError", reason },
          }),
        }),
      });
    tracker.comments.failure = failing({ _tag: "TransportError" });
    return withAutomation(
      commenting(),
      tracker.service,
      Effect.fnUntraced(function* (id) {
        const workflows = yield* Workflows.Workflows;
        const failure = Effect.map(pageOf(id), ({ entries: [line] }) =>
          line?.kind === "run" ? line.failed?.failure : undefined,
        );
        const runId = yield* openedIssue(tracker, "Bonjour");
        yield* paused(runId, 1);
        assert.deepInclude(yield* failure, {
          code: "unavailable",
          service: "linear",
          unsure: true,
        });
        tracker.comments.failure = failing({ _tag: "ResponseError", status: 200 });
        yield* workflows.resume(runId);
        yield* paused(runId, 2);
        assert.deepInclude(yield* failure, { code: "failed", service: "linear" });
      }),
    );
  },
);

it.effect("the history comes page by page, and a run keeps the version it was made of", () => {
  const saying = (last: string): AutomationGraph => ({
    trigger: { type: "manual" },
    steps: [
      { id: "one", title: "", type: "notify", message: text("un") },
      { id: "two", title: "", type: "notify", message: text(last) },
    ],
    links: [
      { from: "trigger", to: "one" },
      { from: "one", to: "two" },
    ],
  });
  return withAutomation(
    saying("v1"),
    fakeTracker().service,
    Effect.fnUntraced(function* (id) {
      const runs = yield* AutomationRuns.AutomationRuns;
      const workflows = yield* Workflows.Workflows;
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      for (let count = 0; count < 4; count++) {
        const { runId } = yield* launch({ id });
        yield* workflows.waitFor(runId, (run) => run.status === "completed");
      }
      yield* runs.noteCall(id, "refused", "Wrong signature.", "badSignature");
      yield* runs.noteCall(id, "refused", "Too many calls.", "tooManyCalls");
      yield* runs.noteCall(id, "duplicate", "Received again.", "duplicate");
      // At one same moment, only their names put them in order.
      yield* sql`UPDATE workflow_runs SET started_at = '2026-12-23T10:00:00.000Z'`;
      yield* sql`UPDATE automation_events SET last_at = '2026-12-23T10:00:00.000Z' WHERE event_id > 1`;

      const whole = yield* pageOf(id, undefined, 100);
      assert.isNull(whole.next);
      assert.notProperty(whole, "eventsKept");
      assert.lengthOf(whole.entries, 7);
      const read: Array<AutomationHistoryEntry> = [];
      let before: string | undefined;
      for (let pages = 0; pages < 4; pages++) {
        const page = yield* pageOf(id, before, 2);
        assert.isAtMost(page.entries.length, 2);
        read.push(...page.entries);
        assert.strictEqual(page.next === null, pages === 3);
        before = page.next ?? undefined;
      }
      assert.deepStrictEqual(read.map(keyOf), whole.entries.map(keyOf));
      assert.strictEqual(new Set(read.map(keyOf)).size, 7);
      assert.deepStrictEqual(
        read
          .flatMap((entry) => (entry.kind === "event" ? [entry.event.about?.code] : []))
          .toSorted(),
        ["badSignature", "duplicate", "tooManyCalls"],
      );

      const old = read.find((entry) => entry.kind === "run");
      assert.deepInclude(old, {
        version: 1,
        did: [{ step: "one", type: "notify", count: 2 }],
      });
      const { draft } = yield* automations.get({ id });
      yield* automations.updateDraft({ id, revision: draft.revision, graph: saying("v2") });
      yield* automations.publish({ id, baseVersion: 1, revision: draft.revision + 1 });
      const history = yield* AutomationHistory.AutomationHistory;
      const source = yield* history.run({ id, runId: old?.kind === "run" ? old.runId : "" });
      assert.deepInclude(source, { version: 1, publishedVersion: 2 });
      assert.deepStrictEqual(source.graph.steps, saying("v1").steps);

      const gone = yield* Effect.flip(history.run({ id, runId: "none" }));
      assert.strictEqual(gone._tag, "AutomationRunError");

      // A draft that makes no sense any more takes nothing from the runs of a sound version.
      const input = { id, runId: old?.kind === "run" ? old.runId : "" };
      yield* sql`UPDATE automations SET draft_json = '{}'`;
      assert.deepStrictEqual(yield* history.run(input), source);
      assert.lengthOf((yield* pageOf(id, undefined, 100)).entries, 7);

      // The page of a run whose version makes no sense any more says that, not that it is gone.
      yield* sql`UPDATE automation_versions SET graph_json = '{}' WHERE version = 1`;
      const unreadable = yield* Effect.flip(history.run(input));
      assert.deepInclude(unreadable, { _tag: "AutomationStorageError", unreadable: true });
    }),
  );
});

it.effect("the history says where an issue was moved, and what a waiting run waits on", () => {
  const tracker = tracked();
  const issue = { type: "issue", project: "project-1", issue: fromTrigger("url") } as const;
  return withAutomation(
    {
      trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
      steps: [
        { ...issue, id: "move", title: "", action: "setState", state: "Todo" },
        { ...issue, id: "rank", title: "", action: "setPriority", priority: "high" },
        { id: "rest", title: "", type: "wait", duration: { amount: 1, unit: "days" } },
      ],
      links: [
        { from: "trigger", to: "move" },
        { from: "move", to: "rank" },
        { from: "rank", to: "rest" },
      ],
    },
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* workflows.waitFor(runId, (run) => run.detail === "rest");
      const [line] = (yield* pageOf(id)).entries;
      assert.deepInclude(line, {
        status: "waiting",
        at: "rest",
        atType: "wait",
        did: [
          { step: "move", type: "issue", action: "setState", count: 1, to: "Todo" },
          { step: "rank", type: "issue", action: "setPriority", count: 1, to: "high" },
        ],
      });
    }),
  );
});

it.effect("a start turned away says which issue, and a streak of several says none", () => {
  const tracker = tracked();
  return withAutomation(
    {
      trigger: { type: "issueOpened", project: "project-1" },
      steps: [{ id: "ok", title: "", type: "approval", question: text("On continue ?") }],
      links: [{ from: "trigger", to: "ok" }],
      whileRunning: "skip",
    },
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const runs = yield* AutomationRuns.AutomationRuns;
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "Première");
      yield* workflows.waitFor(runId, (run) => run.status === "waiting");
      const events = Effect.map(pageOf(id), (page) =>
        page.entries.flatMap((entry) =>
          entry.kind === "event" ? [{ about: entry.event.about, count: entry.event.count }] : [],
        ),
      );
      tracker.issues.push(
        issueOf({ key: "2", createdAt: "2026-12-23T09:03:00.000Z", title: "Deuxième" }),
      );
      yield* at("2026-12-23T09:04:00Z");
      yield* runs.sweep;
      assert.deepStrictEqual(yield* events, [
        {
          about: {
            code: "running",
            item: {
              name: "VEL-2",
              title: "Deuxième",
              url: "https://linear.app/atelier/issue/VEL-2",
            },
          },
          count: 1,
        },
      ]);
      tracker.issues.push(issueOf({ key: "3", createdAt: "2026-12-23T09:05:00.000Z" }));
      yield* at("2026-12-23T09:06:00Z");
      yield* runs.sweep;
      assert.deepStrictEqual(yield* events, [{ about: { code: "running" }, count: 2 }]);
    }),
  );
});

it.effect("a pause that cannot stop a waiting run says so as data", () => {
  const tracker = tracked();
  return withAutomation(
    {
      trigger: { type: "issueOpened", project: "project-1" },
      steps: [{ id: "ok", title: "", type: "approval", question: text("On continue ?") }],
      links: [{ from: "trigger", to: "ok" }],
      whileRunning: "queue",
    },
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const runs = yield* AutomationRuns.AutomationRuns;
      const workflows = yield* Workflows.Workflows;
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, "Première");
      yield* workflows.waitFor(runId, (run) => run.status === "waiting");
      tracker.issues.push(
        issueOf({ key: "2", createdAt: "2026-12-23T09:03:00.000Z", title: "Deuxième" }),
        issueOf({ key: "3", createdAt: "2026-12-23T09:03:30.000Z", title: "Troisième" }),
      );
      yield* at("2026-12-23T09:04:00Z");
      yield* runs.sweep;
      const [second, third] = (yield* workflows.list())
        .filter((run) => run.runId !== runId)
        .map((run) => run.runId);
      yield* sql`
        CREATE TRIGGER stuck BEFORE UPDATE OF status ON workflow_runs
        WHEN NEW.status = 'cancelled' AND NEW.title LIKE '%never%'
        BEGIN SELECT RAISE(ABORT, 'no'); END
      `;
      yield* sql`UPDATE workflow_runs SET title = 'never' WHERE run_id = ${second!}`;
      yield* runs.setEnabled({ id, enabled: false });
      const events = (yield* pageOf(id)).entries.flatMap((entry) =>
        entry.kind === "event" ? [[entry.event.kind, entry.event.about?.code]] : [],
      );
      assert.deepStrictEqual(events, [["failed", "notStopped"]]);
      const ends = yield* Effect.forEach([second!, third!], (each) => workflows.get(each));
      assert.deepStrictEqual(
        ends.map((end) => end.run.status),
        ["waiting", "cancelled"],
      );
    }),
  );
});

it.effect("a secret of the server is in nothing a run shows or keeps of what it did", () => {
  const tracker = tracked();
  tracker.comments.failure = new WorkflowForgeError({
    reason: `Refused with ${SECRET}.`,
    trouble: "disconnected",
    service: "linear",
  });
  return withAutomation(
    commenting([{ text: "Vu : " }, ...fromTrigger("title")]),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const sql = yield* SqlClient.SqlClient;
      const history = yield* AutomationHistory.AutomationHistory;
      const runs = yield* AutomationRuns.AutomationRuns;
      const runId = yield* openedIssue(tracker, `Ma clé ${SECRET}`);
      yield* workflows.waitFor(runId, (run) => run.status === "paused");
      yield* runs.noteCall(id, "refused", "Wrong signature.", "badSignature");
      const shown = Effect.gen(function* () {
        return {
          page: yield* pageOf(id),
          source: yield* history.run({ id, runId }),
          inbox: yield* inboxNow,
          run: yield* workflows.get(runId),
          list: yield* workflows.list(),
          events: yield* runs.events({ id }),
          examples: yield* runs.examples({ id }),
        };
      });
      const stopped = yield* shown;
      assert.notInclude(JSON.stringify(stopped), SECRET);
      // Withheld, not dropped: the rest of the text is still there to copy.
      const line = stopped.page.entries.find((entry) => entry.kind === "run");
      assert.strictEqual(line?.failed?.failure?.writes, `Vu : Ma clé ${WITHHELD}`);

      tracker.comments.failure = null;
      yield* workflows.resume(runId);
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.notInclude(JSON.stringify(yield* shown), SECRET);
      // The run itself goes on with the text as it is.
      assert.strictEqual(
        [...tracker.issueComments.values()].flat()[0]?.body,
        `Vu : Ma clé ${SECRET}`,
      );
      const kept = [
        ...(yield* sql`SELECT detail, failure_json, result_json, said FROM workflow_steps`),
        ...(yield* sql`SELECT title, detail, subject_json FROM workflow_runs`),
        ...(yield* sql`SELECT title FROM workflow_run_references`),
        ...(yield* sql`SELECT body_json FROM automation_inbox`),
        ...(yield* sql`SELECT reason, about_json FROM automation_events`),
      ];
      assert.isAbove(kept.length, 3);
      assert.notInclude(JSON.stringify(kept), SECRET);
    }),
  );
});

it.effect(
  "a request to approve withholds what it names, and what it approves uses the real text",
  () => {
    const tracker = tracked();
    const { issues } = tracker.service;
    const forge = WorkflowForge.of({
      ...tracker.service,
      issues: {
        ...issues,
        read: (address) =>
          Effect.map(issues.read(address), (detail) => ({
            ...detail,
            states: [...detail.states, { name: SECRET, category: "open" as const }],
          })),
      },
    });
    return withAutomation(
      {
        trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
        steps: [
          { id: "ok", title: "", type: "approval", question: text("On continue ?") },
          {
            id: "move",
            title: "",
            type: "issue",
            action: "setState",
            project: "project-1",
            issue: fromTrigger("url"),
            state: SECRET,
          },
          { id: "next", title: "", type: "workflow", workflow: `sort-${SECRET}` },
          { id: "study", title: "", type: "bot", bot: `hugo-${SECRET}`, brief: text("Trie") },
        ],
        links: [
          { from: "trigger", to: "ok" },
          { from: "ok", to: "move", branch: "yes" },
          { from: "move", to: "next" },
          { from: "next", to: "study" },
        ],
      },
      forge,
      Effect.fnUntraced(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const workflows = yield* Workflows.Workflows;
        const sql = yield* SqlClient.SqlClient;
        const runId = yield* openedIssue(tracker, `Ma clé ${SECRET}`);
        yield* workflows.waitFor(runId, (run) => run.detail === "ok");
        const asked = Effect.map(inboxNow, (items) =>
          items.find((item) => item.kind === "approval"),
        );
        const named = {
          issues: [
            {
              tracker: "linear",
              name: "VEL-1",
              title: `Ma clé ${WITHHELD}`,
              url: "https://linear.app/atelier/issue/VEL-1",
              changes: [{ step: "move", action: "setState", value: WITHHELD }],
            },
          ],
          botsAfter: [{ id: `hugo-${WITHHELD}` }],
          workflowsAfter: [`sort-${WITHHELD}`],
        };
        const item = yield* asked;
        assert.deepInclude(item, named);
        const kept = yield* sql`SELECT body_json FROM automation_inbox`;
        assert.include(JSON.stringify(kept), WITHHELD);
        assert.notInclude(JSON.stringify(kept), SECRET);

        // As a server from before kept it.
        yield* sql`UPDATE automation_inbox SET body_json = replace(body_json, ${WITHHELD}, ${SECRET})`;
        assert.deepStrictEqual(yield* asked, item);

        yield* runs.answer({ id: item!.id, approve: true }, { label: "test", sessionId: "test" });
        yield* workflows.waitFor(runId, (run) => run.status === "paused");
        assert.deepStrictEqual(tracker.states, [SECRET]);
      }),
    );
  },
);

it.effect("the history names the bot that worked, when it is one", () => {
  const tracker = tracked();
  const bot = { title: "", type: "bot", brief: text("Trie") } as const;
  return withAutomation(
    {
      trigger: { type: "issueOpened", project: "project-1" },
      steps: [
        { id: "ok", title: "", type: "approval", question: text("On continue ?") },
        { ...bot, id: "first", bot: "hugo" },
        { ...bot, id: "second", bot: "hugo" },
        { ...bot, id: "third", bot: "lea" },
      ],
      links: [
        { from: "trigger", to: "ok" },
        { from: "ok", to: "first", branch: "yes" },
        { from: "first", to: "second" },
        { from: "second", to: "third" },
      ],
    },
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* workflows.waitFor(runId, (run) => run.detail === "ok");
      const worked = Effect.fnUntraced(function* (name: string) {
        yield* sql`
          INSERT INTO workflow_steps (run_id, name, kind, status, attempts, started_at)
          VALUES (${runId}, ${name}, 'agent', 'completed', 1, '2026-12-23T10:00:00.000Z')
        `;
        const [line] = (yield* pageOf(id)).entries;
        return line?.kind === "run" ? line.did : [];
      });
      const did = { step: "first", type: "bot" };
      assert.deepStrictEqual(yield* worked("first"), [{ ...did, count: 1, bot: "hugo" }]);
      assert.deepStrictEqual(yield* worked("second"), [{ ...did, count: 2, bot: "hugo" }]);
      assert.deepStrictEqual(yield* worked("third"), [{ ...did, count: 3 }]);
    }),
  );
});

it.effect("a comment left empty is not told as written", () => {
  const tracker = tracked();
  return withAutomation(
    commenting(fromTrigger("closedAt")),
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* workflows.waitFor(runId, (run) => run.status === "completed");
      assert.strictEqual(tracker.comments.tried, 0);
      const [line] = (yield* pageOf(id)).entries;
      assert.deepInclude(line, { kind: "run", runId, did: [] });
    }),
  );
});

it.effect("a secret that two parts of a question make together is withheld", () => {
  const tracker = tracked();
  const [start, end] = [SECRET.slice(0, 12), SECRET.slice(12)];
  return withAutomation(
    {
      trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
      steps: [
        {
          id: "ok",
          title: "",
          type: "approval",
          question: [{ text: `Send ${start}` }, ...fromTrigger("title")],
        },
      ],
      links: [{ from: "trigger", to: "ok" }],
    },
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* openedIssue(tracker, end);
      yield* workflows.watch.pipe(
        Stream.filter((list) => list.questions.length > 0),
        Stream.take(1),
        Stream.runDrain,
      );
      const asked = (yield* inboxNow).flatMap((item) =>
        item.kind === "approval" ? [item.asked] : [],
      );
      assert.deepStrictEqual(asked, [{ title: `Send ${WITHHELD}`, titleFrom: "issue", body: [] }]);
    }),
  );
});

it.effect("a secret in what an older server kept comes out nowhere a run is told", () => {
  const tracker = tracked();
  return withAutomation(
    {
      trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
      steps: [
        { id: "say", title: "", type: "notify", message: fromTrigger("title") },
        { id: "ok", title: "", type: "approval", question: fromTrigger("title") },
      ],
      links: [
        { from: "trigger", to: "say" },
        { from: "say", to: "ok" },
      ],
    },
    tracker.service,
    Effect.fnUntraced(function* (id) {
      const automations = yield* Automations.Automations;
      const workflows = yield* Workflows.Workflows;
      const runs = yield* AutomationRuns.AutomationRuns;
      const history = yield* AutomationHistory.AutomationHistory;
      const hub = yield* MilestoneHub.MilestoneHub;
      const sql = yield* SqlClient.SqlClient;
      const runId = yield* openedIssue(tracker, SECRET);
      yield* workflows.watch.pipe(
        Stream.filter((list) => list.questions.length > 0),
        Stream.take(1),
        Stream.runDrain,
      );

      const url = `https://linear.app/atelier/issue/VEL-1?key=${SECRET}`;
      const item = { name: SECRET, title: SECRET, url };
      const failure = { code: "missingState", account: SECRET, name: SECRET, writes: SECRET };
      const subject = { kind: "note", key: SECRET, address: { at: SECRET }, title: SECRET, url };
      const pullRequest = { host: "github.com", repository: SECRET, number: 7, projectId: "p" };
      const quoted = JSON.stringify(SECRET);
      // Held, so the engine leaves it as it is while it is read.
      yield* sql`
        UPDATE workflow_runs SET status = 'paused', held = 1, title = ${SECRET}, detail = ${SECRET},
          result_json = ${quoted}, tags_json = ${`[${quoted}]`}, subject_url = 'https://a.example',
          subject_json = ${JSON.stringify(subject)}
      `;
      yield* sql`
        UPDATE workflow_steps SET detail = ${SECRET}, result_json = ${quoted}, said = ${SECRET}
      `;
      yield* sql`
        UPDATE workflow_steps SET status = 'failed', failure_json = ${JSON.stringify(failure)}
        WHERE name LIKE 'ok%'
      `;
      const answers = JSON.stringify({ answers: { note: SECRET } });
      yield* sql`
        INSERT INTO workflow_steps (run_id, name, kind, status, started_at, result_json)
        VALUES (${runId}, 'bot/uses', 'step', 'completed', '2026-12-23T09:02:00.000Z', ${answers})
      `;
      const botGraph: AutomationGraph = {
        trigger: { type: "manual" },
        steps: [
          { id: "bot", title: "", type: "bot", bot: "hugo", brief: text("Trie") },
          {
            id: "say",
            title: "",
            type: "notify",
            message: [{ ref: { step: "bot", path: ["answers", "note"] } }],
          },
        ],
        links: [
          { from: "trigger", to: "bot" },
          { from: "bot", to: "say" },
        ],
      };
      yield* sql`
        INSERT INTO workflow_run_references (
          run_id, kind, key, address_json, title, url, state, steps_json, origin, noted_at
        ) VALUES (${runId}, 'pullRequest', ${SECRET}, ${JSON.stringify(pullRequest)}, ${SECRET},
          ${url}, ${SECRET}, '["say"]', 'step', '2026-12-23T09:02:00.000Z')
      `;
      yield* sql`
        INSERT INTO automation_events (
          automation_id, kind, reason, about_json, first_at, last_at, count
        ) VALUES (${id}, 'skipped', ${SECRET}, ${JSON.stringify({ code: "label", name: SECRET, item })},
          '2026-12-23T09:02:00.000Z', '2026-12-23T09:02:00.000Z', 1)
      `;
      const about = { name: SECRET, url };
      yield* sql`
        UPDATE automation_inbox SET body_json = json_set(
          replace(body_json, ${WITHHELD}, ${SECRET}), '$.about', json(${JSON.stringify(about)})
        )
      `;
      const failed = { kind: "runFailed", stepTitle: "", tries: 1, failure, about: item };
      yield* sql`
        INSERT INTO automation_inbox (
          item_id, automation_id, run_id, step, kind, body_json, created_at
        ) VALUES ('f', ${id}, ${runId}, 'ok', 'runFailed', ${JSON.stringify(failed)},
          '2026-12-23T09:02:00.000Z')
      `;
      yield* workflows.storeSet("cursor", { last: SECRET });
      yield* workflows.storeSet(`seen ${SECRET}`, 1);

      const { graph } = (yield* automations.find({ id })).draft;
      const [hook] = yield* workflows.hooks;
      const [hookId = "", token = ""] = (hook?.path ?? "").split("/").slice(-2);
      const request = { method: "POST", headers: {}, query: "", body: "" };
      const refusedRead = <A, E>(read: Effect.Effect<A, E>) =>
        Effect.gen(function* () {
          tracker.reads.failure = new WorkflowForgeError({ reason: `Refused with ${SECRET}.` });
          const error = yield* Effect.flip(read);
          tracker.reads.failure = null;
          return error;
        });
      const one = "https://linear.app/atelier/issue/VEL-1";
      const toRun = yield* triedRun({ id, item: one });
      const told = {
        automationsList: JSON.stringify(yield* automations.list),
        automationsHistory: JSON.stringify(yield* pageOf(id)),
        automationsRun: JSON.stringify(yield* history.run({ id, runId })),
        automationsEvents: JSON.stringify(yield* runs.events({ id })),
        automationsExamples: JSON.stringify(yield* runs.examples({ id })),
        automationsTry: JSON.stringify(yield* runs.tryIt({ id, graph })),
        automationsTryLastAnswers: JSON.stringify(yield* runs.tryIt({ id, graph: botGraph })),
        automationsTryRefused: JSON.stringify(
          yield* refusedRead(runs.tryIt({ id, graph, item: one })),
        ),
        automationsRunNowRefused: JSON.stringify(yield* refusedRead(runs.runNow(toRun, "test"))),
        automationsInbox: JSON.stringify(yield* inboxNow),
        workflowsGet: JSON.stringify(yield* workflows.get(runId)),
        workflowsList: JSON.stringify(yield* workflows.list()),
        workflowsAbout: JSON.stringify(yield* workflows.about({ subject: "https://a.example" })),
        workflowsQuestions: JSON.stringify(yield* workflows.questions),
        workflowsSubscribe: JSON.stringify(
          yield* workflows.watch.pipe(Stream.take(1), Stream.runCollect),
        ),
        workflowsStored: JSON.stringify(yield* workflows.stored("")),
        workflowHookRefused: JSON.stringify(
          yield* Effect.flip(workflows.deliver({ hookId, token, request })),
        ),
        milestones: JSON.stringify(
          yield* Effect.andThen(workflows.cancel(runId, SECRET), hub.recent()),
        ),
      };
      assert.deepStrictEqual(
        Object.entries(told).flatMap(([exit, said]) => (said.includes(SECRET) ? [exit] : [])),
        [],
      );

      // A list shows the start of a long result: cut in the middle of a secret, it holds none of it.
      const long = JSON.stringify({ note: `${"-".repeat(280)}${SECRET}${"-".repeat(2000)}` });
      yield* sql`UPDATE workflow_runs SET result_json = ${long}`;
      const listed = yield* workflows.watch.pipe(Stream.take(1), Stream.runCollect);
      assert.include(JSON.stringify(listed), "-".repeat(280));
      assert.notInclude(JSON.stringify(listed), SECRET.slice(0, 5));
      // It did reach each of them.
      assert.deepStrictEqual(
        Object.entries(told).flatMap(([exit, said]) => (said.includes(WITHHELD) ? [] : [exit])),
        [],
      );
    }),
  );
});

/** Starts `asking` and lets it through to its question. */
const asked = Effect.gen(function* () {
  const workflows = yield* Workflows.Workflows;
  const random = yield* SecureRandom.SecureRandom;
  const { runId } = yield* workflows.start(
    "asking",
    {},
    { idempotencyKey: yield* random.uuidV4() },
  );
  yield* workflows.signal({ runId, wait: "go" }, null, { id: `go:${runId}` });
  yield* workflows.waitFor(runId, (run) => run.status === "waiting" && run.detail === "pick");
  return runId;
});

it.effect(
  "a choice told with its secret withheld is answered as told, and the run gets its text",
  () =>
    withAutomation(
      commenting(),
      tracked().service,
      Effect.fnUntraced(function* () {
        const workflows = yield* Workflows.Workflows;
        const done = (runId: string) =>
          workflows.waitFor(runId, (run) => run.status === "completed");
        received.length = 0;

        const byButton = yield* asked;
        const [question] = yield* workflows.questions;
        const { choices } = question!.request as { readonly choices: ReadonlyArray<string> };
        assert.notInclude(JSON.stringify(question), "planted");
        yield* workflows.answer(byButton, "pick", { choice: choices[0]! });
        yield* done(byButton);

        const bySignal = yield* asked;
        const address = { runId: bySignal, wait: "pick" };
        const refusals = [
          yield* Effect.flip(workflows.answer(bySignal, "pick", { choice: choices[1]! })),
          yield* Effect.flip(workflows.signal(address, { choice: choices[1]! }, { id: "a" })),
          yield* Effect.flip(workflows.answer(bySignal, "pick", { choice: "Something else" })),
          yield* Effect.flip(workflows.signal(address, { choice: "Something else" }, { id: "b" })),
        ];
        assert.include(refusals[0]!.message, `"Drop ${WITHHELD}" needs a reason`);
        assert.include(refusals[2]!.message, "does not fit");
        assert.notInclude(refusals.map((refusal) => refusal.message).join(), "planted");
        yield* workflows.signal(address, { choice: choices[1]!, reason: "Old" }, { id: "c" });
        yield* done(bySignal);

        // Two choices read the same: neither is picked, and the full text still says which.
        const unclear = yield* asked;
        assert.strictEqual(choices[2], choices[3]);
        const refused = yield* Effect.flip(
          workflows.answer(unclear, "pick", { choice: choices[2]! }),
        );
        assert.include(refused.message, "read the same");
        assert.strictEqual((yield* workflows.get(unclear)).run.status, "waiting");
        yield* workflows.answer(unclear, "pick", { choice: REPLACE_OTHER });
        yield* done(unclear);

        // Sent before the question is asked, it is kept and read as told too.
        const { runId: early } = yield* workflows.start("asking", {}, { idempotencyKey: "early" });
        yield* workflows.waitFor(early, (run) => run.detail === "go");
        const kept = yield* workflows.signal(
          { runId: early, wait: "pick" },
          { choice: choices[0]! },
          { id: "early" },
        );
        assert.strictEqual(kept, "buffered");
        yield* workflows.signal({ runId: early, wait: "go" }, null, { id: "early-go" });
        yield* done(early);

        assert.deepStrictEqual(received, [KEEP, DROP, REPLACE_OTHER, KEEP]);
      }),
    ),
);

it.effect("a stored value sent back with its secret withheld is refused, and stays as it was", () =>
  withAutomation(
    commenting(),
    tracked().service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const sql = yield* SqlClient.SqlClient;
      const rows = sql<{ readonly value_json: string }>`SELECT value_json FROM workflow_store`;
      yield* workflows.storeSet("tracker", { key: SECRET, every: 5 });
      const before = yield* rows;
      const [read] = yield* workflows.stored("tracker");
      const changed = { ...(read!.value as { readonly key: string }), every: 10 };
      const refused = yield* Effect.flip(workflows.storeSet("tracker", changed));
      assert.include(refused.message, "Nothing was saved");
      const named = yield* Effect.flip(workflows.storeSet("tracker", { [changed.key]: 1 }));
      assert.include(named.message, "Nothing was saved");
      assert.deepStrictEqual(yield* rows, before);
      yield* workflows.storeSet("tracker", { key: SECRET, every: 10 });
      assert.notDeepEqual(yield* rows, before);

      yield* workflows.storeSet(`seen ${SECRET}`, 1);
      const kept = yield* rows;
      const [{ key } = { key: "" }] = yield* workflows.stored("seen");
      assert.strictEqual(key, `seen ${WITHHELD}`);
      for (const change of [workflows.storeSet(key, 2), workflows.storeDelete(key)]) {
        assert.include((yield* Effect.flip(change)).message, "Nothing was changed");
      }
      assert.deepStrictEqual(yield* rows, kept);
      yield* workflows.storeDelete(`seen ${SECRET}`);
      assert.lengthOf(yield* workflows.stored("seen"), 0);
    }),
  ),
);

it.effect("a long reason is cut once its secrets are withheld, so no part of one is left", () => {
  const tracker = tracked();
  tracker.comments.failure = new WorkflowForgeError({
    reason: `${"-".repeat(1_990)}${SECRET}`,
    trouble: "disconnected",
    service: "linear",
  });
  return withAutomation(
    commenting(),
    tracker.service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const runId = yield* openedIssue(tracker, "La page est vide");
      yield* workflows.waitFor(runId, (run) => run.status === "paused");
      const failed = JSON.stringify(yield* workflows.get(runId));
      assert.include(failed, "-".repeat(1_900));
      assert.notInclude(failed, "plant");

      const { runId: waiting } = yield* workflows.start(
        "unreadable",
        {},
        { idempotencyKey: "unreadable" },
      );
      yield* workflows.waitFor(waiting, (run) => run.detail === "go");
      yield* workflows.signal({ runId: waiting, wait: "go" }, "no", { id: "unreadable" });
      const reopened = yield* workflows.watch.pipe(
        Stream.mapEffect(() => workflows.get(waiting)),
        Stream.filter((run) => JSON.stringify(run).includes("waits again")),
        Stream.take(1),
        Stream.runCollect,
      );
      assert.include(JSON.stringify(reopened), "-".repeat(1_900));
      assert.notInclude(JSON.stringify(reopened), "plant");
    }),
  );
});

it.effect("no reason a run goes on with, or is refused with, is cut through a secret", () =>
  withAutomation(
    commenting(),
    tracked().service,
    Effect.fnUntraced(function* () {
      const workflows = yield* Workflows.Workflows;
      const sql = yield* SqlClient.SqlClient;
      const begin = (name: string) =>
        Effect.map(workflows.start(name, {}, { idempotencyKey: name }), ({ runId }) => runId);
      const clean = (said: string, what: string) => {
        assert.include(said, "-".repeat(1_900), what);
        assert.notInclude(said, "plant", what);
      };

      const told = yield* begin("reasons");
      yield* workflows.waitFor(told, (run) => run.status === "completed");
      // As it is kept, for the run to use: not masked, so it holds no part of the secret either.
      const [row] = yield* sql<{ readonly result_json: string }>`
        SELECT result_json FROM workflow_runs WHERE run_id = ${told}
      `;
      const kept = JSON.parse(row!.result_json) as ReadonlyArray<string>;
      assert.lengthOf(kept, 4);
      for (const [at, reason] of kept.entries()) clean(reason, `reason ${at}`);

      for (const name of ["unstorable", "invoking", "broken"]) {
        const held = yield* begin(name);
        yield* workflows.waitFor(held, (run) => run.status === "paused");
        clean(JSON.stringify(yield* workflows.get(held)), name);
      }
      // What the engine keeps of how each step ended is not masked, for the run reads it back. It
      // may hold the secret whole, which a read withholds, and never a part, which none would.
      const replies = yield* sql<{ readonly payload: string }>`SELECT payload FROM cluster_replies`;
      for (const { payload } of replies) {
        const parts = payload.replaceAll(/-+/g, "-").replaceAll(SECRET, "");
        assert.notInclude(parts, "plant", "the journal");
      }

      const cancelled = yield* begin("messy");
      yield* workflows.waitFor(cancelled, (run) => run.detail === "go");
      yield* workflows.cancel(cancelled, "");
      const cleaned = yield* Effect.repeat(workflows.get(cancelled), {
        until: ({ steps }) => steps.some(({ status }) => status === "failed"),
        schedule: Schedule.spaced("1 second"),
      });
      clean(JSON.stringify(cleaned), "a cleanup");

      const refused = yield* Effect.flip(
        workflows.start("picky", { item: "" }, { idempotencyKey: "picky" }),
      );
      clean(refused.message, "a payload");

      const [hook] = yield* workflows.hooks;
      const [hookId = "", token = ""] = (hook?.path ?? "").split("/").slice(-2);
      const request = { method: "POST", headers: {}, query: "-".repeat(1_920), body: "" };
      const unread = yield* Effect.flip(workflows.deliver({ hookId, token, request }));
      clean(unread.message, "a call");
    }),
  ),
);
