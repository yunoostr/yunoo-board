// The owner decides on what a bot prepared: what they were shown is applied whole or not at all,
// nothing is turned on by it, and what they changed since is never written over.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type AutomationProposalList, BotId, ThreadId, WITHHELD } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as AutomationProposals from "./AutomationProposals.ts";
import * as AutomationReview from "./AutomationReview.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { GRAPH, owned, SECRET, setUp } from "./testing/proposalServer.ts";

const text = (value: string) => [{ text: value }];
const proposer = (botId: string) =>
  ({
    botId: BotId.make(botId),
    threadId: ThreadId.make(`thread-${botId}`),
  }) as AutomationProposals.Proposer;
const HUGO = proposer("hugo");
const MEGUMI = proposer("megumi");
const newBody = (value: string) =>
  ({ type: "setStep", step: { id: "ask", body: text(value) } }) as const;
/** A whole automation, as a bot writes one from nothing. */
const WHOLE = [
  { type: "setStart", start: { type: "issueOpened", project: "project-1" } },
  { type: "setStep", step: { id: "tell", title: "Tell", type: "notify", message: text("New") } },
  { type: "link", link: { from: "trigger", to: "tell" } },
] as const;

const services = Effect.gen(function* () {
  return {
    review: yield* AutomationReview.AutomationReview,
    proposals: yield* AutomationProposals.AutomationProposals,
    automations: yield* Automations.Automations,
    runs: yield* AutomationRuns.AutomationRuns,
    sql: yield* SqlClient.SqlClient,
  };
});
const withServer = <A, E>(
  use: (
    on: Effect.Success<typeof services>,
    server: Effect.Success<ReturnType<typeof setUp>>,
  ) => Effect.Effect<A, E, Automations.Automations>,
  settings?: Parameters<typeof setUp>[1],
) =>
  Effect.gen(function* () {
    const server = yield* setUp(undefined, settings);
    return yield* Effect.flatMap(services, (on) => use(on, server)).pipe(
      Effect.provide(server.layer),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const why = <A, E extends { readonly _tag: string }, R>(asked: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(asked), (error) =>
    "what" in error ? `${error._tag}:${String(error.what)}` : error._tag,
  );

it.effect("applies a change as the owner saw it, once, and what is on goes on", () =>
  withServer(({ review, proposals, automations, sql }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      yield* proposals.change(HUGO, id, [
        newBody("Three questions"),
        { type: "rename", name: "Triage" },
        { type: "say", message: "Asks one more." },
      ]);
      const seen = yield* review.get({ id }, true);
      assert.deepInclude(seen, {
        isNew: false,
        name: "Triage",
        message: "Asks one more.",
        isStale: false,
        threadId: HUGO.threadId,
        trigger: "issueOpened",
        problems: [],
      });
      assert.deepStrictEqual(seen.automation?.published, GRAPH);

      // From two windows at once, then again after a lost answer.
      const input = { id, stamp: seen.stamp };
      const twice = yield* Effect.all([review.apply(input, true), review.apply(input, true)], {
        concurrency: "unbounded",
      });
      const again = yield* review.apply(input, true);
      for (const applied of [...twice, again]) {
        assert.deepInclude(applied, { name: "Triage", enabled: true, publishedVersion: 2 });
        assert.deepStrictEqual(applied.published, seen.graph);
        assert.deepStrictEqual(applied.draft.graph, seen.graph);
      }
      assert.lengthOf(yield* sql`SELECT 1 FROM automation_versions`, 2);
      assert.deepStrictEqual((yield* proposals.read(HUGO, id)).decided?.outcome, "applied");
      assert.isTrue((yield* automations.find({ id })).enabled);
    }),
  ),
);

it.effect("a new automation is applied under its id, off, and is then turned on", () =>
  withServer(({ review, proposals, automations, runs }) =>
    Effect.gen(function* () {
      const { id } = yield* proposals.create(HUGO, "News", WHOLE);
      const { stamp, isNew, automation } = yield* review.get({ id }, true);
      assert.deepStrictEqual([isNew, automation], [true, null]);
      const applied = yield* review.apply({ id, stamp }, true);
      assert.deepInclude(applied, { id, name: "News", enabled: false, publishedVersion: 1 });
      assert.deepStrictEqual(yield* automations.startingOn(["issueOpened"]), []);

      // Turning it on failed: asked again, only that is done again.
      assert.isTrue((yield* runs.setEnabled({ id, enabled: true })).enabled);
      assert.strictEqual((yield* review.apply({ id, stamp }, true)).publishedVersion, 1);
    }),
  ),
);

it.effect("the owner tries a new one on its canvas before there is any automation", () =>
  withServer(({ review, proposals, automations, runs }) =>
    Effect.gen(function* () {
      const { id } = yield* proposals.create(HUGO, "News", [
        { type: "setStart", start: { type: "manual" } },
        ...WHOLE.slice(1),
      ]);
      const { graph, stamp } = yield* review.get({ id }, true);
      const { steps } = yield* runs.tryIt({ id, graph });
      assert.deepInclude(steps.at(-1), { step: "tell", outcome: "held" });
      // It made nothing of it: still its bot's, as the owner was shown it.
      assert.strictEqual((yield* review.get({ id }, true)).stamp, stamp);
      assert.lengthOf((yield* automations.list).automations, 0);
    }),
  ),
);

it.effect("tells what a change gives up, and applies it for no more than was agreed to", () =>
  withServer(({ review, proposals, automations, sql }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      const keep = (key: string) => sql`
        INSERT INTO automation_held_starts VALUES
          (${id}, ${key}, '{}', 'issueOpened:project-1', '2026-12-23T08:00:00.000Z')
      `;
      yield* keep("one");
      yield* proposals.change(HUGO, id, [newBody("Three questions")]);
      const same = yield* review.get({ id }, true);
      const none = { starts: 0, deletesAddress: false, isMoreUnread: false };
      assert.deepStrictEqual(yield* review.loss({ id, stamp: same.stamp }), none);

      yield* proposals.change(HUGO, id, [
        { type: "setStart", start: { type: "issueOpened", project: "project-2" } },
      ]);
      assert.strictEqual(
        yield* why(review.loss({ id, stamp: same.stamp })),
        "AutomationConflictError:proposal",
      );
      const { stamp } = yield* review.get({ id }, true);
      const agreed = yield* review.loss({ id, stamp });
      assert.deepStrictEqual(agreed, { ...none, starts: 1 });
      yield* keep("two");
      assert.strictEqual(
        yield* why(review.apply({ id, stamp, agreed }, true)),
        "AutomationLossError",
      );
      // Still to decide on, and nothing went.
      assert.strictEqual((yield* review.get({ id }, true)).stamp, stamp);
      assert.lengthOf(yield* sql`SELECT 1 FROM automation_held_starts`, 2);
      assert.strictEqual((yield* automations.find({ id })).publishedVersion, 1);
      yield* review.apply({ id, stamp, agreed: { ...agreed, starts: 2 } }, true);
      assert.lengthOf(yield* sql`SELECT 1 FROM automation_held_starts`, 0);
    }),
  ),
);

it.effect("one that was paused stays paused once a change is applied", () =>
  withServer(({ review, proposals, automations }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      yield* automations.setEnabled({ id, enabled: false });
      yield* proposals.change(HUGO, id, [newBody("Better")]);
      const { stamp } = yield* review.get({ id }, true);
      assert.isFalse((yield* review.apply({ id, stamp }, true)).enabled);
    }),
  ),
);

it.effect("what the owner changed since is never written over", () =>
  withServer(({ review, proposals, automations }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      yield* proposals.change(HUGO, id, [newBody("Better")]);
      const { stamp } = yield* review.get({ id }, true);
      const mine = { ...GRAPH, whileRunning: "skip" };
      yield* automations.updateDraft({ id, revision: 0, graph: mine });
      assert.isTrue((yield* review.get({ id }, true)).isStale);
      assert.strictEqual(
        yield* why(review.apply({ id, stamp }, true)),
        "AutomationConflictError:draft",
      );
      yield* automations.publish({ id, revision: 1, baseVersion: 1 });
      assert.strictEqual(
        yield* why(review.apply({ id, stamp }, true)),
        "AutomationConflictError:version",
      );
      const { draft, publishedVersion } = yield* automations.find({ id });
      assert.deepStrictEqual([draft.graph, draft.revision, publishedVersion], [mine, 1, 2]);
    }),
  ),
);

it.effect("what the bot changed since the owner looked is shown to them first", () =>
  withServer(({ review, proposals, automations }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      const { id: made } = yield* proposals.create(HUGO, "News", WHOLE);
      yield* proposals.change(HUGO, id, [newBody("Seen")]);
      const seen = yield* review.get({ id }, true);
      const seenNew = yield* review.get({ id: made }, true);
      yield* proposals.change(HUGO, id, [newBody("Not seen")]);
      yield* proposals.change(HUGO, made, [{ type: "rename", name: "Other" }]);
      const conflict = "AutomationConflictError:proposal";
      assert.strictEqual(yield* why(review.apply({ id, stamp: seen.stamp }, true)), conflict);
      const input = { id: made, stamp: seenNew.stamp };
      assert.strictEqual(yield* why(review.apply(input, true)), conflict);
      assert.strictEqual(yield* why(review.keep(input)), conflict);
      assert.strictEqual((yield* automations.find({ id })).publishedVersion, 1);
      assert.strictEqual(yield* why(automations.find({ id: made })), "AutomationNotFoundError");

      // A word more to the owner changes nothing of what is applied.
      const last = yield* review.get({ id }, true);
      yield* proposals.change(HUGO, id, [{ type: "say", message: "Look" }]);
      assert.strictEqual(
        (yield* review.apply({ id, stamp: last.stamp }, true)).publishedVersion,
        2,
      );
    }),
  ),
);

it.effect(
  "a publication refused leaves the draft, the versions and the proposal as they were",
  () =>
    withServer(({ review, proposals, automations, sql }) =>
      Effect.gen(function* () {
        const id = yield* owned;
        const before = yield* automations.find({ id });
        // Refused by the graph itself, once the draft is written: all of it is undone.
        yield* proposals.change(HUGO, id, [{ type: "setStart", start: { project: null } }]);
        const { id: made } = yield* proposals.create(HUGO, "Empty");
        for (const each of [id, made]) {
          const { stamp, problems } = yield* review.get({ id: each }, true);
          assert.isNotEmpty(problems);
          assert.strictEqual(
            yield* why(review.apply({ id: each, stamp }, true)),
            "AutomationGraphError",
          );
          assert.strictEqual((yield* review.get({ id: each }, true)).stamp, stamp);
        }
        assert.deepStrictEqual(yield* automations.find({ id }), before);
        assert.strictEqual(yield* why(automations.find({ id: made })), "AutomationNotFoundError");
        assert.deepStrictEqual(yield* sql`SELECT * FROM automation_proposal_ends`, []);
      }),
    ),
);

it.effect("a workflow step is applied only by who may run code here", () =>
  withServer(({ review, proposals }) =>
    Effect.gen(function* () {
      const { id } = yield* proposals.create(HUGO, "Deploy", [
        WHOLE[0],
        { type: "setStep", step: { id: "go", title: "Go", type: "workflow", workflow: "deploy" } },
        { type: "link", link: { from: "trigger", to: "go" } },
      ]);
      const codes = Effect.map(review.get({ id }, false), ({ problems }) =>
        problems.map(({ code }) => code),
      );
      assert.include(yield* codes, "needsTerminalAccess");
      const { stamp } = yield* review.get({ id }, false);
      assert.strictEqual(yield* why(review.apply({ id, stamp }, false)), "AutomationGraphError");
    }),
  ),
);

it.effect("a name the owner gives after the bot's own is kept", () =>
  withServer(({ review, proposals, automations }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      yield* proposals.change(HUGO, id, [{ type: "rename", name: "Hugo's" }, newBody("Better")]);
      yield* automations.updateDraft({ id, name: "Mine", revision: 0 });
      const { name, stamp } = yield* review.get({ id }, true);
      assert.strictEqual(name, "Mine");
      assert.strictEqual((yield* review.apply({ id, stamp }, true)).name, "Mine");
    }),
  ),
);

it.effect.each<[string, string, string | undefined, string]>([
  ["is kept as stored", "x'00ff'", undefined, "00FF"],
  ["is kept whole", `'${"n".repeat(400)}'`, undefined, "6E".repeat(400)],
  ["gives way to the bot's", "x'00ff'", "Triage", "547269616765"],
])("a damaged name %s when a change is applied", ([, damaged, given, kept]) =>
  withServer(({ review, proposals, sql }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      yield* sql`UPDATE automations SET name = ${sql.literal(damaged)}`;
      yield* proposals.change(HUGO, id, [
        newBody("Better"),
        ...(given === undefined ? [] : [{ type: "rename", name: given } as const]),
      ]);
      const { stamp } = yield* review.get({ id }, true);
      yield* review.apply({ id, stamp }, true);
      assert.deepStrictEqual(yield* sql`SELECT hex(name) AS name FROM automations`, [
        { name: kept },
      ]);
    }),
  ),
);

it.effect("a new one is taken as the owner's draft, a change to an automation is not", () =>
  withServer(({ review, proposals }) =>
    Effect.gen(function* () {
      const { id } = yield* proposals.create(HUGO, "News", WHOLE);
      const { stamp, graph } = yield* review.get({ id }, true);
      const kept = yield* review.keep({ id, stamp });
      assert.deepInclude(kept, { id, name: "News", enabled: false, publishedVersion: null });
      assert.deepStrictEqual(kept.draft.graph, graph);
      assert.strictEqual((yield* review.keep({ id, stamp })).draft.revision, 0);

      const mine = yield* owned;
      yield* proposals.change(HUGO, mine, [newBody("Better")]);
      const change = yield* review.get({ id: mine }, true);
      assert.strictEqual(
        yield* why(review.keep({ id: mine, stamp: change.stamp })),
        "AutomationConflictError:proposal",
      );
    }),
  ),
);

it.effect("a new one with no start is read, tried and kept with its links, and not applied", () =>
  withServer(({ review, proposals }) =>
    Effect.gen(function* () {
      const { id, problems } = yield* proposals.create(HUGO, "News", WHOLE.slice(1));
      assert.deepStrictEqual(
        problems.map(({ code }) => code),
        ["noTrigger"],
      );
      const { steps } = yield* proposals.tryIt(HUGO, id);
      assert.deepInclude(steps.at(-1), { step: "tell", outcome: "held" });
      const { stamp, graph } = yield* review.get({ id }, true);
      assert.deepStrictEqual([graph.trigger, graph.links.length], [null, WHOLE.length - 2]);
      assert.strictEqual(yield* why(review.apply({ id, stamp }, true)), "AutomationGraphError");
      assert.deepStrictEqual((yield* review.keep({ id, stamp })).draft.graph, graph);
    }),
  ),
);

it.effect("a refusal drops the proposal, changes nothing else, and its bot can read it", () =>
  withServer(({ review, proposals, automations }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      const before = yield* automations.find({ id });
      yield* proposals.change(HUGO, id, [newBody("Better")]);
      const { id: made } = yield* proposals.create(HUGO, "News", WHOLE);
      const { stamp } = yield* review.get({ id }, true);
      const refusal = { id: made, stamp: (yield* review.get({ id: made }, true)).stamp };
      for (const each of [{ id, stamp }, refusal, refusal]) yield* review.refuse(each);
      assert.strictEqual(yield* why(review.apply({ id, stamp }, true)), "AutomationNotFoundError");
      assert.deepStrictEqual(yield* automations.find({ id }), before);

      const read = yield* proposals.read(HUGO, id);
      assert.deepStrictEqual([read.proposal, read.decided?.outcome], [null, "refused"]);
      assert.isNull((yield* proposals.read(MEGUMI, id)).decided);
      const told = yield* Effect.flip(proposals.read(HUGO, made));
      assert.include(told, { _tag: "AutomationProposalError", code: "refusedByOwner" });
      assert.strictEqual(yield* why(proposals.read(MEGUMI, made)), "AutomationNotFoundError");

      // It may propose again, and that one is decided on its own.
      yield* proposals.change(HUGO, id, [newBody("Better still")]);
      assert.isNull((yield* proposals.read(HUGO, id)).decided);
    }),
  ),
);

it.effect("a refusal drops only what the owner was shown, however late it comes", () =>
  withServer(({ review, proposals, automations }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      const change = proposals.change(HUGO, id, [newBody("Better")]);
      const seen = Effect.map(review.get({ id }, true), ({ stamp }) => ({ id, stamp }));
      yield* change;
      const first = yield* seen;
      yield* proposals.change(HUGO, id, [newBody("Not seen")]);
      assert.strictEqual(yield* why(review.refuse(first)), "AutomationConflictError:proposal");
      const second = yield* seen;
      yield* review.refuse(second);

      // Its answer was lost and it is sent again, once the bot made the very same proposal anew.
      yield* TestClock.adjust("1 second");
      yield* proposals.change(HUGO, id, [newBody("Not seen")]);
      yield* review.refuse(second);
      assert.isNotNull((yield* proposals.read(HUGO, id)).proposal);

      // One the owner's own changes left behind can still be refused.
      const third = yield* seen;
      yield* automations.updateDraft({ id, revision: 0, graph: GRAPH });
      yield* review.refuse(third);
      assert.isNull((yield* proposals.read(HUGO, id)).proposal);
    }),
  ),
);

it.effect("a secret kept since is withheld from the bot's words and its try", () =>
  withServer(({ review, proposals, sql }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      yield* proposals.change(HUGO, id, [{ type: "say", message: "Look" }]);
      yield* proposals.tryIt(HUGO, id);
      // Written while the server did not know it for a secret.
      yield* sql`
        UPDATE automation_proposals SET message = ${`Uses ${SECRET}`},
          last_try_json = replace(last_try_json, 'Export vide', ${SECRET})
      `;
      const [row] = yield* sql<{ readonly tried: string }>`
        SELECT last_try_json AS "tried" FROM automation_proposals
      `;
      assert.include(row?.tried, SECRET);
      const read = yield* review.get({ id }, true);
      assert.strictEqual(read.message, `Uses ${WITHHELD}`);
      assert.include(JSON.stringify(read.lastTry), WITHHELD);
      assert.notInclude(JSON.stringify(read.lastTry), SECRET);
      const [list] = yield* Stream.runCollect(Stream.take(review.list, 1));
      assert.strictEqual(list?.proposals[0]?.message, `Uses ${WITHHELD}`);
    }),
  ),
);

it.effect("the owner's list follows what bots prepare and what is decided", () =>
  withServer(({ review, proposals, automations }, { deletedThreads }) =>
    Effect.gen(function* () {
      const id = yield* owned;
      const seen = yield* Queue.unbounded<AutomationProposalList>();
      yield* review.list.pipe(
        Stream.runForEach((list) => Queue.offer(seen, list)),
        Effect.forkScoped,
      );
      /** The first list that is as asked. */
      const until = Effect.fnUntraced(function* (is: (list: AutomationProposalList) => boolean) {
        let list = yield* Queue.take(seen);
        while (!is(list)) list = yield* Queue.take(seen);
        return list;
      });
      yield* until(({ proposals: all }) => all.length === 0);
      deletedThreads.add(MEGUMI.threadId);
      yield* proposals.change(HUGO, id, [newBody("Better")]);
      yield* until(({ proposals: all }) => all.length === 1);
      yield* TestClock.adjust("1 second");
      const { id: made } = yield* proposals.create(MEGUMI, "News", WHOLE);
      const both = yield* until(({ proposals: all }) => all.length === 2);
      assert.deepStrictEqual(
        both.proposals.map((each) => [each.id, each.botId, each.threadId, each.isNew, each.steps]),
        [
          [id, HUGO.botId, HUGO.threadId, false, ["notify", "issue"]],
          [made, MEGUMI.botId, null, true, ["notify"]],
        ],
      );
      yield* automations.updateDraft({ id, revision: 0, graph: GRAPH });
      yield* until(({ proposals: all }) => all[0]?.isStale === true);
      yield* review.refuse({ id: made, stamp: both.proposals[1]!.stamp });
      const { ended } = yield* until(({ proposals: all }) => all.length === 1);
      assert.deepStrictEqual(
        ended.map((end) => [end.id, end.outcome, end.threadId]),
        [[made, "refused", MEGUMI.threadId]],
      );
      yield* automations.delete({ id });
      yield* until(({ proposals: all }) => all.length === 0);
    }).pipe(Effect.scoped),
  ),
);

it.effect("a deleted bot leaves the new ones it prepared as the owner's drafts", () =>
  withServer(
    ({ review, sql }) =>
      Effect.gen(function* () {
        const graph = JSON.stringify(GRAPH);
        const now = "2026-12-26T09:00:00.000Z";
        yield* sql`
          INSERT INTO automations (
            automation_id, name, draft_json, draft_updated_at, created_at, updated_at
          ) VALUES ('mine', 'Mine', ${graph}, ${now}, ${now}, ${now})
        `;
        for (const [id, automation, bot] of [
          ["mine", "mine", "hugo"],
          ["new", null, "hugo"],
          ["other", null, "megumi"],
        ] as const) {
          yield* sql`
            INSERT INTO automation_proposals (
              proposal_id, automation_id, bot_id, thread_id, name, graph_json, base_revision,
              created_at, updated_at
            ) VALUES (${id}, ${automation}, ${bot}, 'thread', ${id}, ${graph}, 0, ${now}, ${now})
          `;
        }
        yield* sql`INSERT INTO space_bots VALUES ('hugo', 'shop'), ('megumi', 'kiln')`;
        // With automations off too: a bot is deleted whatever that setting says.
        yield* review.forgetBot(HUGO.botId);
        assert.deepStrictEqual(
          yield* sql`
            SELECT automation_id AS "id", name, enabled, published_version AS "version",
              space_id AS "space"
            FROM automations ORDER BY automation_id
          `,
          [
            { id: "mine", name: "Mine", enabled: 0, version: null, space: null },
            // In the space of the bot that prepared it.
            { id: "new", name: "new", enabled: 0, version: null, space: "shop" },
          ],
        );
        assert.deepStrictEqual(yield* sql`SELECT proposal_id AS "id" FROM automation_proposals`, [
          { id: "other" },
        ]);
        assert.strictEqual(
          yield* why(review.get({ id: "other" as never }, true)),
          "AutomationsDisabledError",
        );
      }),
    { automationsEnabled: false },
  ),
);
