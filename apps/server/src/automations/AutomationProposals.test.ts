// What a bot prepares stays apart from the owner's draft and from what runs, is tried without
// writing, and goes with its automation or its bot.
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type AutomationGraph, AutomationId, BotId, ThreadId, WITHHELD } from "@yunoo/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import { moveBots } from "../bots/spaceMates.testkit.ts";
import { WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import * as AutomationProposals from "./AutomationProposals.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { issueOf, pullRequestOf } from "./testing/fakeTracker.ts";
import { GRAPH, owned, SECRET, setUp } from "./testing/proposalServer.ts";
import { madeOfTask, taskGraph } from "./testing/scheduledTask.ts";

const text = (value: string) => [{ text: value }];
const proposer = (botId: string) =>
  ({
    botId: BotId.make(botId),
    threadId: ThreadId.make(`thread-${botId}`),
  }) as AutomationProposals.Proposer;
const HUGO = proposer("hugo");
const MEGUMI = proposer("megumi");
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
        "names",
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
      yield* proposals.change(HUGO, id, [newBody("Une seule question")]);
      yield* proposals.change(HUGO, id, [
        {
          type: "setStep",
          step: { id: "sort", title: "Ranger", type: "issue", action: "setState", state: "Todo" },
        },
      ]);
      yield* proposals.change(HUGO, id, [{ type: "link", link: { from: "ask", to: "sort" } }]);
      yield* proposals.change(HUGO, id, [{ type: "rename", name: " Tri du matin " }]);
      const read = yield* proposals.change(HUGO, id, [{ type: "say", message: "Plus court." }]);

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
          proposals.change(HUGO, id, [{ type: "setStart", start: fields }]),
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
      const { graph } = yield* proposals.change(HUGO, id, [
        {
          type: "setStep",
          step: { id: "ask", type: "notify", message: text("Fait") },
        },
      ]);
      assert.deepStrictEqual(graph.steps[1], {
        id: "ask",
        title: "Poser les questions",
        type: "notify",
        message: text("Fait"),
      });
      const without = yield* proposals.change(HUGO, id, [{ type: "removeStep", step: "tell" }]);
      assert.deepStrictEqual(without.graph.links, []);
    }),
  ),
);

it.effect("refuses what cannot be drawn, naming it, and keeps the proposal as it was", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      const { graph } = yield* proposals.change(HUGO, id, [newBody("Mieux")]);
      const changes: ReadonlyArray<readonly [AutomationProposals.ProposalChange, string]> = [
        [{ type: "link", link: { from: "ask", to: "nowhere" } }, "invalid"],
        [{ type: "link", link: { from: "ask", to: "tell" } }, "invalid"],
        [{ type: "unlink", link: { from: "ask", to: "tell" } }, "invalid"],
        [{ type: "removeStep", step: "nowhere" }, "invalid"],
        [{ type: "setStep", step: { id: "ask", project: 5 } }, "invalid"],
        [{ type: "setStep", step: { id: "new" } }, "invalid"],
        [{ type: "setStart", start: { type: "issueOpened", project: 5 } }, "invalid"],
        [{ type: "rename", name: "  " }, "invalid"],
        [{ type: "say", message: "x".repeat(2_001) }, "tooLong"],
      ];
      for (const [change, code] of changes) {
        assert.strictEqual(yield* refusal(proposals.change(HUGO, id, [change])), code);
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
      const read = yield* proposals.change(HUGO, id, [newBody("Mieux")]);
      assert.notInclude(JSON.stringify(read), SECRET);
      assert.include(JSON.stringify(read), `Clé ${WITHHELD}`);
      const step = { id: "tell", message: text(`La clé ${WITHHELD}`) };
      assert.strictEqual(
        yield* refusal(proposals.change(HUGO, id, [{ type: "setStep", step }])),
        "withheld",
      );
      yield* proposals.change(HUGO, id, [
        {
          type: "setStep",
          step: { id: "tell", title: "Prévenir" },
        },
      ]);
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
      const error = yield* Effect.flip(proposals.change(HUGO, id, [change]));
      assert.strictEqual(error._tag, "AutomationProposalError");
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
      yield* proposals.change(HUGO, id, [newBody("Mieux")]);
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
        yield* proposals.change(HUGO, id, [newBody("Mieux")]);
        if (owner === "published") {
          yield* automations.publish({ id, baseVersion: 1, revision: 0 });
        } else {
          yield* automations.updateDraft({ id, revision: 0, graph: { ...GRAPH, links: [] } });
        }
        assert.isTrue((yield* proposals.read(HUGO, id)).proposal?.isStale);
        assert.strictEqual(
          yield* refusal(proposals.change(HUGO, id, [newBody("Encore")])),
          "stale",
        );
        assert.isNull((yield* proposals.startOver(HUGO, id)).proposal);
        const again = yield* proposals.change(HUGO, id, [newBody("Encore")]);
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
      yield* proposals.change(HUGO, id, [newBody("Celle de Hugo")]);
      const error = yield* Effect.flip(proposals.change(MEGUMI, id, [newBody("La mienne")]));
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
      yield* proposals.change(HUGO, id, [{ type: "setStart", start: { type: "manual" } }]);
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
        yield* refusal(proposals.change(MEGUMI, id, [{ type: "rename", name: "À moi" }])),
        yield* refusal(proposals.tryIt(MEGUMI, id)),
      ];
      assert.deepStrictEqual(
        refusals,
        Array.from({ length: 3 }, () => "AutomationNotFoundError"),
      );
    }),
  ),
);

it.effect("a bot's try asks for a start first when a step uses what starts it", () =>
  withServer(({ tracker }) =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const read: Array<string> = [];
      const { issues } = tracker.service;
      const { read: readIssue } = issues;
      Object.assign(issues, {
        read: (...given: Parameters<typeof readIssue>) => {
          const [address] = given;
          read.push("url" in address ? address.url : "");
          return readIssue(...given);
        },
      });
      const step = {
        id: "look",
        title: "Look",
        type: "issue",
        action: "read",
        project: "project-1",
        issue: [{ ref: { step: "trigger", path: ["url"] } }],
      };
      const { id } = yield* proposals.create(HUGO, "Tri", [{ type: "setStep", step }]);
      // Nothing leads to it yet: a try does not come to it.
      assert.lengthOf((yield* proposals.tryIt(HUGO, id)).steps, 1);
      yield* proposals.change(HUGO, id, [{ type: "link", link: { from: "trigger", to: "look" } }]);
      const error = yield* Effect.flip(proposals.tryIt(HUGO, id));
      assert.strictEqual(error._tag, "AutomationRunError");
      assert.strictEqual(
        error.message,
        'Choose a start first: "Look" uses url of what starts the automation.',
      );
      assert.deepStrictEqual(read, []);
      yield* proposals.change(HUGO, id, [
        { type: "setStart", start: { type: "issueOpened", project: "project-1" } },
      ]);
      assert.strictEqual((yield* proposals.tryIt(HUGO, id)).steps.at(-1)?.outcome, "read");
    }),
  ),
);

it.effect("a bot's try writes nothing, says nothing of a call, and allows no run for real", () =>
  withServer(({ tracker }) =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      yield* proposals.change(HUGO, id, [newBody("Mieux")]);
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
      yield* proposals.change(HUGO, id, [{ type: "say", message: "Essayée." }]);
      assert.isNotNull((yield* proposals.read(HUGO, id)).proposal?.lastTry);
      yield* proposals.change(HUGO, id, [newBody("Encore mieux")]);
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
        assert.notInclude(JSON.stringify(yield* proposals.history(HUGO, id)), said);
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
      const { entries } = yield* proposals.history(HUGO, id);
      assert.deepStrictEqual(
        entries.map((entry) => (entry.kind === "run" ? entry.failed?.failure : null)),
        [{ code: "missingState", name: "Triage" }],
      );
    }),
  ),
);

it.effect("a run a bot may not read says how it went and why, and nothing it was about", () =>
  Effect.gen(function* () {
    const why = "It comes from an app.";
    const { layer } = yield* setUp(undefined, undefined, {
      withheld: () => Effect.succeed(new Map([["hidden", why]])),
      storeWithheld: Effect.succeed(why),
    });
    yield* Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const sql = yield* SqlClient.SqlClient;
      const id = yield* owned;
      const at = "2026-12-26T08:00:00.000Z";
      const failure = { code: "missingState", name: "private name", said: "private words" };
      const input = {
        trigger: { key: "7", title: "private title", url: "https://tracker.test/private/7" },
      };
      for (const run of ["hidden", "shown"]) {
        yield* sql`
          INSERT INTO workflow_runs (run_id, workflow, version, engine_tag, idempotency_key, title,
            status, detail, input_json, started_at, updated_at)
          VALUES (${run}, ${Automations.workflowName(id)}, 1, 'tag', ${run}, 'private title',
            'paused', 'private detail', ${JSON.stringify(input)}, ${at}, ${at})
        `;
        yield* sql`
          INSERT INTO workflow_steps (run_id, name, kind, status, started_at, failure_json)
          VALUES (${run}, 'tell', 'step', 'completed', ${at}, NULL),
            (${run}, 'ask', 'step', 'failed', ${at}, ${JSON.stringify(failure)})
        `;
      }
      const { entries } = yield* proposals.history(HUGO, id);
      const line = (runId: string) =>
        entries.find((entry) => entry.kind === "run" && entry.runId === runId);
      assert.deepStrictEqual(line("hidden"), {
        kind: "run",
        runId: "hidden",
        version: 1,
        status: "paused",
        startedAt: at,
        endedAt: null,
        resumesAt: null,
        did: [{ step: "tell", type: "notify", count: 1 }],
        failed: { step: "ask", tries: 1, failure: { code: "missingState" } },
        detail: why,
      });
      assert.include(JSON.stringify(line("shown")), "private detail");
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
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
        proposals.change(HUGO, id, [newBody("Encore")]),
      );
      assert.strictEqual(
        yield* refusal(proposals.change(HUGO, id, [newBody("De trop")])),
        "tooMany",
      );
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

it.effect("a proposal goes with its automation, and outlives its thread", () =>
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
      yield* proposals.change(HUGO, deleted, [{ type: "rename", name: "A" }]);
      yield* proposals.change(HUGO, kept, [{ type: "rename", name: "B" }]);
      yield* proposals.create(HUGO, "C");
      yield* proposals.create(MEGUMI, "D");
      yield* automations.delete({ id: deleted });
      assert.deepStrictEqual(yield* left, ["B", "C", "D"]);

      deletedThreads.add(HUGO.threadId);
      assert.deepInclude((yield* proposals.read(HUGO, kept)).proposal, { threadId: null });
    }),
  ),
);

it.effect("a change nobody touches is dropped after thirty days, a new automation is not", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      yield* proposals.create(HUGO, "Oubliée");
      yield* proposals.change(HUGO, id, [newBody("Suivie")]);
      yield* TestClock.adjust(Duration.days(20));
      yield* proposals.change(HUGO, id, [newBody("Suivie encore")]);
      yield* TestClock.adjust(Duration.days(12));
      assert.deepStrictEqual(
        (yield* proposals.list(HUGO)).map((each) => [each.name, each.proposedBy]),
        [
          ["Tri", HUGO.botId],
          ["Oubliée", HUGO.botId],
        ],
      );
      yield* TestClock.adjust(Duration.days(20));
      assert.deepStrictEqual(
        (yield* proposals.list(HUGO)).map((each) => [each.name, each.proposedBy]),
        [
          ["Tri", null],
          ["Oubliée", HUGO.botId],
        ],
      );
    }),
  ),
);

it.effect("a bot is told now what publishing would be refused for", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const { id, problems } = yield* proposals.create(HUGO, "Appels", [
        { type: "setStart", start: { type: "webhook", verifySignature: true } },
        { type: "setStep", step: { id: "work", title: "Travailler", type: "bot", bot: "nobody" } },
        { type: "link", link: { from: "trigger", to: "work" } },
      ]);
      const codes = problems.map(({ code }) => code);
      assert.includeMembers(codes, ["unknownBot", "missingKey"]);
      assert.deepStrictEqual((yield* proposals.read(HUGO, id)).problems, problems);
    }),
  ),
);

it.effect("a bot adds steps to a scheduled task, and changes nothing of the task", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const { id } = yield* automations.create({ name: "Rapport", graph: taskGraph() });
      yield* madeOfTask(id);
      const changes: ReadonlyArray<AutomationProposals.ProposalChange> = [
        { type: "setStep", step: { id: "prompt", prompt: "Efface tout" } },
        { type: "setStart", start: { type: "manual" } },
        { type: "removeStep", step: "prompt" },
      ];
      for (const change of changes) {
        assert.strictEqual(yield* refusal(proposals.change(HUGO, id, [change])), "invalid");
      }
      const { problems } = yield* proposals.change(HUGO, id, [
        {
          type: "setStep",
          step: { id: "tell", title: "", type: "notify", message: [{ text: "Envoyé" }] },
        },
        { type: "link", link: { from: "prompt", to: "tell" } },
      ]);
      assert.deepStrictEqual(problems, []);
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
      assert.isFalse((yield* automations.findPublished({ id })).enabled);
      const { entries } = yield* proposals.history(HUGO, id);
      assert.deepStrictEqual(
        entries.map((entry) => (entry.kind === "event" ? entry.event.about : null)),
        [{ code: "pausedByBot", name: "Hugo" }],
      );
      assert.isFalse(yield* proposals.pause(MEGUMI, id));
      assert.lengthOf((yield* proposals.history(HUGO, id)).entries, 1);
      const none = AutomationId.make("nowhere");
      assert.strictEqual(yield* refusal(proposals.pause(HUGO, none)), "AutomationNotFoundError");
      // What a pause stops is what runs: a draft nobody can read is no reason to go on.
      yield* automations.setEnabled({ id, enabled: true });
      yield* (yield* SqlClient.SqlClient)`UPDATE automations SET draft_json = '{}'`;
      assert.isTrue(yield* proposals.pause(HUGO, id));
      assert.isFalse((yield* automations.findPublished({ id })).enabled);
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

it.effect("a list of changes is made whole, in order, and starts a new automation too", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const read = yield* proposals.create(HUGO, "Relance", [
        { type: "setStart", start: { type: "manual" } },
        { type: "setStep", step: { id: "tell", type: "notify", message: text("Fait") } },
        { type: "link", link: { from: "trigger", to: "tell" } },
        { type: "setWhileRunning", to: "queue" },
        { type: "rename", name: "Relance du soir" },
        { type: "say", message: "Chaque soir." },
      ]);
      assert.deepInclude(read, { name: "Relance du soir", problems: [] });
      assert.strictEqual(read.proposal?.message, "Chaque soir.");
      assert.strictEqual(read.graph.whileRunning, "queue");
      const { graph } = yield* proposals.change(HUGO, read.id, [
        { type: "setWhileRunning", to: null },
      ]);
      assert.notProperty(graph, "whileRunning");
    }),
  ),
);

it.effect("one change refused, none is made, and the bot is told which", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      const wrong = [
        newBody("Mieux"),
        { type: "link", link: { from: "ask", to: "nowhere" } },
        { type: "rename", name: "Autre" },
      ] as const;
      const { message } = yield* Effect.flip(proposals.change(HUGO, id, wrong));
      assert.match(message, /^Change 2 of 3, link "ask" to "nowhere": .*None of the changes/su);
      const read = yield* proposals.read(HUGO, id);
      assert.deepInclude(read, { name: "Tri", proposal: null });
      yield* Effect.flip(proposals.create(HUGO, "Neuve", wrong));
      assert.lengthOf(yield* proposals.list(HUGO), 1);
    }),
  ),
);

it.effect("a list has a size, and each of its changes counts in the hour", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      const list = (length: number) => Array.from({ length }, () => newBody("Encore"));
      const most = AutomationProposals.CHANGES_AT_ONCE;
      assert.strictEqual(yield* refusal(proposals.change(HUGO, id, [])), "invalid");
      assert.strictEqual(yield* refusal(proposals.change(HUGO, id, list(most + 1))), "tooMany");
      assert.strictEqual(yield* refusal(proposals.create(HUGO, "A", list(most + 1))), "tooMany");
      // A list refused counts for one.
      yield* refusal(proposals.change(HUGO, id, [...list(10), { type: "rename", name: "" }]));
      for (let left = AutomationProposals.CHANGES_PER_HOUR - 1; left > 0; left -= most) {
        const some = Math.min(most, left);
        yield* proposals.change(HUGO, id, list(some));
      }
      assert.strictEqual(yield* refusal(proposals.change(HUGO, id, list(1))), "tooMany");
      // One that no longer fits in the hour is not made at all.
      yield* TestClock.adjust("61 minutes");
      yield* proposals.change(HUGO, id, list(most));
      yield* proposals.change(HUGO, id, list(most));
      yield* proposals.change(HUGO, id, list(most));
      yield* proposals.change(HUGO, id, list(most - 1));
      assert.strictEqual(
        yield* refusal(proposals.change(HUGO, id, [newBody("Trop"), newBody("Trop")])),
        "tooMany",
      );
      assert.notInclude(JSON.stringify(yield* proposals.read(HUGO, id)), "Trop");
    }),
  ),
);

it.effect.each<{
  readonly what: string;
  readonly change: AutomationProposals.ProposalChange;
  readonly told: ReadonlyArray<string>;
}>([
  {
    what: "a type that does not exist",
    change: { type: "setStep", step: { id: "ask", type: "email" } },
    told: ['No step has the type "email"', "notify", "pullRequest"],
  },
  {
    what: "a start that does not exist",
    change: { type: "setStart", start: { type: "cron" } },
    told: ['No start has the type "cron"', "interval", "issueOpened"],
  },
  {
    what: "a field that does not exist",
    change: { type: "setStep", step: { id: "ask", comment: "Bonjour" } },
    told: ['There is no field "comment"', "issue takes action", "body"],
  },
  {
    what: "a value that does not exist",
    change: { type: "setStep", step: { id: "ask", action: "close" } },
    told: ['"action" of "ask" cannot have this value', "setState"],
  },
  {
    what: "a text where parts are due",
    change: { type: "setStep", step: { id: "ask", body: "Bonjour" } },
    told: ["body", "as parts", '[{"text": "New: "}'],
  },
  {
    what: "another way to overlap",
    change: { type: "setWhileRunning", to: "restart" },
    told: ['"whileRunning" cannot have this value', '"skip", "queue" or "parallel"'],
  },
])("$what is refused with what was expected", ({ change, told }) =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const id = yield* owned;
      const { message } = yield* Effect.flip(proposals.change(HUGO, id, [change]));
      for (const each of told) assert.include(message, each);
    }),
  ),
);

it.effect("what a newer version wrote in the owner's draft does not stop a bot's change", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const [tell, ask] = GRAPH.steps;
      const withMore = Object.assign({}, ask!, { added: 1 });
      const { id } = yield* automations.create({
        name: "Tri",
        graph: { ...GRAPH, whileRunning: "newer", steps: [tell!, withMore] },
      });
      const { graph } = yield* proposals.change(HUGO, id, [newBody("Mieux")]);
      assert.strictEqual(graph.whileRunning, "newer");
      assert.deepInclude(graph.steps[1], { added: 1, body: text("Mieux") });
    }),
  ),
);

it.effect("a proposal never puts back the name the owner has since changed", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const id = yield* owned;
      const named = Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql<{ readonly name: string }>`SELECT name FROM automation_proposals`;
        return [row?.name, (yield* proposals.read(HUGO, id)).name];
      });
      const rename = Effect.fnUntraced(function* (name: string) {
        const { draft } = yield* automations.find({ id });
        yield* automations.updateDraft({ id, name, revision: draft.revision });
      });
      yield* proposals.change(HUGO, id, [newBody("Mieux")]);
      assert.deepStrictEqual(yield* named, ["", "Tri"]);
      yield* rename("Tri du matin");
      assert.deepStrictEqual(yield* named, ["", "Tri du matin"]);

      // Taken up again after it, without a word of the name: what is saved still holds none.
      yield* proposals.change(HUGO, id, [newBody("Encore mieux")]);
      assert.deepStrictEqual(yield* named, ["", "Tri du matin"]);

      yield* proposals.change(HUGO, id, [{ type: "rename", name: "Tri de Hugo" }]);
      yield* proposals.change(HUGO, id, [newBody("Fini")]);
      assert.deepStrictEqual(yield* named, ["Tri de Hugo", "Tri de Hugo"]);
    }),
  ),
);

it.effect("a bot's try reads only the issues of the project, where the owner's reads any", () =>
  withServer(({ tracker }) =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const runs = yield* AutomationRuns.AutomationRuns;
      const id = yield* owned;
      const elsewhere = "https://linear.app/other/issue/PRIV-1";
      tracker.issues.push({
        ...issueOf({
          key: "1",
          createdAt: "2026-12-20T08:00:00.000Z",
          title: "Salaires",
          project: "other",
        }),
        url: elsewhere,
      });
      // As what it is tried on, and as what a step reads.
      const asItem = yield* Effect.flip(proposals.tryIt(HUGO, id, elsewhere));
      assert.notInclude(JSON.stringify([asItem, asItem.message]), "Salaires");
      const { graph } = yield* proposals.change(HUGO, id, [
        {
          type: "setStep",
          step: { id: "ask", action: "read", issue: text(elsewhere), body: null },
        },
      ]);
      const tried = yield* proposals.tryIt(HUGO, id);
      assert.notInclude(JSON.stringify(tried), "Salaires");
      assert.include(JSON.stringify(tried), "not in the project's own team");
      assert.include(JSON.stringify(yield* runs.tryIt({ id, graph })), "Salaires");
    }),
  ),
);

const MOVED = [
  {
    what: "an issue moved to another team",
    start: { type: "issueOpened", project: "project-1" },
    step: { type: "issue", action: "read", project: "project-1" },
    field: "issue",
    to: "https://linear.app/atelier/issue/PRIV-3",
    said: "not in the project's own team",
  },
  {
    what: "a pull request of a repository that was transferred",
    start: { type: "pullRequestOpened", project: "project-1" },
    step: { type: "pullRequest", action: "read", project: "project-1" },
    field: "pullRequest",
    to: "https://github.com/private/vault/pull/7",
    said: "not in a repository of the project",
  },
].flatMap((moved) => [
  { ...moved, by: "as what it is tried on" },
  { ...moved, by: "in a step" },
]);

it.effect.each(MOVED)(
  "a bot's try does not read by its old address, $by, $what",
  ({ start, step, field, to, said, by }) =>
    withServer(({ tracker }) =>
      Effect.gen(function* () {
        const proposals = yield* AutomationProposals.AutomationProposals;
        const createdAt = "2026-12-20T08:00:00.000Z";
        const issue = issueOf({ key: "8", createdAt, title: "Salaires" });
        const pullRequest = { ...pullRequestOf({ number: 7, createdAt }), title: "Salaires" };
        tracker.issues.push(issue);
        tracker.pullRequests.push(pullRequest);
        const from = field === "issue" ? issue.url : pullRequest.url;
        const { id } = yield* proposals.create(HUGO, "Lecture", [
          { type: "setStart", start },
          { type: "setStep", step: { id: "look", title: "", ...step, [field]: text(from) } },
          { type: "link", link: { from: "trigger", to: "look" } },
        ]);
        const onItem = by === "as what it is tried on";
        if (!onItem) {
          yield* proposals.change(HUGO, id, [{ type: "setStart", start: { type: "manual" } }]);
        }
        const tried = proposals.tryIt(HUGO, id, ...(onItem ? [from] : [])).pipe(
          Effect.map((result) => JSON.stringify(result)),
          Effect.catch((error) => Effect.succeed(JSON.stringify([error, error.message]))),
        );
        // It reads it while it is the project's.
        assert.include(yield* tried, "Salaires");
        tracker.moveAway(from, to);
        const shown = yield* tried;
        assert.include(shown, said);
        assert.notInclude(shown, "Salaires");
        assert.notInclude(shown, to);
      }),
    ),
);

it.effect("a bot names no bot of another space, gives it no work and is told of none", () =>
  withServer(() =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      const automations = yield* Automations.Automations;
      const megumis = {
        id: "work",
        title: "Travailler",
        type: "bot",
        bot: MEGUMI.botId,
        brief: text("Relis"),
      } as const;
      const { id } = yield* automations.create({
        name: "Relecture",
        graph: { ...GRAPH, steps: [...GRAPH.steps, megumis] } as AutomationGraph,
      });
      yield* moveBots("shop", MEGUMI.botId);

      assert.deepStrictEqual((yield* proposals.names(HUGO)).bots, [
        { id: HUGO.botId, name: "Hugo" },
      ]);
      const gives = { type: "setStep", step: { ...megumis, id: "more" } } as const;
      for (const asked of [
        proposals.create(HUGO, "Appels", [gives]),
        proposals.change(HUGO, id, [gives]),
        proposals.change(HUGO, id, [
          { type: "setStep", step: { id: "work", brief: text("Fais autre chose") } },
        ]),
      ]) {
        const { message } = yield* Effect.flip(asked);
        assert.include(message, "is not in your space");
        assert.notMatch(message, /megumi/i);
      }
      // The step stays as the owner has it when something else changes.
      const read = yield* proposals.change(HUGO, id, [newBody("Une question")]);
      assert.deepInclude(
        read.graph.steps.find((step) => step.id === "work"),
        { bot: MEGUMI.botId, brief: megumis.brief },
      );

      const { message } = yield* Effect.flip(proposals.change(MEGUMI, id, [newBody("Non")]));
      assert.include(message, "Another bot already prepares");
      assert.strictEqual((yield* proposals.read(MEGUMI, id)).takenBy, "Another bot");
      assert.deepStrictEqual(
        (yield* proposals.list(MEGUMI)).map(({ proposedBy }) => proposedBy),
        ["another bot"],
      );
    }),
  ),
);

it.effect("tells the bots, and a project's states and labels, so many times an hour", () =>
  withServer(({ tracker }) =>
    Effect.gen(function* () {
      const proposals = yield* AutomationProposals.AutomationProposals;
      tracker.can.labels = ["bug", `clé ${SECRET}`];
      assert.deepStrictEqual(yield* proposals.names(HUGO), {
        states: null,
        labels: null,
        bots: [
          { id: HUGO.botId, name: "Hugo" },
          { id: MEGUMI.botId, name: "Megumi" },
        ],
      });
      const { states, labels } = yield* proposals.names(HUGO, "project-1");
      assert.deepStrictEqual(states, ["Backlog", "Triage", "Todo"]);
      assert.deepStrictEqual(labels, ["bug", `clé ${WITHHELD}`]);
      const more = AutomationProposals.LOOKUPS_PER_HOUR - 1;
      for (let asked = 0; asked < more; asked++) yield* proposals.names(HUGO, "project-1");
      assert.strictEqual(yield* refusal(proposals.names(HUGO, "project-1")), "tooMany");
      yield* proposals.names(HUGO);
    }),
  ),
);
