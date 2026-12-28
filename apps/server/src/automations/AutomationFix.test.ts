// A step a person corrects while its run is paused on it, from the real engine: only what they
// changed, for that run only, with the resume or not at all, and written once.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AUTOMATION_LIMITS,
  type AutomationGraph,
  type AutomationId,
  type AutomationStepValues,
  IssueOperationError,
  IssueTrackerKind,
} from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import { IssueTrackerError } from "@yunoo/source-control-core/server/IssueTracker";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { WITHHELD } from "../scheduledTasks/webhookUrlToken.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { makeStorageHealth, StorageHealth, UNSAVED } from "../workflows/storageWait.ts";
import * as WorkflowEngine from "../workflows/WorkflowEngine.ts";
import { answers, clientOf, hostedForge, HOSTS } from "../workflows/testing/hostedForge.ts";
import { type Issue, WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { issueReference, noteReference } from "../workflows/runReferences.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationFix from "./AutomationFix.ts";
import * as AutomationHistory from "./AutomationHistory.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { automationDefinition } from "./automationWorkflow.ts";
import { fakeTracker, issueOf } from "./testing/fakeTracker.ts";
import { noTasks } from "./testing/noTasks.ts";

const SECRET = "planted-9f27c1d4e8b05a63";
const text = (value: string) => [{ text: value }];
const fromTrigger = [{ ref: { step: "trigger", path: ["url"] } }];
const at = (iso: string) => TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(iso)));

const missing = new WorkflowForgeError({
  reason: "Could not read the issue",
  cause: new IssueOperationError({ operation: "read", reason: "not-found", detail: "no" }),
});
const failed = (said: { readonly detail: string; readonly refusal?: string }) =>
  new WorkflowForgeError({
    reason: "The tracker failed",
    cause: new IssueOperationError({
      operation: "comment",
      detail: said.detail,
      cause: new IssueTrackerError({
        tracker: IssueTrackerKind.make("linear"),
        operation: "comment",
        reason: "failed",
        ...said,
      }),
    }),
  });
const refusal = failed({ detail: "no", refusal: "The text is not valid." });

/** A tracker that turns some texts down and has lost some issues, as the services do. */
const tracked = () => {
  const tracker = fakeTracker();
  const gone = new Set<string>();
  /** Where the issues that changed project are now, by the address they had. */
  const moved = new Map<string, string>();
  /** What every read fails with. */
  const down = { with: null as WorkflowForgeError | null };
  /** Refuses the comments that hold this. */
  const refuses = { text: null as string | null, tried: 0 };
  /** Done as a comment is sent, once it is there, and as one that was refused is to be kept. */
  const around: Record<"before" | "after" | "noted", Effect.Effect<void>> = {
    before: Effect.void,
    after: Effect.void,
    noted: Effect.void,
  };
  const urlOf = (address: object) => ("url" in address ? String(address.url) : "");
  const there = (address: object) =>
    Effect.suspend(() => (gone.has(urlOf(address)) ? Effect.fail(missing) : Effect.void));
  const service = WorkflowForge.of({
    ...tracker.service,
    issues: {
      ...tracker.service.issues,
      read: (address) =>
        Effect.andThen(there(address), tracker.service.issues.read(address)).pipe(
          Effect.tap((detail) => noteReference(issueReference(detail, detail))),
          Effect.map((detail) => ({ ...detail, url: moved.get(detail.url) ?? detail.url })),
          Effect.mapError(() => missing),
          Effect.andThen((detail) => (down.with === null ? Effect.succeed(detail) : down.with)),
        ),
      comment: (address, body) =>
        Effect.gen(function* () {
          yield* there(address);
          refuses.tried += 1;
          if (refuses.text !== null && body.includes(refuses.text)) return yield* refusal;
          yield* around.before;
          yield* tracker.service.issues.comment(address, body);
          yield* around.after;
        }),
    },
  });
  const comments = () =>
    [...tracker.issueComments].flatMap(([url, all]) => all.map(({ body }) => ({ url, body })));
  return { ...tracker, gone, moved, down, refuses, around, comments, service };
};
type Tracked = ReturnType<typeof tracked>;

type Services =
  | AutomationFix.AutomationFix
  | AutomationHistory.AutomationHistory
  | AutomationInbox.AutomationInbox
  | AutomationRuns.AutomationRuns
  | Automations.Automations
  | SqlClient.SqlClient
  | Workflows.Workflows
  | Scope.Scope;

const storageIn = Effect.fnUntraced(function* (directory: string) {
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* files.writeFileString(path.join(directory, "tracker-token.bin"), SECRET);
  return Layer.mergeAll(Automations.layer, AutomationInbox.layer).pipe(
    Layer.provideMerge(Layer.merge(KnownSecrets.layer, MilestoneHub.layer)),
    Layer.provide(Layer.mock(ServerSecretStore.ServerSecretStore)({ directory })),
    Layer.provideMerge(SecureRandom.layerWebCrypto),
    Layer.provideMerge(ServerSettings.layerTest({ automationsEnabled: true })),
    Layer.provideMerge(NodeSqliteClient.layer({ filename: path.join(directory, "state.sqlite") })),
  );
});

/** A server up on what `directory` holds. */
const served = Effect.fnUntraced(function* <A, E>(
  directory: string,
  tracker: Tracked,
  use: Effect.Effect<A, E, Services>,
) {
  const forged = Layer.succeed(WorkflowForge, tracker.service);
  return yield* Effect.gen(function* () {
    const automations = yield* Automations.Automations;
    const inbox = yield* AutomationInbox.AutomationInbox;
    const definitions = (yield* automations.runnable).flatMap((version) =>
      "graph" in version
        ? [
            automationDefinition({
              ...version,
              inbox: {
                ...inbox,
                noteValues: (...input) =>
                  Effect.andThen(tracker.around.noted, inbox.noteValues(...input)),
              },
              tasks: noTasks,
              workflowOf: () => undefined,
            }),
          ]
        : [],
    );
    const server = Layer.mergeAll(
      AutomationRuns.layerTest,
      AutomationHistory.layer,
      AutomationFix.layer,
    ).pipe(
      Layer.provide(ManagedPolicy.layerTest()),
      Layer.provide(Digest.layerWebCrypto),
      Layer.provide(forged),
      Layer.provideMerge(
        WorkflowEngine.layer(definitions).pipe(
          Layer.provide(Layer.mock(WorkflowAgents)({})),
          Layer.provide(forged),
          Layer.provide(NodeCrypto.layer),
        ),
      ),
      Layer.provide(
        Layer.mock(WorkflowDefinitions)({
          health: Effect.succeed({ stopped: false, aside: new Map(), unread: false }),
        }),
      ),
      Layer.provide(Layer.succeed(StorageHealth, makeStorageHealth())),
    );
    return yield* Effect.provide(use, server);
  }).pipe(
    Effect.scoped,
    Effect.provide(yield* storageIn(directory)),
    // The engine shuts down on the clock, so time runs until the server is down.
    Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
  );
});

const newDirectory = Effect.flatMap(FileSystem.FileSystem, (files) =>
  files.makeTempDirectoryScoped({ prefix: "yunoo-fix-" }),
);

const automated = Effect.fnUntraced(function* <A, E>(
  graph: AutomationGraph,
  tracker: Tracked,
  use: (id: AutomationId) => Effect.Effect<A, E, Services>,
) {
  // Before the server is up: its own timers would go through every second of a longer jump.
  yield* at("2026-12-23T09:00:00Z");
  const directory = yield* newDirectory;
  const id = yield* Effect.gen(function* () {
    yield* runMigrations();
    const automations = yield* Automations.Automations;
    const created = yield* automations.create({ name: "Triage", graph });
    yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
    yield* automations.setEnabled({ id: created.id, enabled: true });
    return created.id;
  }).pipe(Effect.provide(yield* storageIn(directory)));
  return yield* served(directory, tracker, use(id));
});

const withAutomation = <A, E>(
  graph: AutomationGraph,
  tracker: Tracked,
  use: (id: AutomationId) => Effect.Effect<A, E, Services>,
) => automated(graph, tracker, use).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const ON = { project: "project-1", issue: fromTrigger } as const;
const graphOf = (...steps: AutomationGraph["steps"]): AutomationGraph => ({
  trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
  steps,
  links: steps.map((step, index) => ({ from: steps[index - 1]?.id ?? "trigger", to: step.id })),
});
const ask = (body: string): AutomationGraph["steps"][number] => ({
  id: "ask",
  title: "Poser les questions",
  type: "issue",
  action: "comment",
  ...ON,
  body: text(body),
});
const move = (state: string): AutomationGraph["steps"][number] => ({
  id: "move",
  title: "Ranger",
  type: "issue",
  action: "setState",
  ...ON,
  state,
});

/** An issue of the project, there before the automation was on. */
const other = (key: string): Issue =>
  issueOf({ key, createdAt: "2026-12-01T09:00:00.000Z", title: `Autre ${key}`, state: "Todo" });

/** The pause of the run an issue opened now starts. */
const pausedRun = Effect.fnUntraced(function* (tracker: Tracked, id: AutomationId) {
  const runs = yield* AutomationRuns.AutomationRuns;
  yield* runs.sweep;
  const opened = issueOf({ key: "1", createdAt: "2026-12-23T09:01:00.000Z", title: "Export vide" });
  tracker.issues.push(opened);
  yield* at("2026-12-23T09:02:00Z");
  yield* runs.sweep;
  const workflows = yield* Workflows.Workflows;
  const [run] = yield* workflows.list();
  return { id, runId: run!.runId, ...(yield* pauseOf(run!.runId)), opened };
});
const pauseOf = (runId: string, pauses = 1) =>
  Effect.flatMap(Workflows.Workflows, (workflows) =>
    workflows.waitFor(runId, (run) => run.status === "paused" && run.pauses === pauses),
  ).pipe(Effect.map(({ updatedAt }) => ({ pausedAt: updatedAt })));
const over = (runId: string) =>
  Effect.flatMap(Workflows.Workflows, (workflows) =>
    workflows.waitFor(runId, (run) => run.status === "completed"),
  );
const failureOf = (runId: string) =>
  Effect.flatMap(Workflows.Workflows, (workflows) => workflows.get(runId)).pipe(
    Effect.map(({ steps }) => steps.findLast((step) => step.status === "failed")?.failure),
  );

const resultOf = (runId: string, name: string) =>
  Effect.map(
    Effect.flatMap(Workflows.Workflows, (workflows) => workflows.get(runId)),
    ({ steps }) => steps.find((each) => each.name === name)?.result,
  );

it.effect("a refused comment is corrected for its run only, and the run goes on", () => {
  const tracker = tracked();
  tracker.refuses.text = "refusé";
  return withAutomation(
    graphOf(ask("Texte refusé"), move("Todo")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const { opened, ...pause } = yield* pausedRun(tracker, id);
      assert.deepInclude(yield* failureOf(pause.runId), { code: "refused", fixable: true });
      const known = yield* fixes.stepToFix(pause);
      assert.deepInclude(known, {
        step: "ask",
        project: "project-1",
        values: { item: opened.url, body: "Texte refusé" },
      });
      // The step is one of the version that runs, whatever became of the draft.
      const sql = yield* SqlClient.SqlClient;
      const [kept] = yield* sql<{ readonly draft: string }>`
        SELECT draft_json AS draft FROM automations
      `;
      yield* sql`UPDATE automations SET draft_json = '{}'`;
      assert.deepStrictEqual(yield* fixes.stepToFix(pause), known);
      yield* sql`UPDATE automations SET draft_json = ${kept?.draft ?? ""}`;
      assert.deepInclude(known.item, { name: "VEL-1", title: "Export vide" });
      assert.notProperty(known, "isApproved");

      const sent = { ...pause, step: "ask", values: { body: "Texte corrigé" } };
      assert.deepStrictEqual(yield* fixes.fixStep(sent), { problems: [] });
      yield* over(pause.runId);
      assert.deepStrictEqual(tracker.comments(), [{ url: opened.url, body: "Texte corrigé" }]);
      assert.strictEqual(tracker.issues.at(-1)?.state.name, "Todo");
      assert.deepStrictEqual(yield* resultOf(pause.runId, "move"), { state: "Todo" });

      const history = yield* AutomationHistory.AutomationHistory;
      const [line] = (yield* history.page({ id })).entries;
      assert.deepStrictEqual(
        line?.kind === "run" ? line.did.map(({ step, isFixed }) => [step, isFixed]) : [],
        [
          ["ask", true],
          ["move", undefined],
        ],
      );
      const source = yield* history.run({ id, runId: pause.runId });
      assert.deepStrictEqual(source.fixed, ["ask"]);
      assert.deepInclude(source.graph.steps[0], { body: text("Texte corrigé") });
      const { published } = yield* (yield* Automations.Automations).find({ id });
      assert.deepInclude(published?.steps[0], { body: text("Texte refusé") });
    }),
  );
});

it.effect("a step whose issue is gone is done on another one of its project", () => {
  const tracker = tracked();
  const [closed, elsewhere] = [
    { ...other("7"), state: { name: "Done", category: "closed" as const } },
    "https://linear.app/another/issue/OTH-1",
  ];
  const left = other("8");
  tracker.issues.push(closed, left);
  tracker.moved.set(left.url, elsewhere);
  tracker.gone.add(issueOf({ key: "1", createdAt: "" }).url);
  return withAutomation(
    graphOf(ask("Une question")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
      assert.deepInclude(yield* failureOf(pause.runId), { code: "missingItem", fixable: true });
      assert.notProperty(yield* fixes.stepToFix(pause), "item");

      assert.deepStrictEqual(yield* fixes.item({ ...pause, url: closed.url }), {
        item: {
          name: "VEL-7",
          title: "Autre 7",
          url: closed.url,
          service: "linear",
          isClosed: true,
        },
      });
      const refused = [
        [elsewhere, "otherProject"],
        [left.url, "otherProject"],
        ["https://linear.app/atelier/issue/VEL-404", "notFound"],
      ] as const;
      for (const [url, problem] of refused) {
        assert.deepStrictEqual(yield* fixes.item({ ...pause, url }), { item: null, problem });
        const result = yield* fixes.fixStep({ ...pause, step: "ask", values: { item: url } });
        assert.deepStrictEqual(result, { problems: [{ field: "item", code: problem }] });
      }
      const { run } = yield* (yield* Workflows.Workflows).get(pause.runId);
      assert.deepInclude(run, { status: "paused", updatedAt: pause.pausedAt });

      yield* fixes.fixStep({ ...pause, step: "ask", values: { item: closed.url } });
      yield* over(pause.runId);
      assert.deepStrictEqual(tracker.comments(), [{ url: closed.url, body: "Une question" }]);
      assert.deepInclude(yield* resultOf(pause.runId, "ask"), { corrected: { item: closed.url } });
      const history = yield* AutomationHistory.AutomationHistory;
      const [line] = (yield* history.page({ id })).entries;
      assert.strictEqual(line?.kind === "run" ? line.did[0]?.item?.name : null, "VEL-7");
    }),
  );
});

it.effect("a service that fails as an issue is chosen is not taken for a missing issue", () => {
  const tracker = tracked();
  tracker.gone.add(issueOf({ key: "1", createdAt: "" }).url);
  const { url } = other("7");
  tracker.issues.push(other("7"));
  return withAutomation(
    graphOf(ask("Une question")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
      tracker.down.with = failed({ detail: "HTTP 503" });
      assert.deepStrictEqual(yield* fixes.item({ ...pause, url }), {
        item: null,
        problem: "unread",
      });
    }),
  );
});

it.effect.each(HOSTS)(
  "a step takes an issue of its repository, renamed since at its host: $kind",
  (host) => {
    const tracker = tracked();
    tracker.gone.add(issueOf({ key: "1", createdAt: "" }).url);
    const renamed = answers(host, (below) =>
      below === "/issues/9" ? "/repos/private/vault/issues/3" : `/repos/me/renamed${below}`,
    );
    const addressOf = (key: number) => `https://${host.host}${host.address.issues}${key}`;
    return Effect.gen(function* () {
      const { forge } = yield* hostedForge(host, clientOf(renamed));
      const [listed] = yield* forge.issues.list({ project: "project-1", state: "open" });
      // Its comment goes to the fake tracker: GitCafe takes none.
      tracker.issues.push({ ...other("8"), url: listed!.url });
      const { owns } = forge.issues;
      const { issues } = tracker.service;
      const read: typeof issues.read = (address, options) =>
        "url" in address && address.url.includes(host.host)
          ? forge.issues.read(address, options)
          : issues.read(address, options);
      const service = WorkflowForge.of({ ...tracker.service, issues: { ...issues, owns, read } });
      yield* automated(
        graphOf(ask("Une question")),
        { ...tracker, service },
        Effect.fnUntraced(function* (id) {
          const fixes = yield* AutomationFix.AutomationFix;
          const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
          // What the listing shows, and the address from before the rename, are the same issue.
          for (const url of [listed!.url, addressOf(8)]) {
            assert.deepInclude((yield* fixes.item({ ...pause, url })).item, { url: listed!.url });
          }
          assert.deepStrictEqual(yield* fixes.item({ ...pause, url: addressOf(9) }), {
            item: null,
            problem: "otherProject",
          });
          const values = { item: listed!.url };
          assert.deepStrictEqual(yield* fixes.fixStep({ ...pause, step: "ask", values }), {
            problems: [],
          });
          yield* over(pause.runId);
          assert.deepStrictEqual(tracker.comments(), [{ url: listed!.url, body: "Une question" }]);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  },
);

it.effect.each([
  { gone: "issue", step: ask("Une question"), code: "missingItem" },
  { gone: "state", step: move("Fini"), code: "missingState" },
])("a missing $gone is told once, and is not tried again", ({ gone, step, code }) => {
  const tracker = tracked();
  if (gone === "issue") tracker.gone.add(issueOf({ key: "1", createdAt: "" }).url);
  return withAutomation(
    graphOf(step),
    tracker,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const { runId } = yield* pausedRun(tracker, id);
      const told = Effect.flatMap(AutomationInbox.AutomationInbox, (inbox) =>
        inbox.list.pipe(Stream.take(1), Stream.runCollect),
      ).pipe(Effect.map(([list]) => list!.items));
      const items = yield* told;
      assert.lengthOf(items, 1);
      assert.deepInclude(items[0], { kind: "runFailed", runId, step: step.id, doneAt: null });
      assert.deepInclude(yield* failureOf(runId), { code, fixable: true });

      yield* at("2026-12-23T12:00:00Z");
      yield* workflows.sweep;
      const { run } = yield* workflows.get(runId);
      assert.deepInclude(run, { status: "paused", pauses: 1, resumesAt: null });
      assert.deepStrictEqual(yield* told, items);
    }),
  );
});

it.effect("a step is done on the address the service gives, whichever a person entered", () => {
  const tracker = tracked();
  tracker.gone.add(issueOf({ key: "1", createdAt: "" }).url);
  const entered = other("8");
  const renamed = { ...entered, key: "WEB-8", url: "https://linear.app/atelier/issue/WEB-8" };
  tracker.issues.push(entered, renamed);
  tracker.moved.set(entered.url, renamed.url);
  return withAutomation(
    graphOf(ask("Une question")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
      yield* fixes.fixStep({ ...pause, step: "ask", values: { item: entered.url } });
      yield* over(pause.runId);
      assert.deepStrictEqual(tracker.comments(), [{ url: renamed.url, body: "Une question" }]);
    }),
  );
});

it.effect.each([
  { then: "resumes as it is", change: null, on: "1", written: "Texte corrigé" },
  { then: "changes the issue alone", change: "item", on: "7", written: "Texte corrigé" },
  { then: "puts the first text back", change: "body", on: "1", written: "Texte refusé" },
])(
  "a correction kept by a server that stopped before the step ran again is shown, and a person $then",
  ({ change, on, written }) => {
    const tracker = tracked();
    tracker.refuses.text = "refusé";
    tracker.issues.push(other("7"));
    return withAutomation(
      graphOf(ask("Texte refusé")),
      tracker,
      Effect.fnUntraced(function* (id) {
        const fixes = yield* AutomationFix.AutomationFix;
        const inbox = yield* AutomationInbox.AutomationInbox;
        const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
        tracker.refuses.text = null;
        yield* inbox.fix(id, pause.runId, "ask", { body: "Texte corrigé" });
        const shown = (yield* fixes.stepToFix(pause)).values.body;
        const values =
          change === null
            ? {}
            : change === "item"
              ? { item: other("7").url }
              : { body: "Texte refusé" };
        assert.deepStrictEqual(yield* fixes.fixStep({ ...pause, step: "ask", values }), {
          problems: [],
        });
        yield* over(pause.runId);
        assert.deepStrictEqual(
          { shown, written: tracker.comments() },
          { shown: "Texte corrigé", written: [{ url: other(on).url, body: written }] },
        );
      }),
    );
  },
);

/**
 * A step corrected on a server killed `when` its comment is sent, then what `use` finds on the one
 * that starts on the database it left.
 */
const killedOnFix = Effect.fnUntraced(
  function* <A, E>(
    tracker: Tracked,
    when: "before" | "after",
    use: (pause: Effect.Success<ReturnType<typeof pausedRun>>) => Effect.Effect<A, E, Services>,
  ) {
    const path = yield* Path.Path;
    const left = yield* newDirectory;
    tracker.refuses.text = "refusé";
    const pause = yield* automated(
      graphOf(ask("Texte refusé")),
      tracker,
      Effect.fnUntraced(function* (id) {
        const fixes = yield* AutomationFix.AutomationFix;
        const sql = yield* SqlClient.SqlClient;
        const paused = yield* pausedRun(tracker, id);
        const { opened: _opened, ...pausedAt } = paused;
        // What a killed server leaves is what it had saved by then.
        tracker.around[when] = sql`VACUUM INTO ${path.join(left, "state.sqlite")}`.pipe(
          Effect.orDie,
          Effect.asVoid,
        );
        yield* fixes.fixStep({ ...pausedAt, step: "ask", values: { body: "Texte corrigé" } });
        yield* over(paused.runId);
        tracker.around[when] = Effect.void;
        return paused;
      }),
    );
    // The first server went on past the kill: what it wrote then never was.
    if (when === "before") tracker.issueComments.clear();
    return yield* served(left, tracker, use(pause));
  },
  Effect.scoped,
  Effect.provide(NodeServices.layer),
);

it.effect.each([{ when: "before" }, { when: "after" }] as const)(
  "a server killed right $when a corrected step writes: the next one writes it once, and asks nothing",
  ({ when }) => {
    const tracker = tracked();
    return killedOnFix(
      tracker,
      when,
      Effect.fnUntraced(function* ({ opened, ...pause }) {
        const workflows = yield* Workflows.Workflows;
        const { status } = yield* workflows.waitFor(
          pause.runId,
          (run) => run.status === "completed" || run.status === "paused",
        );
        assert.strictEqual(status, "completed");
        assert.deepStrictEqual(tracker.comments(), [{ url: opened.url, body: "Texte corrigé" }]);
      }),
    );
  },
);

it.effect(
  "a server killed once a corrected step wrote: it is not corrected before it is found",
  () => {
    const tracker = tracked();
    return killedOnFix(
      tracker,
      "after",
      Effect.fnUntraced(function* ({ opened, ...pause }) {
        tracker.gone.add(opened.url);
        const fixes = yield* AutomationFix.AutomationFix;
        const again = { ...pause, ...(yield* pauseOf(pause.runId, 2)) };
        const failure = yield* failureOf(pause.runId);
        assert.deepInclude(failure, { code: "missingItem", unsure: true });
        assert.notProperty(failure, "fixable");
        const values = { body: "Une autre" };
        const refused = yield* Effect.flip(fixes.fixStep({ ...again, step: "ask", values }));
        assert.strictEqual(refused._tag, "AutomationRunError");
        assert.lengthOf(tracker.comments(), 1);
      }),
    );
  },
);

it.effect("a run stopped on what started it has no step to correct", () => {
  const tracker = tracked();
  tracker.gone.add(issueOf({ key: "1", createdAt: "" }).url);
  const step = { ...ask(""), body: [{ ref: { step: "trigger", path: ["body"] } }] };
  return withAutomation(
    graphOf(step),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
      const failure = yield* failureOf(pause.runId);
      assert.deepInclude(failure, { code: "missingItem" });
      assert.notProperty(failure, "fixable");
      assert.strictEqual((yield* Effect.flip(fixes.stepToFix(pause)))._tag, "AutomationRunError");
      const values = { item: other("7").url };
      const refused = yield* Effect.flip(fixes.fixStep({ ...pause, step: "trigger", values }));
      assert.strictEqual(refused._tag, "AutomationRunError");
    }),
  );
});

it.effect("what a corrected step changes on another issue starts no automation", () => {
  const tracker = tracked();
  const chosen = { ...other("7"), state: { name: "Triage", category: "open" as const } };
  tracker.issues.push(chosen);
  return withAutomation(
    graphOf(move("Fini")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const inbox = yield* AutomationInbox.AutomationInbox;
      const { opened, ...pause } = yield* pausedRun(tracker, id);
      assert.deepInclude(yield* failureOf(pause.runId), { code: "missingState", fixable: true });
      const values = { item: chosen.url, state: "Fini encore" };
      assert.deepStrictEqual(yield* fixes.fixStep({ ...pause, step: "move", values }), {
        problems: [{ field: "state", code: "gone" }],
      });
      yield* fixes.fixStep({ ...pause, step: "move", values: { ...values, state: "Todo" } });
      yield* over(pause.runId);
      const stateOf = (url: string) => tracker.issues.find((each) => each.url === url)?.state.name;
      assert.strictEqual(stateOf(chosen.url), "Todo");
      assert.strictEqual(stateOf(opened.url), "Triage");
      // Told from a person's own change by this trace, on the issue it wrote on and no other.
      assert.isAbove((yield* inbox.changesAmong([chosen.url])).size, 0);
      assert.strictEqual((yield* inbox.changesAmong([opened.url])).size, 0);
    }),
  );
});

const labels = (count: number) => Array.from({ length: count }, (_, index) => `label ${index}`);
const REFUSED: ReadonlyArray<{
  readonly what: string;
  readonly values: AutomationStepValues;
  readonly code: string;
}> = [
  { what: "an empty text", values: { body: "  " }, code: "empty" },
  {
    what: "a text longer than the editor takes",
    values: { body: "a".repeat(AUTOMATION_LIMITS.text + 1) },
    code: "tooLong",
  },
  {
    what: "a text with what stands for a secret",
    values: { body: `Avec ${WITHHELD}, corrigé` },
    code: "hidden",
  },
];

it.effect.each(REFUSED)("$what is said and not kept", ({ values, code }) => {
  const tracker = tracked();
  tracker.refuses.text = "refusé";
  return withAutomation(
    graphOf(ask(`Texte refusé avec ${SECRET}`)),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const { opened, ...pause } = yield* pausedRun(tracker, id);
      const known = yield* fixes.stepToFix(pause);
      assert.strictEqual(known.values.body, `Texte refusé avec ${WITHHELD}`);
      const step = "ask";
      assert.deepStrictEqual(yield* fixes.fixStep({ ...pause, step, values }), {
        problems: [{ field: "body", code }],
      });
      assert.strictEqual(tracker.refuses.tried, 1);

      // Sent back as it was shown, it is not a change: the real text is what is written.
      tracker.refuses.text = null;
      yield* fixes.fixStep({ ...pause, step, values: known.values });
      yield* over(pause.runId);
      assert.deepStrictEqual(tracker.comments(), [
        { url: opened.url, body: `Texte refusé avec ${SECRET}` },
      ]);
    }),
  );
});

it.effect("labels are held to what the editor takes", () => {
  const tracker = tracked();
  tracker.gone.add(issueOf({ key: "1", createdAt: "" }).url);
  tracker.issues.push(other("7"));
  return withAutomation(
    graphOf({
      id: "label",
      title: "",
      type: "issue",
      action: "replaceLabels",
      ...ON,
      labels: ["a"],
    }),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
      const tries = [
        [[], "empty"],
        [labels(AUTOMATION_LIMITS.labels + 1), "tooMany"],
        [["b".repeat(AUTOMATION_LIMITS.setting + 1)], "tooLong"],
      ] as const;
      for (const [sent, code] of tries) {
        const values = { labels: sent };
        assert.deepStrictEqual(yield* fixes.fixStep({ ...pause, step: "label", values }), {
          problems: [{ field: "labels", code }],
        });
      }
      const values = { labels: ["b", "c"], item: other("7").url };
      yield* fixes.fixStep({ ...pause, step: "label", values });
      yield* over(pause.runId);
      const names = tracker.issues.find((each) => each.url === values.item)?.labels;
      assert.deepStrictEqual(
        names?.map((each) => each.name),
        ["b", "c"],
      );
    }),
  );
});

it.effect.each([{ against: "another correction" }, { against: "a plain resume" }])(
  "two answers to one pause, a correction and $against: one counts",
  ({ against }) => {
    const tracker = tracked();
    tracker.refuses.text = "refusé";
    return withAutomation(
      graphOf(ask("Texte refusé")),
      tracker,
      Effect.fnUntraced(function* (id) {
        const fixes = yield* AutomationFix.AutomationFix;
        const workflows = yield* Workflows.Workflows;
        const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
        tracker.refuses.text = null;
        const corrected = (body: string) =>
          fixes
            .fixStep({ ...pause, step: "ask", values: { body } })
            .pipe(
              Effect.as(true),
              Effect.catchTags({ WorkflowMovedOnError: () => Effect.succeed(false) }),
            );
        const [first, second] = yield* Effect.all(
          [
            corrected("Première"),
            against === "a plain resume"
              ? workflows.resume(pause.runId, { pausedAt: pause.pausedAt })
              : corrected("Seconde"),
          ],
          { concurrency: "unbounded" },
        );
        assert.sameMembers([first, second], [true, false]);
        yield* over(pause.runId);
        const others = against === "a plain resume" ? "Texte refusé" : "Seconde";
        assert.deepStrictEqual(
          tracker.comments().map(({ body }) => body),
          [first ? "Première" : others],
        );
      }),
    );
  },
);

it.effect("a correction is kept with the resume, or neither is", () => {
  const tracker = tracked();
  tracker.refuses.text = "refusé";
  return withAutomation(
    graphOf(ask("Texte refusé")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const workflows = yield* Workflows.Workflows;
      const inbox = yield* AutomationInbox.AutomationInbox;
      const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
      const along = inbox
        .fix(id, pause.runId, "ask", { body: "Perdu" })
        .pipe(Effect.orDie, Effect.andThen(Effect.die("the server stopped")));
      yield* Effect.exit(workflows.resume(pause.runId, { pausedAt: pause.pausedAt, along }));
      const { run } = yield* workflows.get(pause.runId);
      assert.deepInclude(run, { status: "paused", updatedAt: pause.pausedAt });
      assert.isNull(yield* inbox.fixOf(pause.runId, "ask"));
    }),
  );
});

/** Whether the database takes writes, as on a disk that fills up and has room again. */
const takesWrites = (takes: boolean) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.orDie(sql.unsafe(`PRAGMA query_only = ${takes ? "OFF" : "ON"}`)),
  );
const openFailures = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql`
    SELECT 1 FROM automation_inbox WHERE kind = 'runFailed' AND done_at IS NULL
  `).length;
});

it.effect("a correction sent during an outage changes nothing, and goes once it is over", () => {
  const tracker = tracked();
  tracker.refuses.text = "refusé";
  return withAutomation(
    graphOf(ask("Texte refusé")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const workflows = yield* Workflows.Workflows;
      const inbox = yield* AutomationInbox.AutomationInbox;
      const { opened, ...pause } = yield* pausedRun(tracker, id);
      const corrects = fixes.fixStep({ ...pause, step: "ask", values: { body: "Corrigé" } });
      yield* takesWrites(false);
      const refused = yield* Effect.flip(corrects);
      assert.strictEqual("problem" in refused ? refused.problem : refused._tag, UNSAVED);
      yield* Effect.sleep("1 minute");
      yield* takesWrites(true);
      yield* Effect.sleep("1 minute");
      const { run } = yield* workflows.get(pause.runId);
      assert.deepInclude(run, { status: "paused", updatedAt: pause.pausedAt });
      assert.isNull(yield* inbox.fixOf(pause.runId, "ask"));
      assert.strictEqual(yield* openFailures, 1);
      assert.deepStrictEqual(yield* corrects, { problems: [] });
      yield* over(pause.runId);
      assert.strictEqual(yield* openFailures, 0);
      assert.deepStrictEqual(tracker.comments(), [{ url: opened.url, body: "Corrigé" }]);
    }),
  );
});

it.effect("a text refused during an outage may be corrected once it is over", () => {
  const tracker = tracked();
  tracker.refuses.text = "refusé";
  return withAutomation(
    graphOf(ask("Texte refusé")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const context = yield* Effect.context<SqlClient.SqlClient>();
      tracker.around.noted = Effect.provideContext(takesWrites(false), context);
      const pausing = yield* Effect.forkScoped(pausedRun(tracker, id));
      yield* Effect.sleep("5 minutes");
      assert.isUndefined(pausing.pollUnsafe());
      yield* takesWrites(true);
      const { opened, ...pause } = yield* Fiber.join(pausing);
      assert.strictEqual(tracker.refuses.tried, 1);
      assert.deepInclude(yield* failureOf(pause.runId), { code: "refused", fixable: true });
      const { values } = yield* fixes.stepToFix(pause);
      assert.deepStrictEqual(values, { item: opened.url, body: "Texte refusé" });
    }),
  );
});

it.effect("a corrected step of a stopped run keeps its words until it is over", () => {
  const tracker = tracked();
  tracker.refuses.text = "refusé";
  tracker.around.before = Effect.sleep("5 minutes");
  return withAutomation(
    graphOf(ask("Texte refusé")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const inbox = yield* AutomationInbox.AutomationInbox;
      const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
      const body = `Corrigé ${SECRET}`;
      yield* fixes.fixStep({ ...pause, step: "ask", values: { body } });
      yield* Effect.sleep("1 minute");
      assert.isTrue(yield* (yield* Workflows.Workflows).cancel(pause.runId));
      yield* Effect.sleep("1 minute");
      assert.strictEqual((yield* inbox.fixOf(pause.runId, "ask"))?.values.body, body);
      yield* Effect.sleep("10 minutes");
      const kept = yield* inbox.fixOf(pause.runId, "ask");
      assert.strictEqual(kept?.values.body, `Corrigé ${WITHHELD}`);
    }),
  );
});

it.effect("a step that may have written is not corrected", () => {
  const tracker = tracked();
  tracker.cut.afterNextWrite = true;
  return withAutomation(
    graphOf(ask("Une question")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const { opened, ...pause } = yield* pausedRun(tracker, id);
      assert.deepInclude(yield* failureOf(pause.runId), { unsure: true });
      assert.notProperty(yield* failureOf(pause.runId), "fixable");
      const values = { body: "Une autre" };
      const refused = yield* Effect.flip(fixes.fixStep({ ...pause, step: "ask", values }));
      assert.strictEqual(refused._tag, "AutomationRunError");
      assert.lengthOf(tracker.comments(), 1);

      // Its issue gone since, what stopped it may be corrected, and what it wrote is still unknown.
      tracker.gone.add(opened.url);
      yield* (yield* Workflows.Workflows).resume(pause.runId, { pausedAt: pause.pausedAt });
      yield* pauseOf(pause.runId, 2);
      const failure = yield* failureOf(pause.runId);
      assert.deepInclude(failure, { code: "missingItem", unsure: true });
      assert.notProperty(failure, "fixable");
    }),
  );
});

it.effect("a corrected text whose answer was lost is found again, and corrected no more", () => {
  const tracker = tracked();
  tracker.refuses.text = "refusé";
  const chosen = other("7");
  tracker.issues.push(chosen);
  return withAutomation(
    graphOf(ask("Texte refusé")),
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const workflows = yield* Workflows.Workflows;
      const { opened: _opened, ...pause } = yield* pausedRun(tracker, id);
      const step = "ask";
      // Refused once more, then corrected over what was corrected before.
      yield* fixes.fixStep({ ...pause, step, values: { item: chosen.url, body: "Encore refusé" } });
      const again = { ...pause, ...(yield* pauseOf(pause.runId, 2)) };
      assert.strictEqual((yield* fixes.stepToFix(again)).values.body, "Encore refusé");
      assert.strictEqual((yield* Effect.flip(fixes.stepToFix(pause)))._tag, "WorkflowMovedOnError");
      tracker.cut.afterNextWrite = true;
      yield* fixes.fixStep({ ...again, step, values: { body: "Texte corrigé" } });
      const lost = yield* pauseOf(pause.runId, 3);
      assert.deepInclude(yield* failureOf(pause.runId), { unsure: true, checkable: true });
      const late = fixes.fixStep({ ...pause, ...lost, step, values: { body: "Trop tard" } });
      assert.strictEqual((yield* Effect.flip(late))._tag, "AutomationRunError");
      yield* workflows.resume(pause.runId, lost);
      yield* over(pause.runId);
      assert.deepStrictEqual(tracker.comments(), [{ url: chosen.url, body: "Texte corrigé" }]);
    }),
  );
});

it.effect("a person who approved the run hears that a correction is not what they approved", () => {
  const tracker = tracked();
  tracker.refuses.text = "refusé";
  const graph = graphOf(
    { id: "ok", title: "", type: "approval", question: text("On écrit ?") },
    ask("Texte refusé"),
  );
  return withAutomation(
    {
      ...graph,
      links: graph.links.map((link) => (link.from === "ok" ? { ...link, branch: "yes" } : link)),
    },
    tracker,
    Effect.fnUntraced(function* (id) {
      const fixes = yield* AutomationFix.AutomationFix;
      const runs = yield* AutomationRuns.AutomationRuns;
      const workflows = yield* Workflows.Workflows;
      yield* runs.sweep;
      tracker.issues.push(issueOf({ key: "1", createdAt: "2026-12-23T09:01:00.000Z" }));
      yield* at("2026-12-23T09:02:00Z");
      yield* runs.sweep;
      const [run] = yield* workflows.list();
      const { runId } = run!;
      yield* workflows.waitFor(runId, (each) => each.detail === "ok");
      yield* runs.answer({ id: `${runId}:ok`, approve: true }, { label: "test", sessionId: "s" });
      const pause = { id, runId, ...(yield* pauseOf(runId)) };
      assert.isTrue((yield* fixes.stepToFix(pause)).isApproved);
    }),
  );
});
