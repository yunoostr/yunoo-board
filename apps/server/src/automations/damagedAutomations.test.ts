// What is stored of one automation can be blank or make no sense: every other one is still listed,
// and the damaged one is seen, paused and deleted as any other.
import {
  type AutomationGraph,
  AutomationListResult,
  AutomationSummary,
  IssueTrackerKind,
  ProjectId,
} from "@yunoo/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as IssueService from "../issue/IssueService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkflowForge from "../workflows/WorkflowForge.ts";
import * as Automations from "./Automations.ts";

const web = ProjectId.make("web");
// The forge the server runs with, on a project of its own: a stand-in for all of it would accept
// any project.
const forge = WorkflowForge.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(IssueService.IssueService)({
        projectScope: (projectId) =>
          Effect.succeed({
            projectId,
            tracker: IssueTrackerKind.make("linear"),
            host: "linear.app",
            scope: "WEB",
          } as never),
      }),
      Layer.mock(PullRequestService.PullRequestService)({}),
      Layer.mock(ProjectService.ProjectService)({
        getShell: () => Effect.succeedNone,
        listShells: () => Effect.succeed([{ id: web }] as never),
      }),
    ),
  ),
);
const layer = Automations.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provide(ServerSettings.layerTest({ automationsEnabled: true })),
  Layer.provide(forge),
);

/** As a template opens when several projects fit: the project is left to choose. */
const watching = (project: string): AutomationGraph => ({
  trigger: { type: "issueOpened", project },
  steps: [
    {
      id: "close",
      title: "Close it",
      type: "issue",
      action: "setState",
      project,
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      state: "Done",
    },
  ],
  links: [{ from: "trigger", to: "close" }],
});
const MANUAL: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [{ id: "say", title: "Say it", type: "notify", message: [{ text: "Done" }] }],
  links: [{ from: "trigger", to: "say" }],
};

const toWire = Schema.encodeEffect(AutomationListResult);
/** The list as an app receives it. */
const listed = Effect.gen(function* () {
  const automations = yield* Automations.Automations;
  return (yield* toWire(yield* automations.list)).automations;
});
const turnedOn = Effect.fnUntraced(function* (name: string, graph: AutomationGraph) {
  const automations = yield* Automations.Automations;
  const { id } = yield* automations.create({ name, graph });
  yield* automations.publish({ id, baseVersion: null, revision: 0 });
  yield* automations.setEnabled({ id, enabled: true });
  return id;
});
const named = (all: ReadonlyArray<Pick<AutomationSummary, "name">>) =>
  all.map(({ name }) => name).toSorted();

describe("a damaged automation", () => {
  it.effect.each(["", "   "])("whose project is still to choose, as %j, is listed", (project) =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      yield* turnedOn("Sort", watching(web));
      const { id } = yield* automations.create({ name: "To set up", graph: watching(project) });
      const [first, second] = (yield* listed).toSorted((a, b) => a.name.localeCompare(b.name));
      assert.deepStrictEqual([first?.name, second?.name], ["Sort", "To set up"]);
      assert.strictEqual(first?.triggerService, "linear");
      assert.isUndefined(second?.triggerService);
      assert.strictEqual((yield* automations.get({ id })).name, "To set up");
      assert.deepStrictEqual(yield* automations.names({ project }), { states: null, labels: null });
      yield* automations.delete({ id });
      assert.deepStrictEqual(named(yield* listed), ["Sort"]);
    }).pipe(Effect.provide(layer)),
  );

  // What an app is sent of it is checked too: `listed` refuses what the page could not read.
  it.effect.each<[string, string, (stored: typeof AutomationSummary.Encoded) => boolean]>([
    ["a blank name", "name = '  '", ({ name }) => name === "Untitled automation"],
    ["an endless name", `name = '${"n".repeat(400)}'`, ({ name }) => name === "n".repeat(120)],
    ["a name that is no text", "name = x'00ff'", ({ name }) => name === "Untitled automation"],
    ["a version that is none", "published_version = -3", (each) => each.publishedVersion === null],
    ["no time", "updated_at = '', paused_at = 'soon'", (each) => !each.pausedAt],
    ["a draft that is blank", "draft_json = ''", ({ name }) => name === "Damaged"],
  ])("with %s is listed with the others, paused and deleted", ([, damage, isShown]) =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      yield* turnedOn("First", MANUAL);
      const id = yield* turnedOn("Damaged", MANUAL);
      yield* turnedOn("Last", MANUAL);
      yield* sql`UPDATE automations SET ${sql.literal(damage)} WHERE automation_id = ${id}`;

      const all = yield* listed;
      const others = all.filter((each) => each.id !== id);
      assert.deepStrictEqual(named(others), ["First", "Last"]);
      const found = all.find((each) => each.id === id);
      assert.isTrue(found !== undefined && isShown(found), JSON.stringify(found));

      yield* automations.setEnabled({ id, enabled: false });
      const off = (yield* listed).filter((each) => !each.enabled);
      assert.deepStrictEqual(
        off.map((each) => each.id),
        [id],
      );
      yield* automations.delete({ id });
      assert.deepStrictEqual(named(yield* listed), ["First", "Last"]);
    }).pipe(Effect.provide(layer)),
  );

  // What is shown in place of a damaged column is never stored: the rest of it could be lost.
  it.effect.each<[string, string]>([
    ["a blank name", "name = '  '"],
    ["an endless name", `name = '${"n".repeat(400)}'`],
    ["a name that is no text", "name = x'00ff'"],
    ["a draft that is no text", "draft_json = x'00ff'"],
    ["a draft that is blank", "draft_json = ''"],
    ["a revision that is none", "draft_revision = -3"],
    ["no time", "created_at = '', draft_updated_at = '', paused_at = 'soon'"],
    ["a version that is none", "published_version = -3"],
  ])("with %s keeps as stored all that a change does not give", ([, damage]) =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const id = yield* turnedOn("Damaged", MANUAL);
      yield* sql`UPDATE automations SET ${sql.literal(damage)} WHERE automation_id = ${id}`;
      const stored = Effect.map(
        sql<Record<string, string | number | null>>`
          SELECT hex(name) AS name, hex(draft_json) AS draft, draft_revision AS revision,
            draft_updated_at AS "draftAt", created_at AS "createdAt", published_version AS version,
            enabled, paused_at AS "pausedAt"
          FROM automations WHERE automation_id = ${id}
        `,
        ([row]) => ({ ...row }),
      );
      /** What `change` leaves of the row, but for what it is to write. */
      const keeps = Effect.fnUntraced(function* <E>(
        written: ReadonlyArray<string>,
        change: Effect.Effect<unknown, E>,
      ) {
        const rest = (row: Record<string, string | number | null>) =>
          Object.entries(row).filter(([column]) => !written.includes(column));
        const before = rest(yield* stored);
        yield* Effect.exit(change);
        assert.deepStrictEqual(rest(yield* stored), before);
      });

      yield* keeps(["enabled", "pausedAt"], automations.setEnabled({ id, enabled: false }));
      const { revision, version } = yield* stored;
      yield* keeps(
        ["version"],
        automations.publish({
          id,
          baseVersion: Number(version) < 1 ? null : Number(version),
          revision: Math.max(0, Number(revision)),
        }),
      );
      yield* keeps(["name"], automations.updateDraft({ id, name: "Renamed", revision: 0 }));
      assert.strictEqual((yield* stored).name, "52656E616D6564");
      yield* sql`UPDATE automations SET ${sql.literal(damage)} WHERE automation_id = ${id}`;
      yield* keeps(
        ["draft", "revision", "draftAt"],
        automations.updateDraft({
          id,
          graph: watching(web),
          revision: Math.max(0, Number((yield* stored).revision)),
        }),
      );
      assert.notStrictEqual((yield* stored).draftAt, "");
      assert.deepStrictEqual(
        yield* sql`
        SELECT 1 FROM automations
        WHERE automation_id = ${id} AND draft_json LIKE '%issueOpened%' AND draft_revision > 0
      `,
        [{ "1": 1 }],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("whose name is no text still starts, and is paused and resumed with the others", () =>
    Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const sql = yield* SqlClient.SqlClient;
      const id = yield* turnedOn("Damaged", MANUAL);
      yield* sql`UPDATE automations SET name = x'00ff' WHERE automation_id = ${id}`;
      assert.deepStrictEqual(named(yield* automations.startingOn(["manual"])), [
        "Untitled automation",
      ]);
      assert.deepStrictEqual(named((yield* automations.held).active), ["Untitled automation"]);
      yield* automations.pauseAll;
      assert.deepStrictEqual(named(yield* automations.pausedTogether), ["Untitled automation"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("whose id no request can name hides none of the others", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const id = yield* turnedOn("Lost", MANUAL);
      yield* turnedOn("Kept", MANUAL);
      yield* sql`PRAGMA foreign_keys = OFF`;
      yield* sql`UPDATE automations SET automation_id = '' WHERE automation_id = ${id}`;
      assert.deepStrictEqual(named(yield* listed), ["Kept"]);
    }).pipe(Effect.provide(layer)),
  );
});
