import {
  type AutomationGraph,
  AutomationId,
  canRestartAutomation,
  isAutomationUnreadable,
  SpaceId,
} from "@yunoo/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { unavailable, WorkflowForge } from "../workflows/WorkflowForge.ts";
import * as Automations from "./Automations.ts";

const layerWith = (automationsEnabled: boolean) =>
  Automations.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provide(ServerSettings.layerTest({ automationsEnabled })),
  );

const message = (text: string) => [{ text }];

// The owner's example, with inbox messages where the bot and the Linear steps come later.
const LINEAR: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [
    {
      id: "missing",
      title: "Il manque des infos ?",
      type: "condition",
      match: "all",
      rules: [{ left: message("oui"), operator: "equals", right: message("oui") }],
    },
    { id: "ask", title: "Poser les questions", type: "notify", message: message("Questions") },
    { id: "sort", title: "Ranger l'issue", type: "notify", message: message("Rangée") },
  ],
  links: [
    { from: "trigger", to: "missing" },
    { from: "missing", to: "ask", branch: "yes" },
    { from: "missing", to: "sort", branch: "no" },
  ],
};

const failureTag = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error._tag));

/** Stored graphs the schema refuses: no JSON, or JSON with a field missing or of another type. */
const UNREADABLE = [
  "no JSON",
  "",
  "{}",
  "[]",
  "null",
  "12",
  '"x"',
  '{"trigger":null}',
  '{"trigger":"x"}',
  '{"trigger":{"type":5}}',
  '{"trigger":{"type":["a"]}}',
  '{"trigger":{"type":"issueOpened","project":{"a":1}},"steps":[]}',
  '{"trigger":{"type":"issueOpened","project":5},"steps":[]}',
  '{"steps":["x"]}',
  '{"steps":"abc"}',
  '{"steps":{"a":{"type":"bot"}}}',
  '{"steps":[null]}',
  '{"steps":[{"type":3}]}',
  '{"steps":[{"type":"issue","project":["a"]}]}',
  '{"steps":[{"type":"issue","project":5}]}',
  "{'a':1}",
];

describe("Automations", () => {
  it.effect("reads back the graph it saved, identical", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const created = yield* automations.create({ name: "Tri des issues", graph: LINEAR });
      const read = yield* automations.get({ id: created.id });
      assert.deepStrictEqual(read.draft.graph, LINEAR);
      assert.deepStrictEqual(read.draft.problems, []);
      assert.strictEqual(read.publishedVersion, null);
      assert.strictEqual(read.published, null);
      const { automations: listed } = yield* automations.list;
      assert.deepStrictEqual(
        listed.map((automation) => automation.name),
        ["Tri des issues"],
      );
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("tells the space one was made in, and nothing for one made before spaces", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const spaceId = SpaceId.make("shop");
      yield* automations.create({ name: "Four", spaceId });
      yield* automations.create({ name: "Tri" });
      const { automations: listed } = yield* automations.list;
      assert.deepStrictEqual(
        Object.fromEntries(listed.map((each) => [each.name, "spaceId" in each && each.spaceId])),
        { Four: spaceId, Tri: false },
      );
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("finds an automation without asking for any project's services", () => {
    const asked: Array<string> = [];
    const forge = WorkflowForge.of({
      ...unavailable,
      issues: {
        ...unavailable.issues,
        servicesOf: (project) =>
          Effect.sync(() => {
            asked.push(project);
            return { issues: "linear", pullRequests: "github" };
          }),
        allServices: Effect.sync(() => {
          asked.push("*");
          return {};
        }),
      },
    });
    return Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const created = yield* automations.create({
        name: "Tri des issues",
        graph: { ...LINEAR, trigger: { type: "issueOpened", project: "atelier" } },
      });
      yield* automations.find({ id: created.id });
      assert.deepStrictEqual(asked, []);
      yield* automations.get({ id: created.id });
      assert.isAbove(asked.length, 0);
    }).pipe(
      Effect.provide(layerWith(true).pipe(Layer.provide(Layer.succeed(WorkflowForge, forge)))),
    );
  });

  it.effect("stays paused by the person, whichever pause is written last", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const { id } = yield* automations.create({ name: "Tri", graph: LINEAR });
      yield* automations.publish({ id, baseVersion: null, revision: 0 });
      const byPerson = automations.setEnabled({ id, enabled: false });
      const byStarts = automations.setEnabled({ id, enabled: false }, "starts");
      const pausedByStarts = Effect.map(automations.newest(id), (each) => each?.pausedByStarts);
      yield* automations.setEnabled({ id, enabled: true });
      yield* byStarts;
      assert.isTrue(yield* pausedByStarts);
      yield* byPerson;
      assert.isFalse(yield* pausedByStarts);
      yield* automations.setEnabled({ id, enabled: true });
      yield* byPerson;
      yield* byStarts;
      assert.isFalse(yield* pausedByStarts);
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("gives the versions to run, and names one that cannot be read", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const publish = Effect.fnUntraced(function* (name: string) {
        const { id } = yield* automations.create({ name, graph: LINEAR });
        yield* automations.publish({ id, baseVersion: null, revision: 0 });
        return id;
      });
      const kept = yield* publish("Tri");
      const broken = yield* publish("Relances");
      yield* sql`UPDATE automation_versions SET graph_json = '{}' WHERE automation_id = ${broken}`;
      const versions = yield* automations.runnable;
      assert.sameDeepMembers(
        versions.map((version) => [version.id, version.version, "graph" in version]),
        [
          [kept, 1, true],
          [broken, 1, false],
        ],
      );
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect.each(UNREADABLE)(
    "opens, lists and publishes again one whose version reads %s, and starts the others",
    (graph) =>
      Effect.gen(function* () {
        const automations = yield* Automations.Automations;
        const sql = yield* SqlClient.SqlClient;
        const live = Effect.fnUntraced(function* (name: string) {
          const { id } = yield* automations.create({ name, graph: LINEAR });
          yield* automations.publish({ id, baseVersion: null, revision: 0 });
          yield* automations.setEnabled({ id, enabled: true });
          return id;
        });
        const kept = yield* live("Tri");
        const broken = yield* live("Relances");
        yield* sql`
          UPDATE automation_versions SET graph_json = ${graph} WHERE automation_id = ${broken}
        `;
        const trigger = LINEAR.trigger?.type ?? "";
        const startingOn = Effect.map(automations.startingOn([trigger]), (versions) =>
          versions.map((version) => version.id),
        );
        assert.deepStrictEqual(yield* startingOn, [kept]);
        // Its line shows what the draft holds.
        const lines = (yield* automations.list).automations.map(({ trigger, steps }) => [
          trigger,
          steps,
        ]);
        assert.deepStrictEqual(lines[1], lines[0]);
        const opened = yield* automations.find({ id: broken });
        assert.isNull(opened.published);
        assert.strictEqual(opened.publishedVersion, 1);
        yield* automations.publish({
          id: broken,
          baseVersion: 1,
          revision: opened.draft.revision,
        });
        assert.sameMembers(yield* startingOn, [kept, broken]);
      }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("renames without a revision, so another window's next save is no conflict", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const created = yield* automations.create({ name: "Tri", graph: LINEAR });
      const at = created.draft.revision;
      const renamed = yield* automations.updateDraft({
        id: created.id,
        revision: at - 1,
        name: "Tri des issues",
      });
      assert.strictEqual(renamed.name, "Tri des issues");
      assert.strictEqual(renamed.draft?.revision, at);
      const saved = yield* automations.updateDraft({ id: created.id, revision: at, graph: LINEAR });
      assert.strictEqual(saved.draft?.revision, at + 1);
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("a draft nobody can read keeps it neither from a new name nor from its switch", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const { id } = yield* automations.create({ name: "Tri", graph: LINEAR });
      yield* automations.publish({ id, baseVersion: null, revision: 0 });
      yield* sql`UPDATE automations SET draft_json = '{}' WHERE automation_id = ${id}`;
      const on = yield* automations.setEnabled({ id, enabled: true });
      assert.isTrue(on.enabled);
      assert.notProperty(on, "draft");
      assert.deepStrictEqual(on.published, LINEAR);
      const renamed = yield* automations.updateDraft({ id, revision: 0, name: "Tri du lundi" });
      assert.strictEqual(renamed.name, "Tri du lundi");
      assert.isFalse((yield* automations.setEnabled({ id, enabled: false })).enabled);
      // Its draft is still what it was: a newer server may read it.
      const [row] = yield* sql<{ readonly draft: string }>`
        SELECT draft_json AS "draft" FROM automations WHERE automation_id = ${id}
      `;
      assert.strictEqual(row?.draft, "{}");
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("starts a draft again from the published version, only while nobody can read it", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const { id } = yield* automations.create({ name: "Tri", graph: LINEAR });
      const spoil = sql`UPDATE automations SET draft_json = '{}' WHERE automation_id = ${id}`;
      const unread = (canRestart: boolean) =>
        Effect.map(Effect.flip(automations.restartDraft({ id })), (error) => {
          assert.isTrue(isAutomationUnreadable(error));
          assert.strictEqual(canRestartAutomation(error), canRestart);
        });
      // Never published, there is nothing to start again from.
      yield* spoil;
      yield* unread(false);
      yield* sql`UPDATE automations SET draft_json = ${JSON.stringify(LINEAR)}`;
      yield* automations.publish({ id, baseVersion: null, revision: 0 });

      // Read again, or replaced from another window: what it holds is kept.
      const other = {
        ...LINEAR,
        trigger: { type: "time", weekdays: [1] },
      } satisfies AutomationGraph;
      yield* automations.updateDraft({ id, revision: 0, graph: other });
      const kept = yield* automations.restartDraft({ id });
      assert.deepStrictEqual([kept.draft.graph, kept.draft.revision], [other, 1]);

      yield* spoil;
      const refused = yield* Effect.flip(automations.get({ id }));
      assert.isTrue(canRestartAutomation(refused));
      const restarted = yield* automations.restartDraft({ id });
      assert.deepStrictEqual([restarted.draft.graph, restarted.draft.revision], [LINEAR, 2]);
      assert.deepStrictEqual([restarted.published, restarted.publishedVersion], [LINEAR, 1]);
      // A save made on the draft before is refused.
      const late = yield* failureTag(automations.updateDraft({ id, revision: 1, graph: other }));
      assert.strictEqual(late, "AutomationConflictError");

      // Neither can be read: nothing is written.
      yield* spoil;
      yield* sql`UPDATE automation_versions SET graph_json = '{}' WHERE automation_id = ${id}`;
      yield* unread(false);
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("saves an incomplete draft, and refuses to publish it", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const created = yield* automations.create({ name: "Point du lundi" });
      const saved = yield* automations.updateDraft({
        id: created.id,
        revision: created.draft.revision,
        graph: {
          trigger: { type: "time", weekdays: [1] },
          steps: [{ id: "tell", title: "Me prévenir", type: "notify", message: [] }],
          links: [{ from: "trigger", to: "tell" }],
        },
      });
      assert.deepStrictEqual(
        saved.draft?.problems.map((problem) => `${problem.step}:${problem.detail}`),
        ["trigger:time", "trigger:timeZone", "tell:message"],
      );
      const refused = yield* failureTag(
        automations.publish({
          id: created.id,
          baseVersion: null,
          revision: saved.draft?.revision ?? -1,
        }),
      );
      assert.strictEqual(refused, "AutomationGraphError");
      assert.strictEqual((yield* automations.get({ id: created.id })).publishedVersion, null);
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("keeps steps linked before the start is chosen, and publishes once it is", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const { id } = yield* automations.create({ name: "Point du lundi" });
      const save = (revision: number, graph: AutomationGraph) =>
        automations.updateDraft({ id, revision, graph });
      const publish = (baseVersion: number | null, revision: number) =>
        automations.publish({ id, baseVersion, revision });
      const unstarted = { ...LINEAR, trigger: null };
      yield* save(0, unstarted);
      const read = yield* automations.get({ id });
      assert.deepStrictEqual(read.draft.graph, unstarted);
      assert.deepStrictEqual(
        read.draft.problems.map(({ code }) => code),
        ["noTrigger"],
      );
      assert.strictEqual(yield* failureTag(publish(null, 1)), "AutomationGraphError");
      assert.strictEqual(
        yield* failureTag(automations.setEnabled({ id, enabled: true })),
        "AutomationNotPublishedError",
      );
      const broken = { ...unstarted, links: [...LINEAR.links, { from: "ask", to: "gone" }] };
      assert.strictEqual(yield* failureTag(save(1, broken)), "AutomationGraphError");

      yield* save(1, LINEAR);
      assert.deepStrictEqual((yield* publish(null, 2)).published, LINEAR);
      // Taken out again, the steps stay linked, and what runs stays as it was.
      const without = yield* save(2, unstarted);
      assert.deepStrictEqual([without.draft?.graph, without.published], [unstarted, LINEAR]);
      assert.strictEqual(yield* failureTag(publish(1, 3)), "AutomationGraphError");
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("refuses a draft the canvas cannot draw", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const refused = yield* failureTag(
        automations.create({
          name: "Boucle",
          graph: { ...LINEAR, links: [...LINEAR.links, { from: "ask", to: "missing" }] },
        }),
      );
      assert.strictEqual(refused, "AutomationGraphError");
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("refuses the second of two publications made from the same version", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const created = yield* automations.create({ name: "Tri", graph: LINEAR });
      const first = yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
      assert.strictEqual(first.publishedVersion, 1);
      assert.deepStrictEqual(first.published, LINEAR);

      const second = yield* failureTag(
        automations.publish({ id: created.id, baseVersion: null, revision: 0 }),
      );
      assert.strictEqual(second, "AutomationConflictError");

      // The draft changes freely; what was published stays as it was.
      const edited = yield* automations.updateDraft({
        id: created.id,
        revision: 0,
        graph: { ...LINEAR, steps: LINEAR.steps.slice(0, 2), links: LINEAR.links.slice(0, 2) },
      });
      assert.deepStrictEqual(edited.published, LINEAR);
      const stale = yield* failureTag(
        automations.updateDraft({ id: created.id, revision: 0, graph: LINEAR }),
      );
      assert.strictEqual(stale, "AutomationConflictError");

      const third = yield* automations.publish({
        id: created.id,
        baseVersion: 1,
        revision: edited.draft?.revision ?? -1,
      });
      assert.strictEqual(third.publishedVersion, 2);
      const sql = yield* SqlClient.SqlClient;
      const versions = yield* sql<{ readonly version: number }>`
        SELECT version FROM automation_versions ORDER BY version
      `;
      assert.deepStrictEqual(
        versions.map((row) => row.version),
        [1, 2],
      );
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("turns on only an automation that has a published version", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const created = yield* automations.create({ name: "Tri", graph: LINEAR });
      const early = yield* failureTag(automations.setEnabled({ id: created.id, enabled: true }));
      assert.strictEqual(early, "AutomationNotPublishedError");
      yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
      assert.isTrue((yield* automations.setEnabled({ id: created.id, enabled: true })).enabled);
      assert.isFalse((yield* automations.setEnabled({ id: created.id, enabled: false })).enabled);
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("lists what each one runs, how its last run went, and since when it is paused", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const created = yield* automations.create({ name: "Tri", graph: LINEAR });
      yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
      yield* automations.setEnabled({ id: created.id, enabled: true });
      // The draft starts at a time; what runs still starts by hand.
      yield* automations.updateDraft({
        id: created.id,
        revision: 0,
        graph: { ...LINEAR, trigger: { type: "interval", everyMinutes: 60 } },
      });
      const run = (id: string, status: string, startedAt: string, detail: string | null) => sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status, detail,
          started_at, updated_at, ended_at
        ) VALUES (
          ${id}, ${Automations.workflowName(created.id)}, 1, 'tag', ${id}, 'Tri', ${status},
          ${detail}, ${startedAt}, ${startedAt}, ${startedAt}
        )
      `;
      yield* run("old", "completed", "2026-12-22T09:00:00.000Z", null);
      yield* run("last", "stopped", "2026-12-23T09:00:00.000Z", "Linear refused the change.");
      yield* run("turned-down", "skipped", "2026-12-23T10:00:00.000Z", null);
      // The engine names a step's own parts after it: "sort/intent" is the step "sort".
      yield* sql`
        INSERT INTO workflow_steps (run_id, name, kind, status, started_at, ended_at)
        VALUES ('last', 'sort/intent', 'step', 'failed', '2026-12-23T09:00:00.000Z',
          '2026-12-23T09:00:00.000Z')
      `;
      const planned = (next: string) => sql`
        INSERT INTO automation_schedules (automation_id, trigger_json, next_at)
        VALUES (${created.id}, '{}', ${next})
      `;
      yield* planned("2026-12-28T08:00:00.000Z");
      const [listed] = (yield* automations.list).automations;
      assert.strictEqual(listed?.trigger, "manual");
      assert.deepStrictEqual(listed?.steps, ["condition", "notify"]);
      assert.deepStrictEqual(listed?.lastRun, {
        status: "stopped",
        startedAt: "2026-12-23T09:00:00.000Z",
        endedAt: "2026-12-23T09:00:00.000Z",
        detail: "Linear refused the change.",
        runId: "last",
        failedStep: "Ranger l'issue",
      });
      // Started by hand, it has no next time: not even the one its last trigger left.
      assert.isNull(listed?.nextRunAt);
      assert.isNull(listed?.pausedAt);
      // Nor does a new time show the old one's before it is planned.
      const { draft } = yield* automations.get({ id: created.id });
      yield* automations.publish({ id: created.id, baseVersion: 1, revision: draft.revision });
      assert.isNull((yield* automations.list).automations[0]?.nextRunAt);
      yield* planned("2026-12-29T08:00:00.000Z");
      assert.strictEqual(
        (yield* automations.list).automations[0]?.nextRunAt,
        "2026-12-29T08:00:00.000Z",
      );

      yield* automations.setEnabled({ id: created.id, enabled: false });
      const pausedAt = (yield* automations.list).automations[0]?.pausedAt;
      assert.isString(pausedAt);
      yield* automations.setEnabled({ id: created.id, enabled: false });
      assert.strictEqual((yield* automations.list).automations[0]?.pausedAt, pausedAt);
      yield* automations.setEnabled({ id: created.id, enabled: true });
      assert.isNull((yield* automations.list).automations[0]?.pausedAt);
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("deletes an automation with its versions", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const created = yield* automations.create({ name: "Tri", graph: LINEAR });
      yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
      yield* automations.delete({ id: created.id });
      const gone = yield* failureTag(automations.get({ id: created.id }));
      assert.strictEqual(gone, "AutomationNotFoundError");
      const sql = yield* SqlClient.SqlClient;
      assert.lengthOf(yield* sql`SELECT 1 FROM automation_versions`, 0);
      const missing = yield* failureTag(automations.delete({ id: AutomationId.make("nope") }));
      assert.strictEqual(missing, "AutomationNotFoundError");
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("refuses everything while they are off", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      assert.strictEqual(yield* failureTag(automations.list), "AutomationsDisabledError");
      assert.strictEqual(
        yield* failureTag(automations.create({ name: "Tri" })),
        "AutomationsDisabledError",
      );
    }).pipe(Effect.provide(layerWith(false))),
  );
});

it("names once each bot its steps wake, and those of this server apart", () => {
  const bot = (id: string, extra = {}) => ({ id, title: "", type: "bot" as const, ...extra });
  const shown = Automations.shownOf({
    ...LINEAR,
    steps: [
      ...LINEAR.steps,
      // The same name may be another bot on a linked machine.
      bot("far", { bot: "hugo", environment: "laptop" }),
      { id: "send", title: "", type: "prompt", prompt: "Report", bot: "hugo" },
      { id: "plain", title: "", type: "prompt", prompt: "Report" },
      bot("review", { bot: "lea" }),
      bot("again", { bot: "hugo" }),
      bot("not chosen"),
      bot("far again", { bot: "hugo", environment: "laptop" }),
    ],
  });
  assert.deepStrictEqual(shown.bots, ["hugo", "lea"]);
  assert.deepStrictEqual(shown.stepBots, [
    { bot: "hugo", environment: "laptop" },
    { bot: "hugo" },
    { bot: "lea" },
  ]);
  assert.deepStrictEqual(Automations.shownOf(LINEAR).stepBots, []);
  assert.deepStrictEqual(Automations.shownOf(LINEAR).bots, []);
});
