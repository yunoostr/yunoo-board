// The proposals as they are stored, read by the bot's side and by the owner's.
import {
  AutomationGraph,
  automationGraphText,
  AutomationId,
  AutomationStorageError,
  AutomationTryResult,
  BotId,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import { StoredName } from "./Automations.ts";

const GraphJson = Schema.fromJsonString(AutomationGraph);
export const encodeGraph = Schema.encodeEffect(GraphJson);

const ProposalRow = Schema.Struct({
  id: AutomationId,
  /** Null for a new one, which is no automation yet. */
  automation: Schema.NullOr(AutomationId),
  botId: BotId,
  threadId: ThreadId,
  /** Empty until the bot gives it a name. */
  name: Schema.String,
  /** What the automation was called when the bot did. */
  baseName: Schema.NullOr(Schema.String),
  graph: GraphJson,
  message: Schema.NullOr(Schema.String),
  baseRevision: Schema.NullOr(Schema.Number),
  baseVersion: Schema.NullOr(Schema.Number),
  lastTry: Schema.NullOr(Schema.fromJsonString(AutomationTryResult)),
  triedAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  // The automation as it is now; null for a new one.
  ownName: Schema.NullOr(StoredName),
  ownRevision: Schema.NullOr(Schema.Number),
  ownVersion: Schema.NullOr(Schema.Number),
});
export type ProposalRow = typeof ProposalRow.Type;
const decodeRow = Schema.decodeUnknownEffect(ProposalRow);

const EndRow = Schema.Struct({
  id: AutomationId,
  botId: BotId,
  threadId: ThreadId,
  outcome: Schema.String,
  stamp: Schema.NullOr(Schema.String),
  at: Schema.String,
});
const decodeEnds = Schema.decodeUnknownEffect(Schema.Array(EndRow));

export const readFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "read", cause });
export const writeFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "write", cause });

const select = (sql: SqlClient.SqlClient, where: Statement.Fragment) => sql`
  SELECT p.proposal_id AS "id", p.automation_id AS "automation", p.bot_id AS "botId",
    p.thread_id AS "threadId", p.name, p.base_name AS "baseName", p.graph_json AS "graph",
    p.message, p.base_revision AS "baseRevision", p.base_version AS "baseVersion",
    p.last_try_json AS "lastTry", p.tried_at AS "triedAt",
    p.created_at AS "createdAt", p.updated_at AS "updatedAt",
    a.name AS "ownName", a.draft_revision AS "ownRevision", a.published_version AS "ownVersion"
  FROM automation_proposals p LEFT JOIN automations a ON a.automation_id = p.automation_id
  WHERE ${where} ORDER BY p.created_at, p.proposal_id
`;

export const proposalOf = Effect.fn("automations.proposalOf")(function* (id: AutomationId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* select(sql, sql`p.proposal_id = ${id}`);
  return row === undefined ? undefined : yield* decodeRow(row);
}, Effect.mapError(readFailed));

/** Every proposal, or a bot's. One that cannot be read is left out: it must not hide the others. */
export const allProposals = Effect.fn("automations.allProposals")(function* (botId?: BotId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* select(sql, botId === undefined ? sql`1 = 1` : sql`p.bot_id = ${botId}`).pipe(
    Effect.mapError(readFailed),
  );
  const read = yield* Effect.forEach(rows, (row) =>
    decodeRow(row).pipe(
      Effect.map((each) => [each]),
      Effect.catch((cause) =>
        Effect.as(Effect.logWarning("A bot's proposal could not be read", { cause }), []),
      ),
    ),
  );
  return read.flat();
});

/** The owner changed the draft or published since the bot began. */
export const isStale = (row: ProposalRow) =>
  row.automation !== null &&
  (row.baseRevision !== row.ownRevision || row.baseVersion !== row.ownVersion);

/** The name the bot gives it, if it does: one the owner gave since stays. */
export const givenName = (row: ProposalRow) =>
  row.automation === null || (row.name !== "" && row.baseName === row.ownName)
    ? row.name
    : undefined;

/** The name it has once applied, to show: only `givenName` is written. */
export const appliedName = (row: ProposalRow) => givenName(row) ?? row.ownName ?? row.name;

/**
 * All that applying it changes and rests on, as text. When it was begun is part of it: one made
 * again after a refusal is another, though it says the same.
 */
export const contentOf = (row: ProposalRow) =>
  JSON.stringify([
    automationGraphText(row.graph),
    appliedName(row),
    row.baseRevision,
    row.baseVersion,
    row.createdAt,
  ]);

export type ProposalOutcome = "applied" | "kept" | "refused";

/** How each last proposal ended, or the one under `id`. */
export const proposalEnds = Effect.fn("automations.proposalEnds")(function* (
  id: AutomationId | null,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`
    SELECT proposal_id AS "id", bot_id AS "botId", thread_id AS "threadId", outcome, stamp,
      ended_at AS "at"
    FROM automation_proposal_ends
    WHERE ${id === null ? sql`1 = 1` : sql`proposal_id = ${id}`}
    ORDER BY ended_at DESC, proposal_id
  `.pipe(Effect.flatMap(decodeEnds));
}, Effect.mapError(readFailed));

/** Drops the proposal and keeps how it ended. To call in the transaction that decides on it. */
export const endProposal = Effect.fn("automations.endProposal")(function* (
  row: ProposalRow,
  outcome: ProposalOutcome,
  stamp: string | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = DateTime.formatIso(yield* DateTime.now);
  yield* sql`DELETE FROM automation_proposals WHERE proposal_id = ${row.id}`;
  yield* sql`
    INSERT INTO automation_proposal_ends (
      proposal_id, bot_id, thread_id, outcome, stamp, ended_at
    ) VALUES (${row.id}, ${row.botId}, ${row.threadId}, ${outcome}, ${stamp}, ${now})
    ON CONFLICT (proposal_id) DO UPDATE SET
      bot_id = excluded.bot_id, thread_id = excluded.thread_id, outcome = excluded.outcome,
      stamp = excluded.stamp, ended_at = excluded.ended_at
  `;
}, Effect.mapError(writeFailed));
