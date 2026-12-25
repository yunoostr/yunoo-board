import {
  AutomationId,
  type AutomationInboxItem,
  AutomationInboxAbout,
  AutomationInboxBot,
  AutomationInboxIssue,
  AutomationMergePin,
  type AutomationInboxList,
  AutomationStorageError,
  AutomationTryItem,
  WorkflowStepFailure,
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

import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import { WorkflowCreations } from "../workflows/WorkflowForge.ts";
import { AUTOMATION_PREFIX } from "./Automations.ts";
import { awayMark } from "../workflows/WorkflowStore.ts";

/** What a step writes in the owner's inbox; the item's id is its run and step. */
export type InboxEntry =
  | {
      readonly kind: "message";
      readonly text: string;
      readonly about?: AutomationInboxAbout;
      /** Set while the run waits for this machine, which is off. */
      readonly waitsFor?: { readonly machine: string };
    }
  | ({ readonly kind: "failure" } & FailureBody)
  | {
      readonly kind: "runFailed";
      readonly stepTitle: string;
      readonly tries: number;
      readonly failure: WorkflowStepFailure;
      readonly about?: AutomationTryItem;
    }
  | {
      readonly kind: "approval";
      readonly question: string;
      readonly approveLabel: string;
      readonly refuseLabel: string;
      readonly deadline: string | null;
      readonly merges?: ReadonlyArray<AutomationMergePin>;
      readonly about?: AutomationInboxAbout;
      readonly bot?: AutomationInboxBot;
      readonly issues?: ReadonlyArray<AutomationInboxIssue>;
      readonly mayChangeMore?: true;
      readonly botsAfter?: ReadonlyArray<AutomationInboxBot>;
      readonly workflowsAfter?: ReadonlyArray<string>;
    };

/** What an automation changes on an issue: a field and the value it sets. */
export type IssueField = "state" | "label" | "assignee";

export type ApprovalOutcome = "approved" | "refused" | "expired" | "cancelled";

/** Automations that cannot see what they watch, through one account. */
export interface FailureBody {
  readonly service: string;
  readonly trouble: string;
  readonly items: string;
  readonly projects: ReadonlyArray<string>;
  readonly automations: ReadonlyArray<string>;
  readonly gone?: string;
}

/** Where an automation has read its project up to, in the tracker's time. */
export interface WatchMarker {
  /** The date of the last items read; empty while the project had none. */
  readonly at: string;
  /**
   * The addresses read at that date, so another of the same date still counts as new. While a
   * service is down, also what was looked at past that date, each with its own.
   */
  readonly ids: ReadonlyArray<string>;
}

/** What a step is about to write, and the last item the tracker had before it. */
export interface Intent {
  readonly kind: "issueComment" | "pullRequestComment" | "issueCreate" | "change";
  /** The issue or pull request it comments on or changes, or the project it files the issue in. */
  readonly target: string;
  /** The comment, or the new issue's title; empty for a change, which reading again shows. */
  readonly body: string;
  readonly after: string | null;
  /** The tracker's date of `after`, to know what came after it once it is gone. */
  readonly afterAt: string | null;
}

/** What is known of the write a step sent. */
export interface Sending {
  /** When it last sent a write that nothing said was refused. */
  readonly at: string | null;
  /** The account that writes, as the service names it; null when it does not say. */
  readonly writer: string | null;
  /**
   * `asked` while the owner is to look whether it went through. Then `allowed` once they resumed
   * the run, and the step may write again, or `done` once they said it is there.
   */
  readonly look: "asked" | "allowed" | "done" | null;
}

/** Kept in a row of its own beside the intent's, under a name no step has. */
const sendingStep = (step: string) => `${step}/sending`;
const SENDING = "sending";
const SendingNote = Schema.fromJsonString(
  Schema.Struct({
    writer: Schema.NullOr(Schema.String),
    look: Schema.NullOr(Schema.Literals(["asked", "allowed", "done"])),
  }),
);
const encodeSending = Schema.encodeSync(SendingNote);

const Ids = Schema.fromJsonString(Schema.Array(Schema.String));
const encodeIds = Schema.encodeSync(Ids);
const decodeMarkers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ at: Schema.String, ids: Ids })),
);
const decodeAttempts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["issueComment", "pullRequestComment", "issueCreate", "change"]),
      target: Schema.String,
      body: Schema.String,
      after: Schema.NullOr(Schema.String),
      afterAt: Schema.NullOr(Schema.String),
      tries: Schema.Number,
      claimed: Schema.NullOr(Schema.String),
      sentAt: Schema.NullOr(Schema.String),
      sending: Schema.NullOr(SendingNote),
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
    /** Tells the owner of a run that stopped and waits for them: one item a run, open again. */
    readonly runFailed: (failed: {
      readonly automationId: AutomationId;
      readonly runId: string;
      readonly step: string;
      readonly stepTitle: string;
      readonly tries: number;
      readonly failure: WorkflowStepFailure;
      readonly about?: AutomationTryItem;
    }) => Effect.Effect<void, AutomationStorageError>;
    /** Puts away what `runFailed` told of a run: it goes on. */
    readonly runGoesOn: (
      runId: string,
      options: { readonly isStepDone: boolean },
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Closes what a run that ended still had open, and forgets when it was to wake. */
    readonly closeRun: (runId: string) => Effect.Effect<void, AutomationStorageError>;
    readonly item: (
      id: string,
    ) => Effect.Effect<AutomationInboxItem | undefined, AutomationStorageError>;
    /**
     * Closes messages, by hand or for having been read. An outage a person puts away is not told
     * again while it lasts.
     */
    readonly done: (
      ids: ReadonlyArray<string>,
      by?: "person" | "reading",
    ) => Effect.Effect<void, AutomationStorageError>;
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
    /**
     * Says, once per run and step, which runs have waited an hour for a machine that is off, and
     * puts that away once the machine is back or the run is over.
     */
    readonly waitingForMachines: (now: string) => Effect.Effect<void, AutomationStorageError>;
    /**
     * The issues that already matched what the automation waits for, and whether that first list
     * was whole; none before its first read.
     */
    readonly matching: (
      automationId: AutomationId,
    ) => Effect.Effect<
      | { readonly urls: ReadonlySet<string>; readonly complete: boolean; readonly at: string }
      | undefined,
      AutomationStorageError
    >;
    /** Where it starts from: the issues that match now, whole or not, as of `at`. */
    readonly setMatching: (
      automationId: AutomationId,
      start: {
        readonly urls: ReadonlyArray<string>;
        readonly complete: boolean;
        readonly at: string;
      },
    ) => Effect.Effect<void, AutomationStorageError>;
    readonly matches: (
      automationId: AutomationId,
      url: string,
      now: boolean,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Notes, before it writes, a change an automation makes: it starts no automation. */
    readonly noteChange: (
      url: string,
      field: IssueField,
      value: string,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** The write went through, and its trace holds for a day; or it was refused, and the trace goes. */
    readonly settleChange: (
      url: string,
      field: IssueField,
      values: ReadonlyArray<string>,
      made: boolean,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * The values of a write whose answer was lost are there. Nothing says who put them there, so
     * the trace keeps the time of that write, for as long as a made one.
     */
    readonly foundChange: (
      url: string,
      field: IssueField,
      values: ReadonlyArray<string>,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Which of these issues carry a change an automation made, by `url field value` key. With
     * `sentAt`, in epoch milliseconds, no answer said that the write sent then went through.
     */
    readonly changesAmong: (
      urls: ReadonlyArray<string>,
    ) => Effect.Effect<
      ReadonlyMap<string, { readonly sentAt: number | null }>,
      AutomationStorageError
    >;
    /** The issue was seen without that value: a change to it again is a person's. */
    readonly dropChange: (
      url: string,
      field: IssueField,
      value: string,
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
    /**
     * Moves the marker on from `read`, the one the read began with, none for a first read. Nothing
     * once a person paused it, or the marker is another by now: that one stays. Nor once another
     * `version` is published, which looks again, unless a first read has its project all the same.
     */
    readonly setMarker: (
      automationId: AutomationId,
      marker: WatchMarker,
      version: number,
      read: WatchMarker | undefined,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Notes what a step is about to write, once: a step tried again keeps the first. */
    readonly intend: (input: {
      readonly runId: string;
      readonly step: string;
      readonly automationId: AutomationId;
      readonly intent: Intent;
      /** The account it is about to write as; none when the service does not say. */
      readonly writer?: string | null;
    }) => Effect.Effect<void, AutomationStorageError>;
    /** A try of the step: its intent, how many tries came before, what it claimed and sent. */
    readonly attempt: (
      runId: string,
      step: string,
    ) => Effect.Effect<
      {
        readonly intent: Intent;
        readonly tries: number;
        readonly claimed: string | null;
        readonly sending: Sending;
      },
      AutomationStorageError
    >;
    /** The step sends its write now, as `writer`. */
    readonly sent: (
      runId: string,
      step: string,
      writer?: string | null,
    ) => Effect.Effect<Sending, AutomationStorageError>;
    /** Puts back what was known of the write: this one was refused, or the owner is to look. */
    readonly setSending: (
      runId: string,
      step: string,
      sending: Sending,
    ) => Effect.Effect<void, AutomationStorageError>;
    /**
     * Takes `item` for the step, unless a step has it already: false then. `server` is whose
     * numbers `item` is one of; null when it is an address, the same everywhere.
     */
    readonly claim: (
      runId: string,
      step: string,
      item: string,
      server: string | null,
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
     * Notes that these automations cannot see what they watch through `account`: each is marked,
     * and one item in the inbox names every automation that waits on that account.
     */
    readonly watchFailed: (failure: {
      readonly account: string;
      readonly service: string;
      readonly trouble: string;
      readonly items: string;
      readonly project: string;
      /** The state or label the trigger names, with `missingState` or `missingLabel`. */
      readonly gone?: string;
      readonly automations: ReadonlyArray<{ readonly id: AutomationId; readonly name: string }>;
      readonly at: string;
    }) => Effect.Effect<void, AutomationStorageError>;
    /** They see again: the mark goes, and the item once no automation waits on its account. */
    readonly watchRecovered: (
      automationIds: ReadonlyArray<AutomationId>,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** The state or label an automation waits for exists again. */
    readonly targetFound: (
      automationId: AutomationId,
    ) => Effect.Effect<void, AutomationStorageError>;
    /** Forgets since when one automation, or every one, looks: it starts over from then. */
    readonly forgetWatch: (
      automationId: AutomationId | null,
    ) => Effect.Effect<void, AutomationStorageError>;
  }
>()("yunoo/automations/AutomationInbox") {}

const itemId = (runId: string, step: string) => `${runId}:${step}`;
/** No step's id holds a colon, so none is taken for it. */
const failedId = (runId: string) => itemId(runId, ":failed");

const Entry = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("message"),
    text: Schema.String,
    about: Schema.optionalKey(AutomationInboxAbout),
    waitsFor: Schema.optionalKey(Schema.Struct({ machine: Schema.String })),
  }),
  Schema.Struct({
    kind: Schema.Literal("failure"),
    service: Schema.String,
    trouble: Schema.String,
    items: Schema.String,
    projects: Schema.Array(Schema.String),
    automations: Schema.Array(Schema.String),
    gone: Schema.optionalKey(Schema.String),
    /** What cannot be read, under the name of its project; absent in an earlier version's. */
    down: Schema.optionalKey(
      Schema.Array(Schema.Struct({ watches: Schema.String, project: Schema.String })),
    ),
    /** What the owner put away: it is not told again before it can be read. */
    putAway: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    kind: Schema.Literal("runFailed"),
    stepTitle: Schema.String,
    tries: Schema.Number,
    failure: WorkflowStepFailure,
    about: Schema.optionalKey(AutomationTryItem),
  }),
  Schema.Struct({
    kind: Schema.Literal("approval"),
    question: Schema.String,
    approveLabel: Schema.String,
    refuseLabel: Schema.String,
    deadline: Schema.NullOr(Schema.String),
    merges: Schema.optionalKey(Schema.Array(AutomationMergePin)),
    about: Schema.optionalKey(AutomationInboxAbout),
    bot: Schema.optionalKey(AutomationInboxBot),
    issues: Schema.optionalKey(Schema.Array(AutomationInboxIssue)),
    mayChangeMore: Schema.optionalKey(Schema.Literal(true)),
    botsAfter: Schema.optionalKey(Schema.Array(AutomationInboxBot)),
    workflowsAfter: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
]);
/** A run that waits for a machine that is off says so after this. */
const AWAY_SAID_AFTER_MS = 60 * 60_000;
/** A service down or asking to wait for less than this is not worth a message; a lost account is. */
const SHORT_OUTAGE_MS = 10 * 60_000;

/** Troubles that end by themselves; for any other, the owner has something to do. */
const PASSING: ReadonlySet<string> = new Set(["unavailable", "waiting"]);

interface Failing {
  readonly automationId: string;
  readonly name: string;
  readonly account: string;
  readonly since: string;
  readonly watches: string;
}
type Down = ReadonlyArray<{ readonly watches: string; readonly project: string }>;

const TARGET_ACCOUNT = "target:";
/** Stands for an account when one automation waits for a state or a label that is gone. */
export const targetAccount = (automationId: AutomationId) => `${TARGET_ACCOUNT}${automationId}`;
/** Its items are the account's: `watch:linear.app`. */
const watchOf = (account: string) => `watch:${account}`;
const projectsOf = (down: Down) => [...new Set(down.map(({ project }) => project))];
/** The automations that wait on an account, for what is in `down` when it is given. */
const namesOf = (now: ReadonlyArray<Failing>, account: string, down?: Down) =>
  now
    .filter(
      (row) =>
        row.account === account &&
        (down === undefined || down.some(({ watches }) => watches === row.watches)),
    )
    .map((row) => row.name);

const EntryJson = Schema.fromJsonString(Entry);
const encodeEntry = Schema.encodeEffect(EntryJson);
const decodeEntry = Schema.decodeEffect(EntryJson);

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

/** The texts of an entry that a run's data goes into, masked. */
const maskedEntry = (mask: KnownSecrets.Mask, entry: typeof Entry.Type): typeof Entry.Type => {
  switch (entry.kind) {
    case "message":
    case "approval":
    case "failure":
      return mask.json(entry);
    case "runFailed":
      return {
        ...entry,
        failure: KnownSecrets.maskedFailure(mask, entry.failure),
        ...(entry.about === undefined ? {} : { about: KnownSecrets.maskedItem(mask, entry.about) }),
      };
  }
};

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
    ? {
        ...base,
        kind: "message",
        text: row.body.text,
        ...(row.body.about === undefined ? {} : { about: row.body.about }),
        ...(row.body.waitsFor === undefined ? {} : { waitsFor: row.body.waitsFor }),
      }
    : row.body.kind === "failure"
      ? {
          ...base,
          kind: "failure",
          service: row.body.service,
          trouble: row.body.trouble,
          items: row.body.items,
          projects: row.body.projects,
          automations: row.body.automations,
          ...(row.body.gone === undefined ? {} : { gone: row.body.gone }),
        }
      : row.body.kind === "runFailed"
        ? { ...base, ...row.body, tries: Math.max(1, row.body.tries) }
        : {
            ...base,
            kind: "approval",
            question: row.body.question,
            approveLabel: row.body.approveLabel,
            refuseLabel: row.body.refuseLabel,
            deadline: row.body.deadline,
            outcome: row.outcome,
            ...(row.body.merges === undefined ? {} : { merges: row.body.merges }),
            ...(row.body.about === undefined ? {} : { about: row.body.about }),
            ...(row.body.bot === undefined ? {} : { bot: row.body.bot }),
            ...(row.body.issues === undefined ? {} : { issues: row.body.issues }),
            ...(row.body.mayChangeMore === undefined ? {} : { mayChangeMore: true }),
            ...(row.body.botsAfter === undefined ? {} : { botsAfter: row.body.botsAfter }),
            ...(row.body.workflowsAfter === undefined
              ? {}
              : { workflowsAfter: row.body.workflowsAfter }),
          };
};

/** One change an automation made, as a set holds it. */
export const changeKey = (url: string, field: string, value: string) =>
  `${url}\n${field}\n${value}`;

/**
 * The trackers that tell two labels apart by case alone: Azure DevOps says its tags are; GitLab and
 * Gitea, which Forgejo comes from, look labels up by their exact name. No tracker does for logins.
 */
const CASE_SENSITIVE_LABELS: ReadonlySet<string> = new Set([
  "jira",
  "azure-devops",
  "gitlab",
  "forgejo",
]);

/**
 * What a change is known by, as an automation writes it, as a read finds it, and as a trigger
 * waits for it: a state by its exact name where the tracker names them, by open or closed
 * elsewhere, so "Closed" and "closed" are one. A label or a login ignores case where the tracker
 * does, so "bug" and "Bug" are one on GitHub.
 */
export const changeValue = (
  field: IssueField,
  value: string | { readonly name: string; readonly category: string },
  names: boolean,
  tracker: string,
) =>
  typeof value !== "string"
    ? names
      ? value.name
      : value.category
    : field === "state"
      ? names
        ? value
        : value.toLowerCase()
      : field === "label" && CASE_SENSITIVE_LABELS.has(tracker)
        ? value
        : value.toLowerCase();

const CHANGE_HELD_MS = 24 * 60 * 60_000;
const UNSETTLED_HELD_MS = 60 * 60_000;
/** What `confirmed` says of a change: only the first of them ends after an hour. */
const CHANGE = { sent: 0, made: 1, found: 2 } as const;

const failed = (operation: "read" | "write") => (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation, cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const changed = yield* PubSub.sliding<void>(1);
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const tell = PubSub.publish(changed, undefined);
  const secrets = yield* KnownSecrets.mask;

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
    `.pipe(
      Effect.flatMap(decodeRows),
      Effect.flatMap((rows) =>
        Effect.map(secrets, (mask) =>
          rows.map((row) => ({ ...row, body: maskedEntry(mask, row.body) })),
        ),
      ),
      Effect.mapError(failed("read")),
    );

  const read = select(sql`1 = 1`).pipe(Effect.map((rows) => ({ items: rows.map(toItem) })));

  /** What cannot be read now, for whom and since when; `watches` names what an automation reads. */
  const failing = sql<Failing>`
    SELECT
      f.automation_id AS "automationId", a.name, f.account, f.failing_since AS "since",
      CASE json_extract(v.graph_json, '$.trigger.type')
        WHEN 'pullRequestOpened' THEN 'pullRequests:' ELSE 'issues:'
      END || COALESCE(json_extract(v.graph_json, '$.trigger.project'), f.automation_id) AS "watches"
    FROM automation_failures f
    JOIN automations a ON a.automation_id = f.automation_id
    LEFT JOIN automation_versions v
      ON v.automation_id = f.automation_id AND v.version = a.published_version
    ORDER BY f.failing_since, a.name
  `;

  const failureItems = Effect.fnUntraced(function* (account: string, which: Statement.Fragment) {
    const rows = yield* sql<{ readonly id: string; readonly body: string }>`
      SELECT item_id AS "id", body_json AS "body" FROM automation_inbox
      WHERE run_id = ${watchOf(account)} AND kind = 'failure' AND ${which}
    `;
    const items = yield* Effect.forEach(rows, ({ id, body }) =>
      Effect.map(decodeEntry(body), (entry) => ({ id, body, entry })),
    );
    return items.flatMap(({ entry, ...item }) =>
      entry.kind === "failure" ? [{ ...item, entry }] : [],
    );
  });
  const openOf = (account: string) =>
    Effect.map(failureItems(account, sql`done_at IS NULL`), (items) => items[0]);
  const putAwayOf = (account: string) =>
    failureItems(account, sql`json_extract(body_json, '$.putAway') IS NOT NULL`);

  /** Leaves in the item of an account, and in what was put away of it, only what is still down. */
  const settle = Effect.fnUntraced(function* (account: string, now: ReadonlyArray<Failing>) {
    // A read that fails for another reason, short of a state gone, has not worked since.
    const isDown = (watches: string) =>
      now.some(
        (row) =>
          row.watches === watches &&
          (row.account === account || !row.account.startsWith(TARGET_ACCOUNT)),
      );
    for (const { id, entry } of yield* putAwayOf(account)) {
      const { putAway = [], ...rest } = entry;
      const still = putAway.filter(isDown);
      if (still.length === putAway.length && still.length > 0) continue;
      const body = yield* encodeEntry(still.length === 0 ? rest : { ...rest, putAway: still });
      yield* sql`UPDATE automation_inbox SET body_json = ${body} WHERE item_id = ${id}`;
    }
    const open = yield* openOf(account);
    if (open === undefined) return;
    const down = open.entry.down?.filter(({ watches }) =>
      now.some((row) => row.account === account && row.watches === watches),
    );
    const automations = namesOf(now, account, down);
    if (automations.length === 0) {
      yield* sql`UPDATE automation_inbox SET done_at = ${yield* nowIso} WHERE item_id = ${open.id}`;
    } else {
      // One that sees again leaves the item; the others still wait.
      const body = yield* encodeEntry({
        ...open.entry,
        automations,
        ...(down === undefined ? {} : { down, projects: projectsOf(down) }),
      });
      if (body === open.body) return;
      yield* sql`UPDATE automation_inbox SET body_json = ${body} WHERE item_id = ${open.id}`;
    }
    yield* tell;
  });

  /** Clears these failures, and puts away the item of an account no automation waits on anymore. */
  const clearFailures = Effect.fn("AutomationInbox.clearFailures")(
    function* (where: Statement.Fragment) {
      const accounts = yield* sql<{ readonly account: string }>`
      SELECT DISTINCT account FROM automation_failures WHERE ${where}
    `;
      if (accounts.length === 0) return;
      yield* sql`DELETE FROM automation_failures WHERE ${where}`;
      const now = yield* failing;
      for (const { account } of accounts) yield* settle(account, now);
      yield* tell;
    },
    Effect.mapError(failed("write")),
  );

  const putAwayFailed = Effect.fnUntraced(function* (runId: string) {
    yield* sql`
      UPDATE automation_inbox SET done_at = ${yield* nowIso}
      WHERE item_id = ${failedId(runId)} AND done_at IS NULL
    `;
  });

  const setSending: AutomationInbox["Service"]["setSending"] = Effect.fn(
    "AutomationInbox.setSending",
  )(
    function* (runId, step, { at, writer, look }) {
      yield* sql`
        UPDATE automation_intents SET attempted_at = ${at}
        WHERE run_id = ${runId} AND step = ${step}
      `;
      yield* sql`
        INSERT INTO automation_intents (run_id, step, automation_id, kind, target, body, created_at)
        SELECT run_id, ${sendingStep(step)}, automation_id, ${SENDING}, '',
          ${encodeSending({ writer, look })}, ${yield* nowIso}
        FROM automation_intents WHERE run_id = ${runId} AND step = ${step}
        ON CONFLICT (run_id, step) DO UPDATE SET body = excluded.body
      `;
    },
    (effect) => sql.withTransaction(effect),
    Effect.mapError(failed("write")),
  );

  return AutomationInbox.of({
    put: Effect.fn("AutomationInbox.put")(function* (item) {
      const body = yield* encodeEntry(maskedEntry(yield* secrets, item.entry)).pipe(
        Effect.mapError(failed("write")),
      );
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
    runFailed: Effect.fn("AutomationInbox.runFailed")(
      function* ({ automationId, runId, step, ...rest }) {
        const body = yield* encodeEntry(
          maskedEntry(yield* secrets, { kind: "runFailed", ...rest }),
        );
        const now = yield* nowIso;
        yield* sql`
          INSERT INTO automation_inbox (
            item_id, automation_id, run_id, step, kind, body_json, created_at
          ) VALUES (
            ${failedId(runId)}, ${automationId}, ${runId}, ${step}, 'runFailed', ${body}, ${now}
          )
          ON CONFLICT (item_id) DO UPDATE SET
            step = excluded.step, body_json = excluded.body_json,
            created_at = excluded.created_at, done_at = NULL
        `;
        yield* tell;
      },
      Effect.mapError(failed("write")),
    ),
    runGoesOn: Effect.fn("AutomationInbox.runGoesOn")(function* (runId, { isStepDone }) {
      yield* putAwayFailed(runId).pipe(Effect.mapError(failed("write")));
      // A run whose owner is to look is only resumed by a person: they looked.
      yield* sql`
        UPDATE automation_intents SET body = json_set(body, '$.look', ${isStepDone ? "done" : "allowed"})
        WHERE run_id = ${runId} AND kind = ${SENDING} AND json_extract(body, '$.look') = 'asked'
      `.pipe(Effect.mapError(failed("write")));
      yield* tell;
    }),
    closeRun: Effect.fn("AutomationInbox.closeRun")(function* (runId) {
      yield* putAwayFailed(runId).pipe(Effect.mapError(failed("write")));
      yield* sql`
        UPDATE automation_inbox SET done_at = ${yield* nowIso}, outcome = 'cancelled'
        WHERE run_id = ${runId} AND kind = 'approval' AND outcome IS NULL
      `.pipe(Effect.mapError(failed("write")));
      // Stopped while it waited for a machine: there is nothing left to say about it.
      yield* sql`
        UPDATE automation_inbox SET done_at = ${yield* nowIso}
        WHERE run_id = ${runId} AND done_at IS NULL
          AND json_extract(body_json, '$.waitsFor') IS NOT NULL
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
    waitingForMachines: Effect.fn("AutomationInbox.waitingForMachines")(
      function* (now) {
        const away = yield* sql<{
          readonly runId: string;
          readonly automationId: string;
          readonly automationName: string;
          readonly detail: string;
          readonly since: number;
        }>`
          SELECT r.run_id AS "runId", a.automation_id AS "automationId",
                 a.name AS "automationName", r.detail, m.count AS "since"
          FROM workflow_runs r
          JOIN automations a ON r.workflow = ${AUTOMATION_PREFIX} || a.automation_id
          JOIN workflow_marks m ON m.run_id = r.run_id
          WHERE r.ended_at IS NULL AND r.status = 'waiting' AND r.detail LIKE 'away %'
            AND m.count > 0
            AND m.name = ${awayMark("")} || substr(r.detail, 6, instr(r.detail, char(10)) - 6)
        `;
        const open = yield* sql<{ readonly id: string }>`
          SELECT item_id AS "id" FROM automation_inbox
          WHERE done_at IS NULL AND kind = 'message'
            AND json_extract(body_json, '$.waitsFor') IS NOT NULL
        `;
        const at = DateTime.toEpochMillis(DateTime.makeUnsafe(now));
        let told = false;
        const waiting = new Set<string>();
        for (const run of away) {
          const [step = "", machine = ""] = run.detail.slice("away ".length).split("\n");
          const id = itemId(run.runId, step);
          waiting.add(id);
          if (at - Number(run.since) < AWAY_SAID_AFTER_MS) continue;
          const body = yield* encodeEntry({
            kind: "message",
            text: `${run.automationName} waits for ${machine}, which is off. It goes on by itself once ${machine} is back.`,
            waitsFor: { machine },
          });
          const said = yield* sql`
            INSERT INTO automation_inbox (
              item_id, automation_id, run_id, step, kind, body_json, created_at
            ) VALUES (${id}, ${run.automationId}, ${run.runId}, ${step}, 'message', ${body}, ${now})
            ON CONFLICT (item_id) DO NOTHING RETURNING item_id
          `;
          told ||= said.length > 0;
        }
        for (const item of open) {
          if (waiting.has(item.id)) continue;
          yield* sql`UPDATE automation_inbox SET done_at = ${now} WHERE item_id = ${item.id}`;
          told = true;
        }
        if (told) yield* tell;
      },
      Effect.mapError(failed("write")),
    ),
    matching: Effect.fn("AutomationInbox.matching")(
      function* (automationId) {
        const [start] = yield* sql<{ readonly complete: number; readonly at: string }>`
        SELECT complete, at FROM automation_baselines WHERE automation_id = ${automationId}
      `;
        if (start === undefined) return undefined;
        const rows = yield* sql<{ readonly url: string }>`
        SELECT url FROM automation_matching WHERE automation_id = ${automationId}
      `;
        return {
          urls: new Set(rows.map((row) => row.url)),
          complete: start.complete === 1,
          at: start.at,
        };
      },
      Effect.mapError(failed("read")),
    ),
    setMatching: Effect.fn("AutomationInbox.setMatching")(
      function* (automationId, start) {
        yield* sql`DELETE FROM automation_matching WHERE automation_id = ${automationId}`;
        for (const url of start.urls) {
          yield* sql`
            INSERT INTO automation_matching (automation_id, url) VALUES (${automationId}, ${url})
            ON CONFLICT DO NOTHING
          `;
        }
        yield* sql`
          INSERT INTO automation_baselines (automation_id, complete, at)
          VALUES (${automationId}, ${start.complete ? 1 : 0}, ${start.at})
          ON CONFLICT (automation_id) DO UPDATE SET complete = excluded.complete, at = excluded.at
        `;
      },
      (effect) => sql.withTransaction(effect),
      Effect.mapError(failed("write")),
    ),
    matches: Effect.fn("AutomationInbox.matches")(
      function* (automationId, url, now) {
        yield* now
          ? sql`
            INSERT INTO automation_matching (automation_id, url) VALUES (${automationId}, ${url})
            ON CONFLICT DO NOTHING
          `
          : sql`DELETE FROM automation_matching WHERE automation_id = ${automationId} AND url = ${url}`;
      },
      Effect.mapError(failed("write")),
    ),
    noteChange: Effect.fn("AutomationInbox.noteChange")(
      function* (url, field, value) {
        yield* sql`
        INSERT INTO automation_changes (url, field, value, noted_at)
        VALUES (${url}, ${field}, ${value}, ${yield* nowIso})
        ON CONFLICT DO UPDATE SET noted_at = excluded.noted_at
      `;
      },
      Effect.mapError(failed("write")),
    ),
    settleChange: Effect.fn("AutomationInbox.settleChange")(
      function* (url, field, values, made) {
        if (values.length === 0) return;
        const these = sql`url = ${url} AND field = ${field} AND value IN ${sql.in(values)}`;
        yield* made
          ? sql`UPDATE automation_changes SET confirmed = ${CHANGE.made}, noted_at = ${yield* nowIso} WHERE ${these}`
          : sql`DELETE FROM automation_changes WHERE ${these} AND confirmed = ${CHANGE.sent}`;
      },
      Effect.mapError(failed("write")),
    ),
    foundChange: Effect.fn("AutomationInbox.foundChange")(
      function* (url, field, values) {
        const at = yield* nowIso;
        for (const value of values) {
          yield* sql`
          INSERT INTO automation_changes (url, field, value, noted_at, confirmed)
          VALUES (${url}, ${field}, ${value}, ${at}, ${CHANGE.found})
          ON CONFLICT DO UPDATE SET confirmed = excluded.confirmed WHERE confirmed = ${CHANGE.sent}
        `;
        }
      },
      Effect.mapError(failed("write")),
    ),
    changesAmong: Effect.fn("AutomationInbox.changesAmong")(
      function* (urls) {
        // A write still unsettled after an hour was stopped and never resumed; a made one counts
        // for a day, long past the next read.
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        const ago = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(now - ms));
        yield* sql`
        DELETE FROM automation_changes
        WHERE noted_at < ${ago(CHANGE_HELD_MS)}
          OR (confirmed = ${CHANGE.sent} AND noted_at < ${ago(UNSETTLED_HELD_MS)})
      `;
        if (urls.length === 0) return new Map();
        const rows = yield* sql<{
          readonly url: string;
          readonly field: string;
          readonly value: string;
          readonly at: string;
          readonly confirmed: number;
        }>`
        SELECT url, field, value, noted_at AS "at", confirmed FROM automation_changes WHERE url IN ${sql.in(urls)}
      `;
        return new Map(
          rows.map((row) => [
            changeKey(row.url, row.field, row.value),
            { sentAt: Number(row.confirmed) === CHANGE.made ? null : Date.parse(row.at) },
          ]),
        );
      },
      Effect.mapError(failed("read")),
    ),
    dropChange: Effect.fn("AutomationInbox.dropChange")(
      function* (url, field, value) {
        yield* sql`
        DELETE FROM automation_changes WHERE url = ${url} AND field = ${field} AND value = ${value}
      `;
      },
      Effect.mapError(failed("write")),
    ),
    forgetIssues: Effect.fn("AutomationInbox.forgetIssues")(
      function* (automationId) {
        yield* automationId === null
          ? sql`DELETE FROM automation_matching`
          : sql`DELETE FROM automation_matching WHERE automation_id = ${automationId}`;
        yield* automationId === null
          ? sql`DELETE FROM automation_baselines`
          : sql`DELETE FROM automation_baselines WHERE automation_id = ${automationId}`;
      },
      Effect.mapError(failed("write")),
    ),
    item: Effect.fn("AutomationInbox.item")(function* (id) {
      const rows = yield* select(sql`i.item_id = ${id}`);
      return rows[0] === undefined ? undefined : toItem(rows[0]);
    }),
    done: Effect.fn("AutomationInbox.done")(function* (ids, by = "person") {
      if (ids.length === 0) return;
      // An approval leaves the list by its answer, never by being put away.
      yield* sql`
        UPDATE automation_inbox SET done_at = ${yield* nowIso},
          body_json = CASE WHEN kind = 'failure' AND ${by} = 'person'
            THEN json_set(body_json, '$.putAway', json((
              SELECT json_group_array(json_extract(value, '$.watches'))
              FROM json_each(body_json, '$.down')
            ))) ELSE body_json END
        WHERE item_id IN ${sql.in(ids)} AND kind != 'approval' AND done_at IS NULL
      `.pipe(Effect.mapError(failed("write")));
      // The messages put away are kept a while, the newest first, and then go.
      yield* sql`
        DELETE FROM automation_inbox WHERE kind != 'approval' AND done_at IS NOT NULL
          AND json_extract(body_json, '$.putAway') IS NULL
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
    setMarker: Effect.fn("AutomationInbox.setMarker")(
      function* (automationId, marker, version, read) {
        if (read !== undefined) {
          return yield* sql`
            UPDATE automation_watches
            SET marker_at = ${marker.at}, marker_ids_json = ${encodeIds(marker.ids)}
            WHERE automation_id = ${automationId}
              AND marker_at = ${read.at} AND marker_ids_json = ${encodeIds(read.ids)}
              AND EXISTS (
                SELECT 1 FROM automations
                WHERE automation_id = ${automationId} AND published_version = ${version}
                  AND (enabled = 1 OR paused_by = 'starts')
              )
          `;
        }
        yield* sql`
          INSERT INTO automation_watches (automation_id, marker_at, marker_ids_json)
          SELECT a.automation_id, ${marker.at}, ${encodeIds(marker.ids)} FROM automations a
          JOIN automation_versions now
            ON now.automation_id = a.automation_id AND now.version = a.published_version
          JOIN automation_versions seen
            ON seen.automation_id = a.automation_id AND seen.version = ${version}
          WHERE a.automation_id = ${automationId} AND (a.enabled = 1 OR a.paused_by = 'starts')
            AND json_extract(now.graph_json, '$.trigger.type')
              IS json_extract(seen.graph_json, '$.trigger.type')
            AND json_extract(now.graph_json, '$.trigger.project')
              IS json_extract(seen.graph_json, '$.trigger.project')
          ON CONFLICT (automation_id) DO NOTHING
        `;
      },
      Effect.asVoid,
      Effect.mapError(failed("write")),
    ),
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
      yield* sql`
        INSERT INTO automation_intents (run_id, step, automation_id, kind, target, body, created_at)
        VALUES (
          ${input.runId}, ${sendingStep(input.step)}, ${input.automationId}, ${SENDING}, '',
          ${encodeSending({ writer: input.writer ?? null, look: null })}, ${yield* nowIso}
        )
        ON CONFLICT (run_id, step) DO NOTHING
      `.pipe(Effect.mapError(failed("write")));
    }),
    attempt: Effect.fn("AutomationInbox.attempt")(function* (runId, step) {
      const rows = yield* sql`
        UPDATE automation_intents SET tries = tries + 1
        WHERE run_id = ${runId} AND step = ${step}
        RETURNING kind, target, body, after, after_at AS "afterAt", tries - 1 AS "tries", claimed,
          attempted_at AS "sentAt",
          (
            SELECT note.body FROM automation_intents note
            WHERE note.run_id = ${runId} AND note.step = ${sendingStep(step)}
          ) AS "sending"
      `.pipe(Effect.flatMap(decodeAttempts), Effect.mapError(failed("write")));
      const row = rows[0];
      if (row === undefined) {
        return yield* new AutomationStorageError({ operation: "read", cause: "no intent" });
      }
      const { tries, claimed, sentAt, sending, ...intent } = row;
      return {
        intent,
        tries,
        claimed,
        sending: { at: sentAt, writer: sending?.writer ?? null, look: sending?.look ?? null },
      };
    }),
    sent: Effect.fn("AutomationInbox.sent")(function* (runId, step, writer) {
      const sending: Sending = { at: yield* nowIso, writer: writer ?? null, look: null };
      yield* setSending(runId, step, sending);
      return sending;
    }),
    setSending,
    claim: Effect.fn("AutomationInbox.claim")(function* (runId, step, item, server) {
      const claimed = server === null ? item : `${server} ${item}`;
      // An earlier version noted the number alone.
      const rows = yield* sql`
        UPDATE automation_intents SET claimed = ${claimed}
        WHERE run_id = ${runId} AND step = ${step} AND claimed IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM automation_intents WHERE claimed IN ${sql.in([claimed, item])}
          )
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
    watchFailed: Effect.fn("AutomationInbox.watchFailed")(
      function* (failure) {
        if (failure.automations.length === 0) return;
        const theirs = new Set<string>(failure.automations.map(({ id }) => id));
        const before = yield* failing;
        // What was put away and is over since goes before this failure is counted.
        yield* settle(failure.account, before);
        for (const { id } of failure.automations) {
          yield* sql`
          INSERT INTO automation_failures (automation_id, failure, account, failing_since)
          VALUES (${id}, ${failure.trouble}, ${failure.account}, ${failure.at})
          ON CONFLICT (automation_id) DO UPDATE SET
            failure = excluded.failure, account = excluded.account
        `;
        }
        const now = yield* failing;
        const left = before.filter(
          (row) => theirs.has(row.automationId) && row.account !== failure.account,
        );
        for (const account of new Set(left.map((row) => row.account))) yield* settle(account, now);

        const runId = watchOf(failure.account);
        const putAway = yield* putAwayOf(failure.account);
        const isPutAway = (watches: string) =>
          putAway.some(
            ({ entry }) =>
              entry.putAway?.includes(watches) === true &&
              (!PASSING.has(entry.trouble) || PASSING.has(failure.trouble)),
          );
        const told = now.filter((row) => theirs.has(row.automationId) && !isPutAway(row.watches));
        if (told.length === 0) return;
        const open = yield* openOf(failure.account);
        if (open === undefined && PASSING.has(failure.trouble)) {
          const since = Math.min(...told.map((row) => Date.parse(row.since)));
          if (Date.parse(failure.at) - since < SHORT_OUTAGE_MS) return;
        }
        const known = open?.entry;
        const adds = [...new Set(told.map((row) => row.watches))]
          .filter((watches) => known?.down?.some((each) => each.watches === watches) !== true)
          .map((watches) => ({ watches, project: failure.project }));
        // An earlier version did not note which project each name stands for.
        const isOlder = known !== undefined && known.down === undefined;
        const down = [...(known?.down ?? []), ...adds];
        const body = yield* encodeEntry({
          kind: "failure",
          service: failure.service,
          trouble: failure.trouble,
          items: failure.items,
          ...(isOlder
            ? {
                projects: [...new Set([...known.projects, failure.project])],
                automations: namesOf(now, failure.account),
              }
            : {
                projects: projectsOf(down),
                automations: namesOf(now, failure.account, down),
                down,
              }),
          ...(failure.gone === undefined ? {} : { gone: failure.gone }),
        });
        if (open === undefined) {
          yield* sql`
          INSERT INTO automation_inbox (
            item_id, automation_id, run_id, step, kind, body_json, created_at
          ) VALUES (
            ${itemId(runId, failure.at)}, ${failure.automations[0]!.id}, ${runId}, 'watch',
            'failure', ${body}, ${failure.at}
          )
          ON CONFLICT (item_id) DO NOTHING
        `;
        } else {
          yield* sql`UPDATE automation_inbox SET body_json = ${body} WHERE item_id = ${open.id}`;
        }
        yield* tell;
      },
      Effect.mapError(failed("write")),
    ),
    watchRecovered: Effect.fn("AutomationInbox.watchRecovered")(function* (automationIds) {
      // A state gone stays gone however well the service answers.
      if (automationIds.length > 0) {
        yield* clearFailures(
          sql`automation_id IN ${sql.in(automationIds)} AND account NOT LIKE ${`${TARGET_ACCOUNT}%`}`,
        );
      }
    }),
    targetFound: Effect.fn("AutomationInbox.targetFound")(function* (automationId) {
      yield* clearFailures(sql`account = ${targetAccount(automationId)}`);
    }),
    forgetWatch: Effect.fn("AutomationInbox.forgetWatch")(function* (automationId) {
      yield* (
        automationId === null
          ? sql`DELETE FROM automation_watches`
          : sql`DELETE FROM automation_watches WHERE automation_id = ${automationId}`
      ).pipe(Effect.mapError(failed("write")));
      // Nor does a start it was trying again: on again, it starts from then.
      yield* (
        automationId === null
          ? sql`DELETE FROM automation_retries`
          : sql`DELETE FROM automation_retries WHERE automation_id = ${automationId}`
      ).pipe(Effect.mapError(failed("write")));
      // Off, it reads nothing: a failure it had no longer stands.
      yield* clearFailures(
        automationId === null ? sql`1 = 1` : sql`automation_id = ${automationId}`,
      );
    }),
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
