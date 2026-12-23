import {
  AUTOMATION_LIMITS,
  type Automation,
  AutomationConflictError,
  type AutomationCreateInput,
  type AutomationDeleteInput,
  type AutomationDeleteResult,
  type AutomationGetInput,
  AutomationGraph,
  AutomationGraphError,
  AutomationGraphTooLargeError,
  AutomationId,
  type AutomationListResult,
  AutomationNotFoundError,
  AutomationNotPublishedError,
  automationProblems,
  type AutomationPublishInput,
  type AutomationSetEnabledInput,
  AutomationsDisabledError,
  AutomationStorageError,
  type AutomationUpdateDraftInput,
  EMPTY_AUTOMATION_GRAPH,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import * as ServerSettings from "../serverSettings.ts";

export type AutomationError =
  | AutomationsDisabledError
  | AutomationNotFoundError
  | AutomationGraphError
  | AutomationGraphTooLargeError
  | AutomationConflictError
  | AutomationNotPublishedError
  | AutomationStorageError;

/**
 * The automations of this server: a draft each, which the owner changes freely, and the versions
 * published from it, which never change. Everything is refused while the Labs setting is off.
 */
export class Automations extends Context.Service<
  Automations,
  {
    readonly list: Effect.Effect<AutomationListResult, AutomationError>;
    readonly get: (input: AutomationGetInput) => Effect.Effect<Automation, AutomationError>;
    readonly create: (input: AutomationCreateInput) => Effect.Effect<Automation, AutomationError>;
    /** Saves the draft made on `revision`. A graph the canvas cannot draw is refused. */
    readonly updateDraft: (
      input: AutomationUpdateDraftInput,
    ) => Effect.Effect<Automation, AutomationError>;
    /** The draft becomes the next version, unless one was published since `baseVersion`. */
    readonly publish: (input: AutomationPublishInput) => Effect.Effect<Automation, AutomationError>;
    readonly setEnabled: (
      input: AutomationSetEnabledInput,
    ) => Effect.Effect<Automation, AutomationError>;
    readonly delete: (
      input: AutomationDeleteInput,
    ) => Effect.Effect<AutomationDeleteResult, AutomationError>;
  }
>()("yunoo/automations/Automations") {}

const GraphJson = Schema.fromJsonString(AutomationGraph);
const encodeGraph = Schema.encodeEffect(GraphJson);
const decodeGraph = Schema.decodeEffect(GraphJson);

const Row = Schema.Struct({
  id: AutomationId,
  name: Schema.String,
  enabled: Schema.Number,
  publishedVersion: Schema.NullOr(Schema.Number),
  draft: Schema.String,
  revision: Schema.Number,
  draftUpdatedAt: Schema.String,
  published: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const readFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "read", cause });
const writeFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "write", cause });

/** The graph as stored, refused when it is larger than an automation may be. */
const storable = Effect.fn("Automations.storable")(function* (graph: AutomationGraph) {
  const json = yield* encodeGraph(graph).pipe(Effect.mapError(writeFailed));
  const bytes = new TextEncoder().encode(json).byteLength;
  if (bytes > AUTOMATION_LIMITS.graphBytes) {
    return yield* new AutomationGraphTooLargeError({ bytes });
  }
  return json;
});

/** Refuses what the canvas cannot draw, or with `publishing` what cannot run. */
const checked = (graph: AutomationGraph, publishing: boolean) => {
  const problems = automationProblems(graph, { publishing });
  return problems.length === 0 ? Effect.void : Effect.fail(new AutomationGraphError({ problems }));
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const enabled = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.automationsEnabled),
    Effect.orElseSucceed(() => false),
    Effect.flatMap((on) => (on ? Effect.void : Effect.fail(new AutomationsDisabledError()))),
  );

  const select = (where: Statement.Fragment) => sql`
    SELECT
      a.automation_id AS "id",
      a.name,
      a.enabled,
      a.published_version AS "publishedVersion",
      a.draft_json AS "draft",
      a.draft_revision AS "revision",
      a.draft_updated_at AS "draftUpdatedAt",
      v.graph_json AS "published",
      a.created_at AS "createdAt",
      a.updated_at AS "updatedAt"
    FROM automations a
    LEFT JOIN automation_versions v
      ON v.automation_id = a.automation_id AND v.version = a.published_version
    WHERE ${where}
    ORDER BY a.created_at, a.automation_id
  `;

  const toAutomation = Effect.fn("Automations.toAutomation")(function* (row: typeof Row.Type) {
    const draft = yield* decodeGraph(row.draft);
    const published = row.published === null ? null : yield* decodeGraph(row.published);
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled === 1,
      publishedVersion: row.publishedVersion,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      draft: {
        graph: draft,
        revision: row.revision,
        updatedAt: row.draftUpdatedAt,
        problems: automationProblems(draft, { publishing: true }),
      },
      published,
    } satisfies Automation;
  }, Effect.mapError(readFailed));

  const rowOf = Effect.fn("Automations.rowOf")(function* (id: AutomationId) {
    const rows = yield* select(sql`a.automation_id = ${id}`).pipe(
      Effect.flatMap(decodeRows),
      Effect.mapError(readFailed),
    );
    const row = rows[0];
    if (row === undefined) return yield* new AutomationNotFoundError({ id });
    return row;
  });
  const read = (id: AutomationId) => Effect.flatMap(rowOf(id), toAutomation);

  // A change reads the row it is based on and writes in one transaction, so two changes made on
  // the same revision or version cannot both land.
  const transaction = <A>(change: Effect.Effect<A, AutomationError | SqlError.SqlError>) =>
    sql
      .withTransaction(change)
      .pipe(Effect.catchTags({ SqlError: (cause) => Effect.fail(writeFailed(cause)) }));

  return Automations.of({
    list: Effect.gen(function* () {
      yield* enabled;
      const rows = yield* select(sql`1 = 1`).pipe(
        Effect.flatMap(decodeRows),
        Effect.mapError(readFailed),
      );
      return {
        automations: rows.map((row) => ({
          id: row.id,
          name: row.name,
          enabled: row.enabled === 1,
          publishedVersion: row.publishedVersion,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })),
      };
    }).pipe(Effect.withSpan("Automations.list")),

    get: Effect.fn("Automations.get")(function* (input) {
      yield* enabled;
      return yield* read(input.id);
    }),

    create: Effect.fn("Automations.create")(function* (input) {
      yield* enabled;
      const graph = input.graph ?? EMPTY_AUTOMATION_GRAPH;
      yield* checked(graph, false);
      const json = yield* storable(graph);
      const id = AutomationId.make(yield* random.uuidV4());
      const now = yield* nowIso;
      yield* sql`
        INSERT INTO automations (
          automation_id, name, draft_json, draft_updated_at, created_at, updated_at
        ) VALUES (${id}, ${input.name}, ${json}, ${now}, ${now}, ${now})
      `.pipe(Effect.mapError(writeFailed));
      return yield* read(id);
    }),

    updateDraft: Effect.fn("Automations.updateDraft")(function* (input) {
      yield* enabled;
      if (input.graph !== undefined) yield* checked(input.graph, false);
      const json = input.graph === undefined ? undefined : yield* storable(input.graph);
      yield* transaction(
        Effect.gen(function* () {
          const row = yield* rowOf(input.id);
          if (row.revision !== input.revision) {
            return yield* new AutomationConflictError({ what: "draft" });
          }
          const now = yield* nowIso;
          yield* sql`
            UPDATE automations SET
              name = ${input.name ?? row.name},
              draft_json = ${json ?? row.draft},
              draft_revision = ${row.revision + 1},
              draft_updated_at = ${json === undefined ? row.draftUpdatedAt : now},
              updated_at = ${now}
            WHERE automation_id = ${input.id}
          `;
        }),
      );
      return yield* read(input.id);
    }),

    publish: Effect.fn("Automations.publish")(function* (input) {
      yield* enabled;
      yield* transaction(
        Effect.gen(function* () {
          const row = yield* rowOf(input.id);
          if (row.publishedVersion !== input.baseVersion) {
            return yield* new AutomationConflictError({ what: "version" });
          }
          if (row.revision !== input.revision) {
            return yield* new AutomationConflictError({ what: "draft" });
          }
          const graph = yield* decodeGraph(row.draft).pipe(Effect.mapError(readFailed));
          yield* checked(graph, true);
          const version = (row.publishedVersion ?? 0) + 1;
          const now = yield* nowIso;
          yield* sql`
            INSERT INTO automation_versions (automation_id, version, graph_json, published_at)
            VALUES (${input.id}, ${version}, ${row.draft}, ${now})
          `;
          yield* sql`
            UPDATE automations SET published_version = ${version}, updated_at = ${now}
            WHERE automation_id = ${input.id}
          `;
        }),
      );
      return yield* read(input.id);
    }),

    setEnabled: Effect.fn("Automations.setEnabled")(function* (input) {
      yield* enabled;
      const row = yield* rowOf(input.id);
      if (input.enabled && row.publishedVersion === null) {
        return yield* new AutomationNotPublishedError({ id: input.id });
      }
      yield* sql`
        UPDATE automations SET enabled = ${input.enabled ? 1 : 0}, updated_at = ${yield* nowIso}
        WHERE automation_id = ${input.id}
      `.pipe(Effect.mapError(writeFailed));
      return yield* read(input.id);
    }),

    delete: Effect.fn("Automations.delete")(function* (input) {
      yield* enabled;
      yield* transaction(
        Effect.gen(function* () {
          yield* rowOf(input.id);
          yield* sql`DELETE FROM automation_versions WHERE automation_id = ${input.id}`;
          yield* sql`DELETE FROM automations WHERE automation_id = ${input.id}`;
        }),
      );
      // ponytail: nothing runs before YB-446, which stops the runs here and counts them.
      return { stoppedRuns: 0 };
    }),
  });
});

export const layer = Layer.effect(Automations, make);
