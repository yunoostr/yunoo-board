import {
  AutomationId,
  type AutomationInboxItem,
  AutomationMergePin,
  type AutomationInboxList,
  AutomationStorageError,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";

import { WorkflowCreations } from "../workflows/WorkflowForge.ts";

/** What a step writes in the owner's inbox; the item's id is its run and step. */
export type InboxEntry =
  | { readonly kind: "message"; readonly text: string }
  | { readonly kind: "failure"; readonly project: string; readonly detail: string }
  | {
      readonly kind: "approval";
      readonly question: string;
      readonly approveLabel: string;
      readonly refuseLabel: string;
      readonly deadline: string | null;
      readonly merges?: ReadonlyArray<AutomationMergePin>;
    };

export interface SeenIssue {
  readonly state: string;
  readonly labels: ReadonlyArray<string>;
  readonly assignees: ReadonlyArray<string>;
}

const Names = Schema.fromJsonString(Schema.Array(Schema.String));
const SeenRow = Schema.Struct({
  url: Schema.String,
  state: Schema.String,
  labels: Names,
  assignees: Names,
});
const decodeSeen = Schema.decodeUnknownEffect(Schema.Array(SeenRow));
const encodeNames = Schema.encodeSync(Names);

export type ApprovalOutcome = "approved" | "refused" | "expired" | "cancelled";

/** Where an automation has read its project up to, in the tracker's time. */
export interface WatchMarker {
  /** The date of the last items read; empty while the project had none. */
  readonly at: string;
  /** The addresses read at that date, so another of the same date still counts as new. */
  readonly ids: ReadonlyArray<string>;
}

/** What a step is about to write, and the last item the tracker had before it. */
export interface Intent {
  readonly kind: "issueComment" | "pullRequestComment" | "issueCreate";
  /** The issue or pull request it comments on, or the project it files the issue in. */
  readonly target: string;
  /** The comment, or the new issue's title. */
  readonly body: string;
  readonly after: string | null;
  /** The tracker's date of `after`, to know what came after it once it is gone. */
  readonly afterAt: string | null;
}

const Ids = Schema.fromJsonString(Schema.Array(Schema.String));
const encodeIds = Schema.encodeSync(Ids);
const decodeMarkers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ at: Schema.String, ids: Ids })),
);
const decodeAttempts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["issueComment", "pullRequestComment", "issueCreate"]),
      target: Schema.String,
      body: Schema.String,
      after: Schema.NullOr(Schema.String),
      afterAt: Schema.NullOr(Schema.String),
      tries: Schema.Number,
      claimed: Schema.NullOr(Schema.String),
    }),
  ),
);

/** Messages put away that are kept. */
const MESSAGES_KEPT = 200;

/**
 * How far from a cut step's last try an issue of its title can be its own: the tracker's clock
 * and this one's may differ by minutes, not by an hour.
 */
const PENDING_HIDES_AT_MOST_MS = 60 * 60_000;

/** The newest items a list holds; older ones stay stored. */
const LISTED = 200;

/**
 * What automation runs tell the owner or wait on them for. Apart from the threads' inbox, whose
 * items each belong to a thread and whose wire format apps already installed cannot extend.
 */
export class AutomationInbox extends Context.Service<
  AutomationInbox,
  {
    /** Once per run and step: a step tried again writes nothing more. */
    readonly put: (item: {
      readonly automationId: AutomationId;
      readonly runId: string;
      readonly step: string;
      readonly entry: InboxEntry;
    }) => Effect.Effect<void, AutomationStorageError>;
    /** Closes the approval of a step, unless it is closed already. */
    readonly close: (
      runId: string,
      step: string,
      outcome: ApprovalOutcome,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Closes what a run that ended still had open, and forgets when it was to wake. */
    readonly closeRun: (runId: string) => Effect.Effect<void, AutomationStorageError>;
    readonly item: (
      id: string,
    ) => Effect.Effect<AutomationInboxItem | undefined, AutomationStorageError>;
    readonly done: (ids: ReadonlyArray<string>) => Effect.Effect<void, AutomationStorageError>;
    /** Keeps when the wait of a run's step ends, once: a step tried again keeps the first time. */
    readonly wakeAt: (
      runId: string,
      step: string,
      at: string,
    ) => Effect.Effect<string, AutomationStorageError>;
    /** The waits whose time has come, and the approvals whose answer is overdue. */
    readonly due: (now: string) => Effect.Effect<
      {
        readonly wakes: ReadonlyArray<{ readonly runId: string; readonly step: string }>;
        readonly overdue: ReadonlyArray<{ readonly runId: string; readonly step: string }>;
      },
      AutomationStorageError
    >;
    readonly woke: (runId: string, step: string) => Effect.Effect<void, AutomationStorageError>;
    /** Each issue as the automation last saw it. */
    readonly issuesSeen: (
      automationId: AutomationId,
    ) => Effect.Effect<ReadonlyMap<string, SeenIssue>, AutomationStorageError>;
    /** Notes issues as seen now: the first call is where the automation starts from. */
    readonly seeIssues: (
      automationId: AutomationId,
      issues: ReadonlyArray<SeenIssue & { readonly url: string }>,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Notes what a run changed on an issue, so the change it made starts nothing. */
    readonly issueChanged: (
      automationId: AutomationId,
      url: string,
      change: Partial<SeenIssue>,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Forgets what it saw: the next look starts again from what is there. */
    readonly forgetIssues: (
      automationId: AutomationId | null,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** The list now, then again after every change. */
    readonly list: Stream.Stream<AutomationInboxList, AutomationStorageError>;
    /** Where an automation has read its project up to; none until it first read it. */
    readonly marker: (
      automationId: AutomationId,
    ) => Effect.Effect<WatchMarker | undefined, AutomationStorageError>;
    readonly setMarker: (
      automationId: AutomationId,
      marker: WatchMarker,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Notes what a step is about to write, once: a step tried again keeps the first. */
    readonly intend: (input: {
      readonly runId: string;
      readonly step: string;
      readonly automationId: AutomationId;
      readonly intent: Intent;
    }) => Effect.Effect<void, AutomationStorageError>;
    /** A try of the step: its intent, how many tries came before, and what it claimed. */
    readonly attempt: (
      runId: string,
      step: string,
    ) => Effect.Effect<
      { readonly intent: Intent; readonly tries: number; readonly claimed: string | null },
      AutomationStorageError
    >;
    /** Takes `item` for the step, unless a step has it already: false then. */
    readonly claim: (
      runId: string,
      step: string,
      item: string,
    ) => Effect.Effect<boolean, AutomationStorageError>;
    /** Which of these issues of `project`, newest first, a run created or is creating now. */
    readonly createdAmong: (
      project: string,
      issues: ReadonlyArray<{
        readonly url: string;
        readonly title: string;
        readonly createdAt: string;
      }>,
    ) => Effect.Effect<ReadonlySet<string>, AutomationStorageError>;
    /** Notes an issue or a pull request a workflow made: it starts no automation either. */
    readonly made: (url: string) => Effect.Effect<void, AutomationStorageError>;
    /** Lets go of what was made before `before`: long past every read, it matters no more. */
    readonly forgetMade: (before: string) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Notes that these automations cannot read their project: the first failure of a streak
     * marks them and writes one message in the inbox for each.
     */
    readonly watchFailed: (
      automationIds: ReadonlyArray<AutomationId>,
      failure: { readonly project: string; readonly detail: string; readonly at: string },
    ) => Effect.Effect<void, AutomationStorageError>;
    /** They read it again: the mark goes. */
    readonly watchRecovered: (
      automationIds: ReadonlyArray<AutomationId>,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Forgets since when one automation, or every one, looks: it starts over from then. */
    readonly forgetWatch: (
      automationId: AutomationId | null,
    ) => Effect.Effect<void, AutomationStorageError>;
  }
>()("yunoo/automations/AutomationInbox") {}

const itemId = (runId: string, step: string) => `${runId}:${step}`;

const Entry = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("message"), text: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("failure"), project: Schema.String, detail: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("approval"),
    question: Schema.String,
    approveLabel: Schema.String,
    refuseLabel: Schema.String,
    deadline: Schema.NullOr(Schema.String),
    merges: Schema.optionalKey(Schema.Array(AutomationMergePin)),
  }),
]);
const EntryJson = Schema.fromJsonString(Entry);
const encodeEntry = Schema.encodeEffect(EntryJson);

const Row = Schema.Struct({
  id: Schema.String,
  automationId: AutomationId,
  automationName: Schema.String,
  runId: Schema.String,
  step: Schema.String,
  body: EntryJson,
  createdAt: Schema.String,
  doneAt: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(Schema.Literals(["approved", "refused", "expired", "cancelled"])),
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const toItem = (row: typeof Row.Type): AutomationInboxItem => {
  const base = {
    id: row.id,
    automationId: row.automationId,
    automationName: row.automationName,
    runId: row.runId,
    step: row.step,
    createdAt: row.createdAt,
    doneAt: row.doneAt,
  };
  return row.body.kind === "message"
    ? { ...base, kind: "message", text: row.body.text }
    : row.body.kind === "failure"
      ? { ...base, kind: "failure", project: row.body.project, detail: row.body.detail }
      : {
          ...base,
          kind: "approval",
          question: row.body.question,
          approveLabel: row.body.approveLabel,
          refuseLabel: row.body.refuseLabel,
          deadline: row.body.deadline,
          outcome: row.outcome,
          ...(row.body.merges === undefined ? {} : { merges: row.body.merges }),
        };
};

const failed = (operation: "read" | "write") => (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation, cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const changed = yield* PubSub.sliding<void>(1);
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const tell = PubSub.publish(changed, undefined);

  const select = (where: Statement.Fragment) =>
    sql`
      SELECT
        i.item_id AS "id",
        i.automation_id AS "automationId",
        a.name AS "automationName",
        i.run_id AS "runId",
        i.step,
        i.body_json AS "body",
        i.created_at AS "createdAt",
        i.done_at AS "doneAt",
        i.outcome
      FROM automation_inbox i
      JOIN automations a ON a.automation_id = i.automation_id
      WHERE ${where}
      ORDER BY i.created_at DESC, i.item_id
      LIMIT ${LISTED}
    `.pipe(Effect.flatMap(decodeRows), Effect.mapError(failed("read")));

  const read = select(sql`1 = 1`).pipe(Effect.map((rows) => ({ items: rows.map(toItem) })));

  return AutomationInbox.of({
    put: Effect.fn("AutomationInbox.put")(function* (item) {
      const body = yield* encodeEntry(item.entry).pipe(Effect.mapError(failed("write")));
      // A message is done once read; an approval only once it is answered.
      yield* sql`
        INSERT INTO automation_inbox (
          item_id, automation_id, run_id, step, kind, body_json, created_at
        ) VALUES (
          ${itemId(item.runId, item.step)}, ${item.automationId}, ${item.runId}, ${item.step},
          ${item.entry.kind}, ${body}, ${yield* nowIso}
        )
        ON CONFLICT (item_id) DO NOTHING
      `.pipe(Effect.mapError(failed("write")));
      yield* tell;
    }),
    close: Effect.fn("AutomationInbox.close")(function* (runId, step, outcome) {
      yield* sql`
        UPDATE automation_inbox SET done_at = ${yield* nowIso}, outcome = ${outcome}
        WHERE item_id = ${itemId(runId, step)} AND outcome IS NULL
      `.pipe(Effect.mapError(failed("write")));
      yield* tell;
    }),
    closeRun: Effect.fn("AutomationInbox.closeRun")(function* (runId) {
      yield* sql`
        UPDATE automation_inbox SET done_at = ${yield* nowIso}, outcome = 'cancelled'
        WHERE run_id = ${runId} AND kind = 'approval' AND outcome IS NULL
      `.pipe(Effect.mapError(failed("write")));
      yield* sql`DELETE FROM automation_wakes WHERE run_id = ${runId}`.pipe(
        Effect.mapError(failed("write")),
      );
      // What it was about to write hides nothing more; what it created is kept for good.
      yield* sql`
        DELETE FROM automation_intents
        WHERE run_id = ${runId} AND NOT (kind = 'issueCreate' AND claimed IS NOT NULL)
      `.pipe(Effect.mapError(failed("write")));
      yield* tell;
    }),
    wakeAt: Effect.fn("AutomationInbox.wakeAt")(function* (runId, step, at) {
      const rows = yield* sql<{ readonly wakeAt: string }>`
        INSERT INTO automation_wakes (run_id, step, wake_at) VALUES (${runId}, ${step}, ${at})
        ON CONFLICT (run_id, step) DO UPDATE SET wake_at = automation_wakes.wake_at
        RETURNING wake_at AS "wakeAt"
      `.pipe(Effect.mapError(failed("write")));
      return rows[0]?.wakeAt ?? at;
    }),
    due: Effect.fn("AutomationInbox.due")(
      function* (now) {
        const wakes = yield* sql<{ readonly runId: string; readonly step: string }>`
        SELECT run_id AS "runId", step FROM automation_wakes WHERE wake_at <= ${now}
      `;
        const overdue = yield* sql<{ readonly runId: string; readonly step: string }>`
        SELECT run_id AS "runId", step FROM automation_inbox
        WHERE kind = 'approval' AND outcome IS NULL
          AND json_extract(body_json, '$.deadline') IS NOT NULL
          AND json_extract(body_json, '$.deadline') <= ${now}
      `;
        return { wakes, overdue };
      },
      Effect.mapError(failed("read")),
    ),
    woke: Effect.fn("AutomationInbox.woke")(function* (runId, step) {
      yield* sql`DELETE FROM automation_wakes WHERE run_id = ${runId} AND step = ${step}`.pipe(
        Effect.mapError(failed("write")),
      );
    }),
    issuesSeen: Effect.fn("AutomationInbox.issuesSeen")(function* (automationId) {
      const rows = yield* sql`
        SELECT url, state, labels_json AS "labels", assignees_json AS "assignees"
        FROM automation_issues_seen WHERE automation_id = ${automationId}
      `.pipe(Effect.flatMap(decodeSeen), Effect.mapError(failed("read")));
      return new Map(rows.map((row) => [row.url, row] as const));
    }),
    seeIssues: Effect.fn("AutomationInbox.seeIssues")(function* (automationId, issues) {
      yield* sql
        .withTransaction(
          Effect.forEach(
            issues,
            (issue) => sql`
              INSERT INTO automation_issues_seen (
                automation_id, url, state, labels_json, assignees_json
              ) VALUES (
                ${automationId}, ${issue.url}, ${issue.state}, ${encodeNames(issue.labels)},
                ${encodeNames(issue.assignees)}
              )
              ON CONFLICT (automation_id, url) DO UPDATE SET
                state = excluded.state,
                labels_json = excluded.labels_json,
                assignees_json = excluded.assignees_json
            `,
            { discard: true },
          ),
        )
        .pipe(Effect.mapError(failed("write")));
    }),
    issueChanged: Effect.fn("AutomationInbox.issueChanged")(function* (automationId, url, change) {
      yield* sql`
        UPDATE automation_issues_seen SET
          state = COALESCE(${change.state ?? null}, state),
          labels_json = COALESCE(${change.labels === undefined ? null : encodeNames(change.labels)}, labels_json),
          assignees_json = COALESCE(${change.assignees === undefined ? null : encodeNames(change.assignees)}, assignees_json)
        WHERE automation_id = ${automationId} AND url = ${url}
      `.pipe(Effect.mapError(failed("write")));
    }),
    forgetIssues: Effect.fn("AutomationInbox.forgetIssues")(function* (automationId) {
      yield* (
        automationId === null
          ? sql`DELETE FROM automation_issues_seen`
          : sql`DELETE FROM automation_issues_seen WHERE automation_id = ${automationId}`
      ).pipe(Effect.mapError(failed("write")));
    }),
    item: Effect.fn("AutomationInbox.item")(function* (id) {
      const rows = yield* select(sql`i.item_id = ${id}`);
      return rows[0] === undefined ? undefined : toItem(rows[0]);
    }),
    done: Effect.fn("AutomationInbox.done")(function* (ids) {
      if (ids.length === 0) return;
      // An approval leaves the list by its answer, never by being put away.
      yield* sql`
        UPDATE automation_inbox SET done_at = ${yield* nowIso}
        WHERE item_id IN ${sql.in(ids)} AND kind != 'approval' AND done_at IS NULL
      `.pipe(Effect.mapError(failed("write")));
      // The messages put away are kept a while, the newest first, and then go.
      yield* sql`
        DELETE FROM automation_inbox WHERE kind != 'approval' AND done_at IS NOT NULL
          AND item_id NOT IN (
            SELECT item_id FROM automation_inbox
            WHERE kind != 'approval' AND done_at IS NOT NULL
            ORDER BY done_at DESC LIMIT ${MESSAGES_KEPT}
          )
      `.pipe(Effect.mapError(failed("write")));
      yield* tell;
    }),
    marker: Effect.fn("AutomationInbox.marker")(function* (automationId) {
      const rows = yield* sql`
        SELECT marker_at AS "at", marker_ids_json AS "ids"
        FROM automation_watches WHERE automation_id = ${automationId}
      `.pipe(Effect.flatMap(decodeMarkers), Effect.mapError(failed("read")));
      return rows[0];
    }),
    setMarker: Effect.fn("AutomationInbox.setMarker")(function* (automationId, marker) {
      yield* sql`
        INSERT INTO automation_watches (automation_id, marker_at, marker_ids_json)
        VALUES (${automationId}, ${marker.at}, ${encodeIds(marker.ids)})
        ON CONFLICT (automation_id) DO UPDATE SET
          marker_at = excluded.marker_at, marker_ids_json = excluded.marker_ids_json
      `.pipe(Effect.mapError(failed("write")));
    }),
    intend: Effect.fn("AutomationInbox.intend")(function* (input) {
      yield* sql`
        INSERT INTO automation_intents (
          run_id, step, automation_id, kind, target, body, after, after_at, created_at
        ) VALUES (
          ${input.runId}, ${input.step}, ${input.automationId}, ${input.intent.kind},
          ${input.intent.target}, ${input.intent.body}, ${input.intent.after},
          ${input.intent.afterAt}, ${yield* nowIso}
        )
        ON CONFLICT (run_id, step) DO NOTHING
      `.pipe(Effect.mapError(failed("write")));
    }),
    attempt: Effect.fn("AutomationInbox.attempt")(function* (runId, step) {
      const rows = yield* sql`
        UPDATE automation_intents SET tries = tries + 1, attempted_at = ${yield* nowIso}
        WHERE run_id = ${runId} AND step = ${step}
        RETURNING kind, target, body, after, after_at AS "afterAt", tries - 1 AS "tries", claimed
      `.pipe(Effect.flatMap(decodeAttempts), Effect.mapError(failed("write")));
      const row = rows[0];
      if (row === undefined) {
        return yield* new AutomationStorageError({ operation: "read", cause: "no intent" });
      }
      const { tries, claimed, ...intent } = row;
      return { intent, tries, claimed };
    }),
    claim: Effect.fn("AutomationInbox.claim")(function* (runId, step, item) {
      const rows = yield* sql`
        UPDATE automation_intents SET claimed = ${item}
        WHERE run_id = ${runId} AND step = ${step} AND claimed IS NULL
          AND NOT EXISTS (SELECT 1 FROM automation_intents WHERE claimed = ${item})
        RETURNING 1
      `.pipe(Effect.mapError(failed("write")));
      return rows.length > 0;
    }),
    createdAmong: Effect.fn("AutomationInbox.createdAmong")(
      function* (project, issues) {
        if (issues.length === 0) return new Set<string>();
        const urls = issues.map((issue) => issue.url);
        const made = yield* sql<{ readonly url: string }>`
        SELECT url FROM automation_made WHERE url IN ${sql.in(urls)}
      `;
        // Pending: a step of a run still open tried to create it, and was cut before claiming it.
        const rows = yield* sql<{
          readonly claimed: string | null;
          readonly body: string;
          readonly after: string | null;
          readonly attemptedAt: string | null;
        }>`
        SELECT i.claimed, i.body, i.after, i.attempted_at AS "attemptedAt"
        FROM automation_intents i
        WHERE i.kind = 'issueCreate' AND (
          i.claimed IN ${sql.in(issues.map((issue) => issue.url))}
          OR (
            i.claimed IS NULL AND i.target = ${project} AND i.tries > 0
            AND EXISTS (
              SELECT 1 FROM workflow_runs r WHERE r.run_id = i.run_id AND r.ended_at IS NULL
            )
          )
        )
      `;
        const created = new Set([
          ...made.map((row) => row.url),
          ...rows.flatMap((row) => (row.claimed === null ? [] : [row.claimed])),
        ]);
        for (const row of rows) {
          if (row.claimed !== null || row.attemptedAt === null) continue;
          // What it made is the first issue of its title after the one it noted: one, not every
          // later issue of that title, and made about when it last tried, not long after.
          const tried = Date.parse(row.attemptedAt);
          const noted = issues.findIndex((issue) => issue.url === row.after);
          const newer = issues.slice(0, noted < 0 ? issues.length : noted);
          const madeHere = newer
            .filter(
              (issue) =>
                issue.title === row.body &&
                Math.abs(Date.parse(issue.createdAt) - tried) <= PENDING_HIDES_AT_MOST_MS,
            )
            .at(-1);
          if (madeHere !== undefined) created.add(madeHere.url);
        }
        return created;
      },
      Effect.mapError(failed("read")),
    ),
    made: Effect.fn("AutomationInbox.made")(function* (url) {
      yield* sql`
        INSERT INTO automation_made (url, made_at) VALUES (${url}, ${yield* nowIso})
        ON CONFLICT (url) DO NOTHING
      `.pipe(Effect.mapError(failed("write")));
    }),
    forgetMade: Effect.fn("AutomationInbox.forgetMade")(
      function* (before) {
        yield* sql`DELETE FROM automation_made WHERE made_at < ${before}`;
        yield* sql`
        DELETE FROM automation_intents
        WHERE kind = 'issueCreate' AND claimed IS NOT NULL AND created_at < ${before}
      `;
      },
      Effect.mapError(failed("write")),
    ),
    watchFailed: Effect.fn("AutomationInbox.watchFailed")(function* (automationIds, failure) {
      if (automationIds.length === 0) return;
      const marked: Array<{ readonly id: AutomationId; readonly since: string }> = [];
      for (const id of automationIds) {
        const rows = yield* sql`
          INSERT INTO automation_failures (automation_id, failure, failing_since)
          VALUES (${id}, ${failure.detail}, ${failure.at})
          ON CONFLICT (automation_id) DO NOTHING
          RETURNING automation_id
        `.pipe(Effect.mapError(failed("write")));
        if (rows.length > 0) marked.push({ id, since: failure.at });
      }
      const entry = yield* encodeEntry({
        kind: "failure",
        project: failure.project,
        detail: failure.detail,
      }).pipe(Effect.mapError(failed("write")));
      for (const { id, since } of marked) {
        yield* sql`
          INSERT INTO automation_inbox (
            item_id, automation_id, run_id, step, kind, body_json, created_at
          ) VALUES (
            ${itemId(`watch:${id}`, since)}, ${id}, ${`watch:${id}`}, 'watch', 'failure',
            ${entry}, ${failure.at}
          )
          ON CONFLICT (item_id) DO NOTHING
        `.pipe(Effect.mapError(failed("write")));
      }
      if (marked.length > 0) yield* tell;
    }),
    watchRecovered: Effect.fn("AutomationInbox.watchRecovered")(function* (automationIds) {
      if (automationIds.length === 0) return;
      yield* sql`
        DELETE FROM automation_failures WHERE automation_id IN ${sql.in(automationIds)}
      `.pipe(Effect.mapError(failed("write")));
    }),
    forgetWatch: Effect.fn("AutomationInbox.forgetWatch")(
      function* (automationId) {
        yield* automationId === null
          ? sql`DELETE FROM automation_watches`
          : sql`DELETE FROM automation_watches WHERE automation_id = ${automationId}`;
        // Off, it reads nothing: a failure it had no longer stands.
        yield* automationId === null
          ? sql`DELETE FROM automation_failures`
          : sql`DELETE FROM automation_failures WHERE automation_id = ${automationId}`;
      },
      Effect.mapError(failed("write")),
    ),
    // Subscribed before the first read, so a change in between is not missed.
    list: Stream.unwrap(
      Effect.map(PubSub.subscribe(changed), (subscription) =>
        Stream.concat(Stream.make(undefined), Stream.fromSubscription(subscription)).pipe(
          Stream.mapEffect(() => read),
        ),
      ),
    ),
  });
});

export const layer = Layer.effect(AutomationInbox, make);

/** What a workflow makes, kept so it starts no automation. */
export const layerWorkflowCreations = Layer.effect(
  WorkflowCreations,
  Effect.map(AutomationInbox, (inbox) =>
    WorkflowCreations.of({
      made: Effect.fn("WorkflowCreations.made")(function* (url) {
        yield* inbox.made(url).pipe(Effect.ignore);
      }),
    }),
  ),
).pipe(Layer.provide(layer));
