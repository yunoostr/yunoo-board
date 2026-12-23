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
import * as SqlClient from "effect/sql/SqlClient";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import { runMigrations } from "../persistence/Migrations.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import * as WorkflowEngine from "../workflows/WorkflowEngine.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { automationDefinition } from "./automationWorkflow.ts";

const text = (value: string) => [{ text: value }];

const harness = Effect.fnUntraced(function* () {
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
