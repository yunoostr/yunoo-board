// What a bot prepares stays apart from the owner's draft and from what runs, is tried without
// writing, and goes with its automation or its bot.
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type AutomationGraph,
  AutomationId,
  BotId,
  BotNotFoundError,
  ThreadId,
  WITHHELD,
} from "@yunoo/contracts";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as Bots from "../bots/Bots.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationHistory from "./AutomationHistory.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationProposals from "./AutomationProposals.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { fakeTracker, issueOf } from "./testing/fakeTracker.ts";

const SECRET = "planted-9f27c1d4e8b05a63";
const text = (value: string) => [{ text: value }];
const proposer = (botId: string) =>
  ({
    botId: BotId.make(botId),
    threadId: ThreadId.make(`thread-${botId}`),
  }) as AutomationProposals.Proposer;
const HUGO = proposer("hugo");
const MEGUMI = proposer("megumi");
const NAMES: Readonly<Record<string, string>> = { hugo: "Hugo", megumi: "Megumi" };

const GRAPH: AutomationGraph = {
  trigger: { type: "issueOpened", project: "project-1", state: "Triage" },
  steps: [
    { id: "tell", title: "Me prévenir", type: "notify", message: text(`Clé ${SECRET}`) },
    {
      id: "ask",
      title: "Poser les questions",
      type: "issue",
      action: "comment",
      project: "project-1",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      body: text("Deux questions"),
    },
  ],
  links: [
    { from: "trigger", to: "tell" },
    { from: "tell", to: "ask" },
  ],
};

const setUp = Effect.fnUntraced(function* () {
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-26T09:00:00Z")));
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* files.makeTempDirectoryScoped({ prefix: "yunoo-proposals-" });
  yield* files.writeFileString(path.join(directory, "tracker-token.bin"), SECRET);
  const tracker = fakeTracker();
  tracker.issues.push(
    issueOf({ key: "52", createdAt: "2026-12-26T08:00:00.000Z", title: "Export vide" }),
  );
  const deletedThreads = new Set<string>();
  const layer = AutomationProposals.layer.pipe(
    Layer.provideMerge(AutomationHistory.layer),
    Layer.provideMerge(AutomationRuns.layerTest),
    Layer.provideMerge(Layer.mergeAll(Automations.layer, AutomationInbox.layer)),
    Layer.provide(
      Layer.mergeAll(
        ManagedPolicy.layerTest(),
        KnownSecrets.layer.pipe(
          Layer.provide(Layer.mock(ServerSecretStore.ServerSecretStore)({ directory })),
        ),
        Layer.mock(Workflows.Workflows)({
          get: () => Effect.succeed({ run: { resumesAt: null } } as never),
        }),
        Layer.mock(WorkflowDefinitions)({
          health: Effect.succeed({ stopped: false, aside: new Map() }),
        }),
        Layer.succeed(WorkflowForge, tracker.service),
        Layer.mock(Bots.Bots)({
          get: (id) =>
            NAMES[id] === undefined
              ? Effect.fail(new BotNotFoundError({ id }))
              : Effect.succeed({ id, name: NAMES[id] } as never),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.succeed(deletedThreads.has(id) ? null : ({ deletedAt: null } as never)),
        }),
        ServerSettings.layerTest({ automationsEnabled: true }),
        SecureRandom.layerWebCrypto,
        Digest.layerWebCrypto,
      ),
    ),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );
  return { tracker, layer, deletedThreads };
});

/** The owner's automation, published and on. */
const owned = Effect.gen(function* () {
  const automations = yield* Automations.Automations;
  const { id } = yield* automations.create({ name: "Tri", graph: GRAPH });
  yield* automations.publish({ id, baseVersion: null, revision: 0 });
  yield* automations.setEnabled({ id, enabled: true });
  return id;
});

const withServer = <A, E>(
  use: (
    server: Effect.Success<ReturnType<typeof setUp>>,
  ) => Effect.Effect<
    A,
    E,
    | AutomationProposals.AutomationProposals
    | AutomationRuns.AutomationRuns
    | Automations.Automations
    | SqlClient.SqlClient
  >,
) =>
  Effect.gen(function* () {
    const server = yield* setUp();
    return yield* use(server).pipe(Effect.provide(server.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const refusal = <A, E extends { readonly _tag: string }, R>(asked: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(asked), (error) => ("code" in error ? error.code : error._tag));

const newBody = (value: string) =>
  ({ type: "setStep", step: { id: "ask", body: text(value) } }) as const;

it.effect("gives a bot nothing to apply, publish, turn on, resume or delete with", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      assert.deepStrictEqual(Object.keys(proposals).toSorted(), [
        "change",
        "create",
        "history",
        "list",
        "pause",
        "read",
        "startOver",
        "tryIt",
      ]);
    }),
  ),
);

it.effect("a bot's change leaves the owner's draft and what runs as they were", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const id = yield* owned;
      const before = yield* automations.find({ id });
      yield* proposals.change(HUGO, id, newBody("Une seule question"));
      yield* proposals.change(HUGO, id, {
        type: "setStep",
        step: { id: "sort", title: "Ranger", type: "issue", action: "setState", state: "Todo" },
      });
      yield* proposals.change(HUGO, id, { type: "link", link: { from: "ask", to: "sort" } });
      yield* proposals.change(HUGO, id, { type: "rename", name: " Tri du matin " });
      const read = yield* proposals.change(HUGO, id, { type: "say", message: "Plus court." });

      assert.deepStrictEqual(yield* automations.find({ id }), before);
      assert.deepStrictEqual(
        read.graph.steps.map((step) => [step.id, "body" in step ? step.body : null]),
        [
          ["tell", null],
          ["ask", text("Une seule question")],
          ["sort", null],
        ],
      );
      assert.lengthOf(read.graph.links, 3);
      assert.deepInclude(read, { name: "Tri du matin", isNew: false, enabled: true });
      // What is still missing is said by step and by setting.
      assert.deepStrictEqual(
        read.problems.map(({ step, detail }) => [step, detail]),
        [
          ["sort", "project"],
          ["sort", "issue"],
        ],
      );
      assert.deepInclude(read.proposal, {
        botId: HUGO.botId,
        threadId: HUGO.threadId,
        message: "Plus court.",
        isStale: false,
      });
    }),
  ),
);

it.effect("sets and takes away one field at a time, and drops those of another type", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      const start = (fields: Readonly<Record<string, string | null>>) =>
        Effect.map(
          proposals.change(HUGO, id, { type: "setStart", start: fields }),
          ({ graph }) => graph.trigger,
        );
      assert.deepStrictEqual(yield* start({ team: "VEL" }), {
        type: "issueOpened",
        project: "project-1",
        state: "Triage",
        team: "VEL",
      });
      assert.notProperty(yield* start({ state: null }), "state");
      assert.deepStrictEqual(yield* start({ type: "manual" }), { type: "manual" });
      const { graph } = yield* proposals.change(HUGO, id, {
        type: "setStep",
        step: { id: "ask", type: "notify", message: text("Fait") },
      });
      assert.deepStrictEqual(graph.steps[1], {
        id: "ask",
        title: "Poser les questions",
        type: "notify",
        message: text("Fait"),
      });
      const without = yield* proposals.change(HUGO, id, { type: "removeStep", step: "tell" });
      assert.deepStrictEqual(without.graph.links, []);
    }),
  ),
);

it.effect("refuses what cannot be drawn, naming it, and keeps the proposal as it was", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      const { graph } = yield* proposals.change(HUGO, id, newBody("Mieux"));
      const changes: ReadonlyArray<readonly [AutomationProposals.ProposalChange, string]> = [
        [{ type: "link", link: { from: "ask", to: "nowhere" } }, "AutomationGraphError"],
        [{ type: "link", link: { from: "ask", to: "tell" } }, "AutomationGraphError"],
        [{ type: "unlink", link: { from: "ask", to: "tell" } }, "invalid"],
        [{ type: "removeStep", step: "nowhere" }, "invalid"],
        [{ type: "setStep", step: { id: "ask", project: 5 } }, "invalid"],
        [{ type: "setStep", step: { id: "new" } }, "invalid"],
        [{ type: "setStart", start: { type: "issueOpened", project: 5 } }, "invalid"],
        [{ type: "rename", name: "  " }, "invalid"],
        [{ type: "say", message: "x".repeat(2_001) }, "tooLong"],
      ];
      for (const [change, code] of changes) {
        assert.strictEqual(yield* refusal(proposals.change(HUGO, id, change)), code);
      }
      assert.deepStrictEqual((yield* proposals.read(HUGO, id)).graph, graph);
    }),
  ),
);

it.effect("a secret is withheld, stays in place, and its mark is never saved over it", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const sql = yield* SqlClient.SqlClient;
      const id = yield* owned;
      const read = yield* proposals.change(HUGO, id, newBody("Mieux"));
      assert.notInclude(JSON.stringify(read), SECRET);
      assert.include(JSON.stringify(read), `Clé ${WITHHELD}`);
      const step = { id: "tell", message: text(`La clé ${WITHHELD}`) };
      assert.strictEqual(
        yield* refusal(proposals.change(HUGO, id, { type: "setStep", step })),
        "withheld",
      );
      yield* proposals.change(HUGO, id, {
        type: "setStep",
        step: { id: "tell", title: "Prévenir" },
      });
      const [row] = yield* sql<{ readonly graph: string }>`
        SELECT graph_json AS graph FROM automation_proposals
      `;
      assert.include(row?.graph, `Clé ${SECRET}`);
      const { steps } = yield* proposals.tryIt(HUGO, id);
      assert.strictEqual(steps.find((each) => each.step === "tell")?.text, `Clé ${WITHHELD}`);
    }),
  ),
);

it.effect.each<{ readonly what: string; readonly change: AutomationProposals.ProposalChange }>([
  { what: "a second link", change: { type: "link", link: { from: "tell", to: "ask" } } },
  { what: "a loop", change: { type: "link", link: { from: "ask", to: "tell" } } },
  { what: "a step's field", change: { type: "setStep", step: { id: "tell", message: 5 } } },
  { what: "the start's field", change: { type: "setStart", start: { project: 5 } } },
])("a refusal of $what cites no secret, though the owner's draft has one there", ({ change }) =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const [tell, ask] = GRAPH.steps;
      const { id } = yield* automations.create({
        name: "Tri",
        graph: {
          ...GRAPH,
          trigger: { type: "issueOpened", project: "project-1", state: SECRET },
          steps: [{ ...tell!, title: `Clé ${SECRET}` }, ask!],
        },
      });
      const error = yield* Effect.flip(proposals.change(HUGO, id, change));
      assert.include(["AutomationGraphError", "AutomationProposalError"], error._tag);
      assert.notInclude(JSON.stringify([error, error.message]), SECRET);
    }),
  ),
);

it.effect("what could not be read is told without what was read", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const sql = yield* SqlClient.SqlClient;
      const id = yield* owned;
      yield* proposals.change(HUGO, id, newBody("Mieux"));
      yield* sql`UPDATE automation_proposals SET graph_json = ${`{"steps": "${SECRET}`}`;
      const error = yield* Effect.flip(proposals.read(HUGO, id));
      assert.strictEqual(error._tag, "AutomationStorageError");
      assert.notInclude(NodeUtil.inspect(error, { depth: 20 }), SECRET);
    }),
  ),
);

it.effect("a refused try cites no secret of what a service answered", () =>
  Effect.gen(function* () {
    const { tracker, layer } = yield* setUp();
    Object.assign(tracker.service.issues, {
      read: () => Effect.fail(new WorkflowForgeError({ reason: `No access with ${SECRET}` })),
    });
    yield* Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      const { url } = tracker.issues[0]!;
      const error = yield* Effect.flip(proposals.tryIt(HUGO, id, url));
      assert.include(error.message, "No access with");
      assert.notInclude(JSON.stringify([error, error.message]), SECRET);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each([{ owner: "changed the draft" }, { owner: "published" }])(
  "once the owner $owner, asks the bot to start over instead of mixing the two",
  ({ owner }) =>
    withServer(() =>
      Effect.gen(function* () {
        const proposals = yield* AutomationProposals.AutomationProposals;
        const automations = yield* Automations.Automations;
        const id = yield* owned;
        yield* proposals.change(HUGO, id, newBody("Mieux"));
        if (owner === "published") {
          yield* automations.publish({ id, baseVersion: 1, revision: 0 });
        } else {
          yield* automations.updateDraft({ id, revision: 0, graph: { ...GRAPH, links: [] } });
        }
        assert.isTrue((yield* proposals.read(HUGO, id)).proposal?.isStale);
        assert.strictEqual(yield* refusal(proposals.change(HUGO, id, newBody("Encore"))), "stale");
        assert.isNull((yield* proposals.startOver(HUGO, id)).proposal);
        const again = yield* proposals.change(HUGO, id, newBody("Encore"));
        assert.isFalse(again.proposal?.isStale);
        assert.lengthOf(again.graph.links, owner === "published" ? 2 : 0);
      }),
    ),
);

it.effect("one bot at a time prepares a change, and the other is told which", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      yield* proposals.change(HUGO, id, newBody("Celle de Hugo"));
      const error = yield* Effect.flip(proposals.change(MEGUMI, id, newBody("La mienne")));
      assert.include(error.message, "Hugo already prepares");
      assert.strictEqual(yield* refusal(proposals.startOver(MEGUMI, id)), "taken");
      const seen = yield* proposals.read(MEGUMI, id);
      assert.deepInclude(seen, { proposal: null, takenBy: "Hugo" });
      assert.notInclude(JSON.stringify(seen.graph), "Celle de Hugo");
    }),
  ),
);

it.effect("a new automation is a proposal alone, which the owner's list does not show", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const runs = yield* AutomationRuns.AutomationRuns;
      const { id, isNew } = yield* proposals.create(HUGO, "Relance du vendredi");
      assert.isTrue(isNew);
      yield* proposals.change(HUGO, id, { type: "setStart", start: { type: "manual" } });
      assert.deepStrictEqual((yield* automations.list).automations, []);
      assert.deepStrictEqual((yield* runs.list).automations, []);
      assert.deepStrictEqual(yield* automations.runnable, []);
      assert.strictEqual(yield* refusal(automations.find({ id })), "AutomationNotFoundError");
      assert.deepStrictEqual(
        (yield* proposals.list(HUGO)).map((each) => [each.name, each.isNew]),
        [["Relance du vendredi", true]],
      );
      // Another bot neither sees nor touches it.
      assert.deepStrictEqual(yield* proposals.list(MEGUMI), []);
      const refusals = [
        yield* refusal(proposals.read(MEGUMI, id)),
        yield* refusal(proposals.change(MEGUMI, id, { type: "rename", name: "À moi" })),
        yield* refusal(proposals.tryIt(MEGUMI, id)),
      ];
      assert.deepStrictEqual(
        refusals,
        Array.from({ length: 3 }, () => "AutomationNotFoundError"),
      );
    }),
  ),
);

it.effect("a bot's try writes nothing, says nothing of a call, and allows no run for real", () =>
  withServer(({ tracker }) =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      yield* proposals.change(HUGO, id, newBody("Mieux"));
      const tried = yield* proposals.tryIt(HUGO, id);
      assert.strictEqual(tried.on, "VEL-52");
      assert.notProperty(tried, "tryId");
      assert.deepStrictEqual(
        tried.steps.map(({ step, outcome }) => [step, outcome]),
        [
          ["trigger", "read"],
          ["tell", "held"],
          ["ask", "held"],
        ],
      );
      assert.strictEqual(tracker.issueComments.size, 0);

      const { proposal } = yield* proposals.read(HUGO, id);
      assert.deepStrictEqual(proposal?.lastTry?.result.steps, tried.steps);
      // It is told apart from what it was tried on once that changes, and not for a message.
      yield* proposals.change(HUGO, id, { type: "say", message: "Essayée." });
      assert.isNotNull((yield* proposals.read(HUGO, id)).proposal?.lastTry);
      yield* proposals.change(HUGO, id, newBody("Encore mieux"));
      assert.isNull((yield* proposals.read(HUGO, id)).proposal?.lastTry);
    }),
  ),
);

it.effect("a try on a call shows none of those received", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const graph: AutomationGraph = {
        trigger: { type: "webhook" },
        steps: [
          {
            id: "tell",
            title: "",
            type: "notify",
            message: [{ ref: { step: "trigger", path: ["body"] } }],
          },
        ],
        links: [{ from: "trigger", to: "tell" }],
      };
      const { id } = yield* automations.create({ name: "Appel", graph });
      const call = {
        receivedAt: "2026-12-26T08:00:00.000Z",
        method: "POST",
        headers: {},
        query: {},
        body: "commande privée",
      };
      yield* sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status, input_json,
          started_at, updated_at, ended_at
        ) VALUES (
          'last', ${Automations.workflowName(id)}, 1, 'tag', 'last', 'last', 'completed',
          ${JSON.stringify({ trigger: call })}, '2026-12-26T08:00:00.000Z',
          '2026-12-26T08:00:00.000Z', '2026-12-26T08:00:00.000Z'
        )
      `;
      const runs = yield* AutomationRuns.AutomationRuns;
      const shownToOwnerAlone = Effect.fnUntraced(function* (said: string) {
        assert.include(JSON.stringify(yield* runs.tryIt({ id, graph })), said);
        assert.notInclude(JSON.stringify(yield* proposals.tryIt(HUGO, id)), said);
        assert.notInclude(JSON.stringify(yield* proposals.history(id)), said);
      });
      yield* shownToOwnerAlone("commande privée");
      const example = JSON.stringify({ ...call, body: "exemple gardé" });
      yield* sql`
        INSERT INTO automation_hooks (automation_id, hook_id, token, example_json)
        VALUES (${id}, 'hook', 'token', ${example})
      `;
      yield* shownToOwnerAlone("exemple gardé");
    }),
  ),
);

it.effect("the owner's try on a call writes nothing, and shows its example without its keys", () =>
  withServer(({ tracker }) =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const runs = yield* AutomationRuns.AutomationRuns;
      const sql = yield* SqlClient.SqlClient;
      const from = (...path: ReadonlyArray<string>) => ({
        ref: { step: "trigger", path: ["body", ...path] },
      });
      const graph: AutomationGraph = {
        trigger: { type: "webhook" },
        steps: [
          {
            id: "ask",
            title: "",
            type: "issue",
            action: "comment",
            project: "project-1",
            issue: [from("url")],
            body: [from("title"), { text: " " }, from("signingKey")],
          },
        ],
        links: [{ from: "trigger", to: "ask" }],
      };
      const { id } = yield* automations.create({ name: "Appel", graph });
      const example = JSON.stringify({
        receivedAt: "2026-12-26T08:00:00.000Z",
        method: "POST",
        headers: {},
        query: {},
        body: { title: "Export vide", signingKey: "replaced-key", url: tracker.issues[0]!.url },
      });
      yield* sql`
        INSERT INTO automation_hooks (automation_id, hook_id, token, example_json)
        VALUES (${id}, 'hook', 'token', ${example})
      `;
      const tried = yield* runs.tryIt({ id, graph });
      const asks = tried.steps.find(({ step }) => step === "ask");
      assert.deepInclude(asks, { outcome: "held", text: `Export vide ${WITHHELD}` });
      assert.notInclude(JSON.stringify(tried), "replaced-key");
      assert.strictEqual(tracker.issueComments.size, 0);
    }),
  ),
);

it.effect("tells why a step failed, and not what it was going to write", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const sql = yield* SqlClient.SqlClient;
      const id = yield* owned;
      const at = "2026-12-26T08:00:00.000Z";
      const failure = { code: "missingState", name: "Triage", writes: "Réponse privée" };
      yield* sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status, input_json,
          started_at, updated_at
        ) VALUES (
          'failed', ${Automations.workflowName(id)}, 1, 'tag', 'failed', 'failed', 'paused', '{}',
          ${at}, ${at}
        )
      `;
      yield* sql`
        INSERT INTO workflow_steps (run_id, name, kind, status, started_at, failure_json)
        VALUES ('failed', 'ask', 'step', 'failed', ${at}, ${JSON.stringify(failure)})
      `;
      const { entries } = yield* proposals.history(id);
      assert.deepStrictEqual(
        entries.map((entry) => (entry.kind === "run" ? entry.failed?.failure : null)),
        [{ code: "missingState", name: "Triage" }],
      );
    }),
  ),
);

it.effect("a bot has an hour's worth of tries and changes, and others have their own", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      const spend = (count: number, asked: Effect.Effect<object, { readonly message: string }>) =>
        Effect.forEach(Array.from({ length: count }), () => asked, { discard: true });
      yield* spend(AutomationProposals.TRIES_PER_HOUR, proposals.tryIt(HUGO, id));
      yield* TestClock.adjust("20 minutes");
      const error = yield* Effect.flip(proposals.tryIt(HUGO, id));
      assert.include(error.message, "Go on in 40 minutes");
      yield* proposals.tryIt(MEGUMI, id);
      yield* spend(
        AutomationProposals.CHANGES_PER_HOUR,
        proposals.change(HUGO, id, newBody("Encore")),
      );
      assert.strictEqual(yield* refusal(proposals.change(HUGO, id, newBody("De trop"))), "tooMany");
      yield* TestClock.adjust("41 minutes");
      yield* proposals.tryIt(HUGO, id);
    }),
  ),
);

it.effect("a bot has so many new automations waiting, no more", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      for (let index = 0; index < AutomationProposals.NEW_AT_MOST; index++) {
        yield* proposals.create(HUGO, `Relance ${index}`);
      }
      assert.strictEqual(yield* refusal(proposals.create(HUGO, "De trop")), "tooMany");
      yield* proposals.create(MEGUMI, "Une autre");
    }),
  ),
);

it.effect("a proposal goes with its automation and its bot, and outlives its thread", () =>
  withServer(({ deletedThreads }) =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const left = Effect.map(
        sql<{ readonly name: string }>`SELECT name FROM automation_proposals ORDER BY name`,
        (rows) => rows.map((row) => row.name),
      );
      const deleted = yield* owned;
      const kept = yield* owned;
      yield* proposals.change(HUGO, deleted, { type: "rename", name: "A" });
      yield* proposals.change(HUGO, kept, { type: "rename", name: "B" });
      yield* proposals.create(HUGO, "C");
      yield* proposals.create(MEGUMI, "D");
      yield* automations.delete({ id: deleted });
      assert.deepStrictEqual(yield* left, ["B", "C", "D"]);

      deletedThreads.add(HUGO.threadId);
      assert.deepInclude((yield* proposals.read(HUGO, kept)).proposal, { threadId: null });

      yield* AutomationProposals.forgetBot(HUGO.botId);
      assert.deepStrictEqual(yield* left, ["D"]);
      assert.isTrue((yield* automations.find({ id: kept })).enabled);
    }),
  ),
);

it.effect("a proposal nobody touches is dropped after thirty days", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      yield* proposals.create(HUGO, "Oubliée");
      yield* proposals.change(HUGO, id, newBody("Suivie"));
      yield* TestClock.adjust(Duration.days(20));
      yield* proposals.change(HUGO, id, newBody("Suivie encore"));
      yield* TestClock.adjust(Duration.days(12));
      assert.deepStrictEqual(
        (yield* proposals.list(HUGO)).map((each) => [each.name, each.proposedBy]),
        [["Tri", HUGO.botId]],
      );
    }),
  ),
);

it.effect("a bot's pause is noted with its name, and leaves one already paused as it is", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const id = yield* owned;
      assert.isTrue(yield* proposals.pause(HUGO, id));
      assert.isFalse((yield* automations.find({ id })).enabled);
      const { entries } = yield* proposals.history(id);
      assert.deepStrictEqual(
        entries.map((entry) => (entry.kind === "event" ? entry.event.about : null)),
        [{ code: "pausedByBot", name: "Hugo" }],
      );
      assert.isFalse(yield* proposals.pause(MEGUMI, id));
      assert.lengthOf((yield* proposals.history(id)).entries, 1);
      const none = AutomationId.make("nowhere");
      assert.strictEqual(yield* refusal(proposals.pause(HUGO, none)), "AutomationNotFoundError");
    }),
  ),
);

it.effect("a try is refused any write, whatever asks for it", () =>
  Effect.gen(function* () {
    const { tracker, layer } = yield* setUp();
    const { read } = tracker.service.issues;
    const refusals: Array<string> = [];
    // A read that writes too, by the access the try hands out.
    Object.assign(tracker.service.issues, {
      read: (...args: Parameters<typeof read>) =>
        Effect.serviceOption(WorkflowForge).pipe(
          Effect.flatMap((forge) =>
            Option.isNone(forge)
              ? Effect.void
              : Effect.flip(forge.value.issues.comment(args[0], "Fuite")).pipe(
                  Effect.map((error) => void refusals.push(error.reason)),
                  Effect.ignore,
                ),
          ),
          Effect.andThen(read(...args)),
        ),
    });
    yield* Effect.gen(function* () {
      const runs = yield* AutomationRuns.AutomationRuns;
      const id = yield* owned;
      yield* runs.tryIt({ id, graph: GRAPH });
      const byOwner = refusals.length;
      yield* runs.tryForBot({ graph: GRAPH });
      assert.isAbove(byOwner, 0);
      assert.isAbove(refusals.length, byOwner);
      assert.strictEqual(tracker.issueComments.size, 0);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
