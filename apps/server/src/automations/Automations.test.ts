import { type AutomationGraph, AutomationId } from "@yunoo/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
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
        saved.draft.problems.map((problem) => `${problem.step}:${problem.detail}`),
        ["trigger:time", "trigger:timeZone", "tell:message"],
      );
      const refused = yield* failureTag(
        automations.publish({ id: created.id, baseVersion: null, revision: saved.draft.revision }),
      );
      assert.strictEqual(refused, "AutomationGraphError");
      assert.strictEqual((yield* automations.get({ id: created.id })).publishedVersion, null);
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
        automations.updateDraft({ id: created.id, revision: 0, name: "Autre" }),
      );
      assert.strictEqual(stale, "AutomationConflictError");

      const third = yield* automations.publish({
        id: created.id,
        baseVersion: 1,
        revision: edited.draft.revision,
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

  it.effect("deletes an automation with its versions", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const created = yield* automations.create({ name: "Tri", graph: LINEAR });
      yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
      assert.deepStrictEqual(yield* automations.delete({ id: created.id }), { stoppedRuns: 0 });
      const gone = yield* failureTag(automations.get({ id: created.id }));
      assert.strictEqual(gone, "AutomationNotFoundError");
      const sql = yield* SqlClient.SqlClient;
      assert.lengthOf(yield* sql`SELECT 1 FROM automation_versions`, 0);
      const missing = yield* failureTag(automations.delete({ id: AutomationId.make("nope") }));
      assert.strictEqual(missing, "AutomationNotFoundError");
    }).pipe(Effect.provide(layerWith(true))),
  );

  it.effect("refuses everything while the Labs setting is off", () =>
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
