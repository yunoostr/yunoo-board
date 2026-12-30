import {
  AUTOMATION_LIMITS,
  type Automation,
  type AutomationChanged,
  AutomationConflictError,
  type AutomationCreateInput,
  type AutomationDeleteInput,
  type AutomationGetInput,
  AutomationGraph,
  AutomationGraphError,
  AutomationGraphTooLargeError,
  AutomationId,
  type AutomationLastRun,
  type AutomationListResult,
  type AutomationsHeld,
  type AutomationNames,
  type AutomationNamesInput,
  AutomationNotFoundError,
  AutomationNotPublishedError,
  automationProblems,
  automationWatches,
  type AutomationPublishInput,
  type AutomationSetEnabledInput,
  type AutomationStep,
  type AutomationLossError,
  AutomationsDisabledError,
  AutomationStorageError,
  AutomationTrigger,
  AutomationVersionNumber,
  type AutomationUpdateDraftInput,
  EMPTY_AUTOMATION_GRAPH,
  NonNegativeInt,
  ScheduledTaskId,
  SpaceId,
  type BotId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import {
  isCallNotBegun,
  makeTaskStore,
  missedWhileOff,
  type pausedByBot,
  type TaskStore,
  waitingCalls,
  nameOf,
} from "./taskStore.ts";
import { WorkflowForge, type WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";

export type AutomationError =
  | AutomationsDisabledError
  | AutomationNotFoundError
  | AutomationGraphError
  | AutomationGraphTooLargeError
  | AutomationConflictError
  | AutomationNotPublishedError
  | AutomationLossError
  | AutomationStorageError;

/**
 * The automations of this server: a draft each, which the owner changes freely, and the versions
 * published from it, which never change. All but `held` is refused while they are off.
 */
export class Automations extends Context.Service<
  Automations,
  {
    readonly list: Effect.Effect<AutomationListResult, AutomationError>;
    /** What goes on once automations run again, answered while they are off too. */
    readonly held: Effect.Effect<AutomationsHeld, AutomationStorageError>;
    readonly get: (input: AutomationGetInput) => Effect.Effect<Automation, AutomationError>;
    /** A project's states and labels as its tracker names them; null for what it cannot say. */
    readonly names: (
      input: AutomationNamesInput,
    ) => Effect.Effect<AutomationNames, AutomationsDisabledError>;
    /** As `get`, without the services of its projects: for what only needs its graphs. */
    readonly find: (input: AutomationGetInput) => Effect.Effect<Automation, AutomationError>;
    /** The same without its draft: one that cannot be read keeps nothing from what runs. */
    readonly findPublished: (
      input: AutomationGetInput,
    ) => Effect.Effect<Omit<Automation, "draft">, AutomationError>;
    readonly create: (input: AutomationCreateInput) => Effect.Effect<Automation, AutomationError>;
    /**
     * Makes a draft of what a bot prepared, under the id it had. It is done with the setting off
     * too: a bot that goes leaves what it prepared to the owner.
     */
    readonly adopt: (input: {
      readonly id: AutomationId;
      readonly name: string;
      readonly graph: AutomationGraph;
      /** The bot that prepared it: made in its space. */
      readonly botId: BotId;
    }) => Effect.Effect<void, AutomationError>;
    /**
     * Saves the draft made on `revision`. A graph the canvas cannot draw is refused. A new name
     * is taken with a draft that cannot be read too, which the answer then leaves out.
     */
    readonly updateDraft: (
      input: AutomationUpdateDraftInput,
    ) => Effect.Effect<AutomationChanged, AutomationError>;
    /**
     * Makes the published version the draft again, only while the draft cannot be read: one that
     * can be by now stays as it is. Refused as unreadable when neither can.
     */
    readonly restartDraft: (
      input: AutomationGetInput,
    ) => Effect.Effect<Automation, AutomationError>;
    /**
     * The draft becomes the next version, unless one was published since `baseVersion`. What
     * `alongside` writes is stored with it, or neither is, as when it refuses; so is what `first`
     * does to the draft before, which `input` then speaks of.
     */
    readonly publish: (
      input: AutomationPublishInput,
      alongside?: (graph: AutomationGraph) => Effect.Effect<void, AutomationError>,
      first?: Effect.Effect<void, AutomationError>,
    ) => Effect.Effect<Automation, AutomationError>;
    /**
     * `pausedBy` says it is no person who pauses it: it started too often, or a bot does. Either
     * leaves one that is paused already as it is.
     */
    readonly setEnabled: (
      input: AutomationSetEnabledInput,
      pausedBy?: "starts" | ReturnType<typeof pausedByBot>,
    ) => Effect.Effect<AutomationChanged, AutomationError>;
    /** Pauses all that are on, or none if one cannot be written, and gives those it paused. */
    readonly pauseAll: Effect.Effect<ReadonlyArray<AutomationId>, AutomationError>;
    /** Those `pauseAll` paused and nobody turned on since, by name. */
    readonly pausedTogether: Effect.Effect<
      ReadonlyArray<{ readonly id: AutomationId; readonly name: string }>,
      AutomationStorageError
    >;
    /**
     * Turns on those of `ids` that `pauseAll` paused. The `others` stay paused, as if a person had
     * paused each: they are not among `pausedTogether` any more.
     */
    readonly resumeTogether: (
      ids: ReadonlyArray<AutomationId>,
      others: ReadonlyArray<AutomationId>,
    ) => Effect.Effect<void, AutomationError>;
    /** Takes the automation away with its versions. Its runs are the caller's to stop first. */
    readonly delete: (input: AutomationDeleteInput) => Effect.Effect<void, AutomationError>;
    /** The versions the engine needs: each newest one, and older ones a run has not finished. */
    readonly runnable: Effect.Effect<
      ReadonlyArray<(RunnableVersion & { readonly isTask: boolean }) | UnreadableVersion>,
      AutomationStorageError
    >;
    /**
     * The newest version of each automation that is on and starts on one of these triggers. One
     * that cannot be read is left out: it keeps none of the others from starting.
     */
    readonly startingOn: (
      triggers: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<RunnableVersion>, AutomationStorageError>;
    /** The same, with those paused for starting too often: they keep what comes meanwhile. */
    readonly watching: (
      triggers: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<NewestVersion>, AutomationStorageError>;
    /** The newest version of one automation, on or not; undefined when it has none. */
    readonly newest: (
      id: AutomationId,
    ) => Effect.Effect<NewestVersion | undefined, AutomationStorageError>;
    /** The graph of one version; none when it cannot be read, or is gone. */
    readonly version: (
      id: AutomationId,
      version: number,
    ) => Effect.Effect<Option.Option<AutomationGraph>, AutomationStorageError>;
    /** What starts one version, read even when its steps cannot be. */
    readonly triggerOf: (
      id: AutomationId,
      version: number,
    ) => Effect.Effect<Option.Option<AutomationGraph["trigger"]>, AutomationStorageError>;
    /** Says that what `runnable` gives may have changed, from when it is subscribed to. */
    readonly subscribeChanges: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;
    /** One now, then one each time an automation, or what a bot prepares for one, may have changed. */
    readonly touches: Stream.Stream<void>;
    /** Tells `touches` of it, once stored. */
    readonly touched: Effect.Effect<void>;
    /** The scheduled tasks automations hold, whether the setting is on or not. */
    readonly tasks: Pick<
      TaskStore,
      | "all"
      | "due"
      | "nextDue"
      | "get"
      | "writerOf"
      | "change"
      | "noteMissed"
      | "dropCall"
      | "remove"
    > & {
      /** Brings over what a start could not, and does nothing once all of it is. */
      readonly reconcile: Effect.Effect<void>;
      /**
       * Does a start of the automation's task apart from its pause: one that waits for the other
       * finds what it did. Not to be asked for inside itself.
       */
      readonly starting: (
        id: AutomationId,
      ) => <A, E, R>(start: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    };
    /** One each time a task was changed by another than what plans it. */
    readonly taskChanges: Stream.Stream<void>;
    /** Tells `taskChanges` of it, once stored. */
    readonly taskTouched: Effect.Effect<void>;
  }
>()("yunoo/automations/Automations") {}

/** A version whose steps cannot be read. */
export interface UnreadableVersion {
  readonly id: AutomationId;
  readonly version: number;
  /** It holds a scheduled task, which runs whether automations are on or not. */
  readonly isTask: boolean;
}

export interface RunnableVersion {
  readonly id: AutomationId;
  readonly name: string;
  readonly version: number;
  readonly graph: AutomationGraph;
  /** The version new runs start on. */
  readonly latest: boolean;
  /** The automation starts runs by itself. */
  readonly enabled: boolean;
}

/** Starts kept for one paused automation at most. */
export const HELD_AT_MOST = 200;
/** What they may take in the database together: one call can be a megabyte. */
export const HELD_BYTES_AT_MOST = 20 * 1024 * 1024;

export interface NewestVersion extends RunnableVersion {
  /** Paused for starting too often: what comes meanwhile waits. */
  readonly pausedByStarts: boolean;
}

export const AUTOMATION_PREFIX = "automation:";
/** `paused_by` of those paused with all the others: only these are turned on together again. */
const TOGETHER = "all";

/** The engine's name for an automation's runs. */
export const workflowName = (id: AutomationId) => `${AUTOMATION_PREFIX}${id}`;

const GraphJson = Schema.fromJsonString(AutomationGraph);
const encodeGraph = Schema.encodeEffect(GraphJson);
const decodeGraph = Schema.decodeEffect(GraphJson);

// SQLite never looks into a stored graph: a field of the wrong type in one would fail the query
// for all. These read it, one version at a time.
const readGraph = Schema.decodeOption(GraphJson);
const readStart = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ trigger: Schema.NullOr(AutomationTrigger) })),
);
/** What starts a stored version, though its steps cannot be read; none when it cannot either. */
export const triggerIn = (graph: string) => Option.map(readStart(graph), ({ trigger }) => trigger);

/** What a trigger looks at: its type and its project. */
export const watchedOf = automationWatches;

/** What a trigger reads and, for one on changed issues, what they have to come to. */
export const awaitedOf = (trigger: AutomationGraph["trigger"]) =>
  trigger?.type === "issueChanged"
    ? JSON.stringify([watchedOf(trigger), trigger.change, trigger.to, trigger.team])
    : watchedOf(trigger);

/** The triggers that read a project from where they last looked. */
const WATCHERS: ReadonlyArray<string> = ["issueOpened", "issueChanged", "pullRequestOpened"];

/** A trigger or a step as it was written, whether this version knows its type or not. */
const asWritten = (node: AutomationTrigger | AutomationStep) => {
  const written = node.type === "unsupported" ? node.original : node;
  const project = "project" in written ? written.project : undefined;
  return { type: written.type, project: typeof project === "string" ? project : null };
};

/** What a list shows of a graph; of none, nothing. */
export const shownOf = (graph: AutomationGraph = EMPTY_AUTOMATION_GRAPH) => {
  const trigger = graph.trigger === null ? null : asWritten(graph.trigger);
  const steps = graph.steps.map(asWritten);
  const stepBots = new Map(
    graph.steps.flatMap((step) => {
      if ((step.type !== "bot" && step.type !== "prompt") || step.bot === undefined) return [];
      const environment = step.type === "bot" ? step.environment : undefined;
      const found = { bot: step.bot, ...(environment === undefined ? {} : { environment }) };
      return [[`${environment ?? ""}\n${step.bot}`, found] as const];
    }),
  );
  return {
    trigger: trigger?.type ?? null,
    triggerProject: trigger?.project ?? null,
    steps: [
      ...new Set(
        graph.steps.map((step) =>
          step.type === "prompt" && step.bot !== undefined ? "bot" : asWritten(step).type,
        ),
      ),
    ],
    // One on a linked machine is no bot of this one's.
    bots: [...stepBots.values()].flatMap(({ bot, environment }) =>
      environment === undefined ? [bot] : [],
    ),
    stepBots: [...stepBots.values()],
    stepProjects: steps.filter((step) => step.type === "issue" || step.type === "pullRequest"),
    titles: new Map(graph.steps.map((step) => [String(step.id), step.title])),
  };
};

/** A column that makes no sense reads as `fallback`: it hides neither its automation nor others. */
const readAs = <S extends Schema.Top & { readonly DecodingServices: never }>(
  column: S,
  fallback: S["Type"],
) => column.pipe(Schema.catchDecoding(() => Effect.succeedSome(fallback)));
const text = readAs(Schema.String, "");
const textOrNull = readAs(Schema.NullOr(Schema.String), null);
const count = readAs(NonNegativeInt, 0);
const flagOrNull = readAs(Schema.NullOr(Schema.Number), null);
// An app writes a time out: one that is none would break the page that shows it.
const Time = Schema.String.check(
  Schema.makeFilter((stored) => !Number.isNaN(Date.parse(stored)) || "expected a time"),
);
const time = readAs(Time, "1970-01-01T00:00:00.000Z");
const timeOrNull = readAs(Schema.NullOr(Time), null);
const versionOrNull = readAs(Schema.NullOr(AutomationVersionNumber), null);
const shownName = (stored: string) => nameOf(stored) || "Untitled automation";
/** A name an app can read, whatever is stored: nothing writes a blank or an endless one. */
export const StoredName = text.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({ decode: shownName, encode: shownName }),
  ),
);

const nameIn = Schema.decodeSync(StoredName);

const Row = Schema.Struct({
  id: AutomationId,
  name: StoredName,
  enabled: count,
  publishedVersion: versionOrNull,
  draft: text,
  revision: count,
  draftUpdatedAt: time,
  published: textOrNull,
  createdAt: time,
  updatedAt: time,
  isPublic: flagOrNull,
  allowsUnsigned: flagOrNull,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const decodeSummary = Schema.decodeUnknownEffect(
  Row.mapFields((fields) => ({
    id: fields.id,
    name: fields.name,
    enabled: fields.enabled,
    publishedVersion: fields.publishedVersion,
    createdAt: fields.createdAt,
    updatedAt: fields.updatedAt,
    watching: count,
    problem: textOrNull,
    pausedAt: timeOrNull,
    heldStarts: count,
    heldFull: count,
    pausedByPerson: count,
    pausedTogether: count,
    scheduleNextAt: timeOrNull,
    taskId: readAs(Schema.NullOr(ScheduledTaskId), null),
    spaceId: readAs(Schema.NullOr(SpaceId), null),
    taskNextAt: timeOrNull,
    taskRunAt: timeOrNull,
    taskRunStatus: textOrNull,
    taskRunError: textOrNull,
    taskMissed: count,
    waitingCalls: count,
    runStatus: textOrNull,
    runStartedAt: timeOrNull,
    runEndedAt: timeOrNull,
    runDetail: textOrNull,
    runId: textOrNull,
    runFailedStep: textOrNull,
  })),
);
/** One no app could name in a request is told in the log: it keeps none of the others. */
const decodeSummaries = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Parameters<typeof decodeSummary>[0]>,
) {
  const read = yield* Effect.forEach(rows, (row) =>
    decodeSummary(row).pipe(
      Effect.map((each) => [each]),
      Effect.catch((cause) =>
        Effect.as(Effect.logWarning("An automation could not be listed", { cause }), []),
      ),
    ),
  );
  return read.flat();
});

const decodeRunnable = Schema.decodeUnknownEffect(
  Schema.Struct({
    id: AutomationId,
    name: StoredName,
    version: Schema.Number,
    graph: GraphJson,
    latest: Schema.Number,
    enabled: Schema.Number,
    isTask: Schema.Number,
  }),
);

const readFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "read", cause });
const writeFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "write", cause });

const decodeHeldActive = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: AutomationId, name: StoredName, waiting: Schema.Number })),
);
const decodeHeldRuns = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ paused: Schema.Number, count: Schema.Number })),
);

const decodePausing = Schema.decodeUnknownEffect(
  Schema.Tuple([
    Schema.Struct({ active: Schema.Number, underWay: Schema.Number, waiting: Schema.Number }),
  ]),
);

export const isSameTrigger = Schema.toEquivalence(Schema.NullOr(AutomationTrigger));

const bytesOf = (text: string) => new TextEncoder().encode(text).byteLength;
/**
 * The graph as stored, refused when it is larger than an automation may be. One that was already,
 * as a long scheduled task can be, may be saved shorter.
 */
const storable = Effect.fn("Automations.storable")(function* (
  graph: AutomationGraph,
  before?: string,
) {
  const json = yield* encodeGraph(graph).pipe(Effect.mapError(writeFailed));
  const bytes = bytesOf(json);
  if (bytes > AUTOMATION_LIMITS.graphBytes && (before === undefined || bytes >= bytesOf(before))) {
    return yield* new AutomationGraphTooLargeError({ bytes });
  }
  return json;
});

/** A logo that cannot be told, even for a defect, is left out: the list does without. */
const orWithout =
  <B>(without: B) =>
  <A, E, R>(told: Effect.Effect<A, E, R>) =>
    told.pipe(
      Effect.catchDefect((defect) =>
        Effect.as(Effect.logWarning("A project's services could not be read", { defect }), without),
      ),
      Effect.orElseSucceed(() => without),
    );

/** Refuses what the canvas cannot draw, or with `publishing` what cannot run. */
const checked = (graph: AutomationGraph, publishing: boolean) => {
  const problems = automationProblems(graph, { publishing });
  return problems.length === 0 ? Effect.void : Effect.fail(new AutomationGraphError({ problems }));
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  // Absent in tests that list without trackers: the list then shows no service logos.
  const forge = yield* Effect.serviceOption(WorkflowForge);
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const changed = yield* PubSub.unbounded<void>();
  // ponytail: grows with the versions read in this process; a few graphs each, never pruned.
  const decodedVersions = new Map<string, Option.Option<AutomationGraph>>();
  /** The graph of a version, which never changes: it is read once. None when it cannot be. */
  const graphOf = (id: AutomationId, version: number | null, text: string | null) => {
    if (version === null || text === null) return Option.none<AutomationGraph>();
    const key = `${id}@${version}`;
    const graph = decodedVersions.get(key) ?? readGraph(text);
    decodedVersions.set(key, graph);
    return graph;
  };
  const announce = PubSub.publish(changed, undefined);
  // One waiting is enough: whoever hears it reads everything again.
  const touches = yield* PubSub.sliding<void>(1);
  const touched = Effect.asVoid(PubSub.publish(touches, undefined));
  const secrets = yield* KnownSecrets.mask;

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
      a.updated_at AS "updatedAt",
      h.is_public AS "isPublic",
      h.allows_unsigned AS "allowsUnsigned"
    FROM automations a
    LEFT JOIN automation_versions v
      ON v.automation_id = a.automation_id AND v.version = a.published_version
    LEFT JOIN automation_hooks h ON h.automation_id = a.automation_id
    WHERE ${where}
    ORDER BY a.created_at, a.automation_id
  `;

  const toPublished = Effect.fnUntraced(function* (row: typeof Row.Type) {
    // One that cannot be read does not keep the draft from opening, nor from being published.
    const published =
      row.published === null
        ? null
        : yield* decodeGraph(row.published).pipe(Effect.orElseSucceed(() => null));
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled === 1,
      publishedVersion: row.publishedVersion,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      published,
      internet: { isOpen: row.isPublic === 1, allowsUnsigned: row.allowsUnsigned === 1 },
    } satisfies Omit<Automation, "draft">;
  });

  const toAutomation = Effect.fn("Automations.toAutomation")(function* (row: typeof Row.Type) {
    const known = yield* toPublished(row);
    const draft = yield* decodeGraph(row.draft).pipe(
      Effect.mapError(
        (cause) =>
          new AutomationStorageError({
            operation: "read",
            cause,
            unreadable: true,
            ...(known.published === null ? {} : { canRestart: true }),
          }),
      ),
    );
    return {
      ...known,
      draft: {
        graph: draft,
        revision: row.revision,
        updatedAt: row.draftUpdatedAt,
        problems: automationProblems(draft, { publishing: true }),
      },
    } satisfies Automation;
  });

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
  /** After a change that needs no draft: one that cannot be read does not make it a failure. */
  const readChanged = (id: AutomationId): Effect.Effect<AutomationChanged, AutomationError> =>
    Effect.flatMap(rowOf(id), (row) =>
      toAutomation(row).pipe(
        Effect.catchTags({
          AutomationStorageError: (error) =>
            error.unreadable === true ? toPublished(row) : Effect.fail(error),
        }),
      ),
    );

  // A change reads the row it is based on and writes in one transaction, so two changes made on
  // the same revision or version cannot both land.
  const transaction = <A>(change: Effect.Effect<A, AutomationError | SqlError.SqlError>) =>
    sql
      .withTransaction(change)
      .pipe(Effect.catchTags({ SqlError: (cause) => Effect.fail(writeFailed(cause)) }));

  /** The versions said unreadable already: they are looked at every half minute. */
  const saidUnreadable = new Set<string>();
  const newestWhere = Effect.fnUntraced(function* (
    where: Statement.Fragment,
    unreadable: "skip" | "fail",
  ) {
    const rows = yield* sql<{
      readonly id: AutomationId;
      readonly name: string;
      readonly version: number;
      readonly graph: string;
      readonly enabled: number;
      readonly pausedBy: string | null;
    }>`
      SELECT
        a.automation_id AS "id",
        a.name,
        v.version,
        v.graph_json AS "graph",
        a.enabled,
        a.paused_by AS "pausedBy"
      FROM automations a
      JOIN automation_versions v
        ON v.automation_id = a.automation_id AND v.version = a.published_version
      WHERE ${where}
    `;
    const versions: Array<NewestVersion> = [];
    for (const row of rows) {
      const key = `${row.id}@${row.version}`;
      const read = graphOf(row.id, row.version, row.graph);
      if (Option.isNone(read)) {
        if (unreadable === "fail") yield* decodeGraph(row.graph);
        if (!saidUnreadable.has(key)) {
          saidUnreadable.add(key);
          yield* Effect.logWarning("An automation that is on cannot be read", { version: key });
        }
        continue;
      }
      versions.push({
        id: row.id,
        name: nameIn(row.name),
        version: row.version,
        graph: read.value,
        latest: true,
        enabled: row.enabled === 1,
        pausedByStarts: row.enabled === 0 && row.pausedBy === "starts",
      });
    }
    return versions;
  }, Effect.mapError(readFailed));

  const startedBy = (triggers: ReadonlyArray<string>) => (versions: ReadonlyArray<NewestVersion>) =>
    versions.filter(({ graph }) => triggers.includes(graph.trigger?.type ?? ""));

  const insert = Effect.fnUntraced(function* (
    id: AutomationId,
    name: string,
    graph: AutomationGraph,
    space: Statement.Fragment,
  ) {
    yield* checked(graph, false);
    const json = yield* storable(graph);
    const now = yield* nowIso;
    yield* sql`
      INSERT INTO automations (
        automation_id, name, draft_json, draft_updated_at, created_at, updated_at, space_id
      ) VALUES (${id}, ${name}, ${json}, ${now}, ${now}, ${now}, ${space})
    `.pipe(Effect.mapError(writeFailed));
  });

  /** The graph a list shows: the one that runs, else the draft. */
  const shownGraph = Effect.fnUntraced(function* (id: AutomationId, version: number | null) {
    const runs =
      version === null
        ? Option.none()
        : (decodedVersions.get(`${id}@${version}`) ??
          graphOf(id, version, yield* versionText(id, version)));
    if (Option.isSome(runs)) return runs;
    const [row] = yield* sql<{ readonly draft: string }>`
      SELECT draft_json AS "draft" FROM automations WHERE automation_id = ${id}
    `.pipe(Effect.mapError(readFailed));
    return row === undefined ? Option.none() : readGraph(row.draft);
  });

  const versionText = Effect.fnUntraced(function* (id: AutomationId, version: number) {
    const [row] = yield* sql<{ readonly graph: string }>`
      SELECT graph_json AS "graph" FROM automation_versions
      WHERE automation_id = ${id} AND version = ${version}
    `;
    return row?.graph ?? null;
  }, Effect.mapError(readFailed));

  const taskTouches = yield* PubSub.sliding<void>(1);
  const tasks = makeTaskStore({
    sql,
    newId: Effect.map(Effect.orDie(random.uuidV4()), (id) => AutomationId.make(id)),
    graphAt: Effect.fnUntraced(function* (id, version) {
      const known = decodedVersions.get(`${id}@${version}`);
      if (known !== undefined) return known;
      const [row] = yield* sql<{ readonly graph: string }>`
        SELECT graph_json AS "graph" FROM automation_versions
        WHERE automation_id = ${id} AND version = ${version}
      `;
      return graphOf(id, version, row?.graph ?? null);
    }),
    told: ({ isPublished }) => (isPublished ? Effect.andThen(announce, touched) : touched),
  });
  /** After an automation changed: whoever plans the tasks hears of it when it holds one. */
  const localNow = DateTime.withCurrentZoneLocal(DateTime.nowInCurrentZone);
  /** Does `write` when it holds a task, and says whether it does. */
  const taskOf = Effect.fnUntraced(
    function* <E>(id: AutomationId, write: Effect.Effect<void, E>) {
      const found = yield* sql`SELECT 1 FROM automation_tasks WHERE automation_id = ${id}`;
      if (found.length > 0) yield* write;
      return found.length > 0;
    },
    Effect.mapError((cause) => new AutomationStorageError({ operation: "write", cause })),
  );
  const taskTouched = Effect.asVoid(PubSub.publish(taskTouches, undefined));
  // Before anything runs: the engine and what plans the tasks both start after this.
  let isBroughtOver = false;
  const reconcile = Effect.suspend(() =>
    isBroughtOver ? Effect.succeed(true) : tasks.reconcile,
  ).pipe(
    Effect.catch((cause) =>
      Effect.as(
        Effect.logWarning("Scheduled tasks were not brought over to automations yet", { cause }),
        false,
      ),
    ),
    Effect.tap((isDone) => {
      const isNew = isDone && !isBroughtOver;
      isBroughtOver = isDone;
      return isNew ? taskTouched : Effect.void;
    }),
    Effect.asVoid,
  );
  yield* reconcile;

  /** Turns one on or off, in a transaction, and says whether it is a task that changed. */
  const turn = Effect.fnUntraced(function* (
    input: Pick<AutomationSetEnabledInput, "enabled" | "id">,
    pausedBy?: "starts" | ReturnType<typeof pausedByBot> | typeof TOGETHER,
  ) {
    const now = yield* nowIso;
    // Turned on again, it starts from now: a time it was off for is not run late.
    const wrote = yield* sql`
      UPDATE automations SET
        enabled = ${input.enabled ? 1 : 0},
        updated_at = ${now},
        paused_at = ${input.enabled ? null : sql`COALESCE(paused_at, ${now})`},
        paused_by = ${input.enabled ? null : (pausedBy ?? null)},
        starts_counted_from = ${input.enabled ? now : sql`starts_counted_from`},
        turned_on_at = ${input.enabled ? now : sql`turned_on_at`},
        -- Turned on again, all it kept is let go together: 0 until the first of them does.
        held_batch_size = ${
          input.enabled
            ? sql`(
                SELECT 0 FROM automation_held_starts h
                WHERE h.automation_id = automations.automation_id LIMIT 1
              )`
            : null
        }, held_batch_until = NULL, held_batch_few = NULL
      WHERE automation_id = ${input.id}
        -- On already, it goes on counting what it started: another device can ask twice.
        ${input.enabled ? sql`AND enabled = 0` : sql``}
        -- Paused just before: that pause stays as it was made.
        ${pausedBy === undefined ? sql`` : sql`AND enabled = 1`}
      RETURNING 1
    `;
    yield* sql`DELETE FROM automation_schedules WHERE automation_id = ${input.id}`;
    if (wrote.length === 0) return false;
    return yield* taskOf(input.id, tasks.settled(input.id, yield* localNow));
  });
  const togetherNow = sql<{ readonly id: AutomationId; readonly name: string }>`
    SELECT automation_id AS "id", name FROM automations
    WHERE enabled = 0 AND paused_by = ${TOGETHER}
    ORDER BY name, automation_id
  `.pipe(Effect.map((rows) => rows.map(({ id, name }) => ({ id, name: nameIn(name) }))));
  // ponytail: one per task ever started in this process, never dropped; a few bytes each.
  const taskStarts = new Map<AutomationId, Semaphore.Semaphore>();
  const starting: Automations["Service"]["tasks"]["starting"] = (id) => {
    const known = taskStarts.get(id) ?? Semaphore.makeUnsafe(1);
    taskStarts.set(id, known);
    return known.withPermits(1);
  };

  return Automations.of({
    list: Effect.gen(function* () {
      yield* enabled;
      const found = yield* sql`
        SELECT
          g.automation_id AS "id",
          g.name,
          g.enabled,
          g.published_version AS "publishedVersion",
          g.created_at AS "createdAt",
          g.updated_at AS "updatedAt",
          g.paused_at AS "pausedAt",
          (
            SELECT COUNT(*) FROM automation_held_starts h WHERE h.automation_id = g.automation_id
          ) AS "heldStarts",
          (
            SELECT (g.enabled = 1 OR g.paused_by IS 'starts') AND (
              COUNT(*) >= ${HELD_AT_MOST}
              OR COALESCE(SUM(octet_length(trigger_json)), 0) > ${HELD_BYTES_AT_MOST}
            )
            FROM automation_held_starts h WHERE h.automation_id = g.automation_id
          ) AS "heldFull",
          g.enabled = 0 AND g.paused_by IS NOT 'starts' AS "pausedByPerson",
          g.enabled = 0 AND g.paused_by IS ${TOGETHER} AS "pausedTogether",
          s.next_at AS "scheduleNextAt",
          t.task_id AS "taskId",
          g.space_id AS "spaceId",
          t.next_run_at AS "taskNextAt",
          t.last_run_at AS "taskRunAt",
          t.last_run_status AS "taskRunStatus",
          t.last_run_error AS "taskRunError",
          ${missedWhileOff(sql)} AS "taskMissed",
          ${waitingCalls(sql, sql`t.task_id`)} AS "waitingCalls",
          r.status AS "runStatus",
          r.started_at AS "runStartedAt",
          r.ended_at AS "runEndedAt",
          r.detail AS "runDetail",
          r.run_id AS "runId",
          (
            SELECT ws.name FROM workflow_steps ws
            WHERE ws.run_id = r.run_id AND ws.status = 'failed'
            ORDER BY ws.ended_at DESC LIMIT 1
          ) AS "runFailedStep",
          EXISTS (
            SELECT 1 FROM automation_watches w
            WHERE w.automation_id = g.automation_id AND (w.settled = 1 OR w.since IS NULL)
          ) AS "watching",
          f.failure AS "problem"
        FROM automations g
        LEFT JOIN automation_schedules s ON s.automation_id = g.automation_id
        LEFT JOIN automation_tasks t ON t.automation_id = g.automation_id
        LEFT JOIN automation_failures f ON f.automation_id = g.automation_id
        -- ponytail: no index on (workflow, started_at), so each row scans the runs; add one
        -- with the engine's migrations if the list gets slow.
        LEFT JOIN workflow_runs r ON r.run_id = (
          SELECT run_id FROM workflow_runs
          WHERE workflow = ${AUTOMATION_PREFIX} || g.automation_id AND status != 'skipped'
          ORDER BY started_at DESC LIMIT 1
        )
        ORDER BY g.created_at, g.automation_id
      `.pipe(Effect.flatMap(decodeSummaries), Effect.mapError(readFailed));
      // A summary sends no graph, only what a list shows of the one that runs, else the draft.
      // Nor is one read here but once: a scheduled task's can be large.
      const rows = yield* Effect.forEach(found, (row) =>
        Effect.map(shownGraph(row.id, row.publishedVersion), (graph) => ({
          ...row,
          ...shownOf(Option.getOrUndefined(graph)),
        })),
      );
      // Read once per project from its settings, so a list shows each service's logo.
      const services = new Map<
        string,
        { readonly issues: string | null; readonly pullRequests: string | null }
      >();
      if (Option.isSome(forge)) {
        const projects = new Set(
          rows.flatMap((row) => [
            ...(row.triggerProject === null ? [] : [row.triggerProject]),
            ...row.stepProjects.flatMap((step) => step.project ?? []),
          ]),
        );
        for (const project of projects) {
          const found = yield* forge.value.issues
            .servicesOf(project)
            .pipe(orWithout({ issues: null, pullRequests: null }));
          services.set(project, found);
        }
      }
      const serviceOf = (project: string | null, type: string) => {
        const found = project === null ? undefined : services.get(project);
        return (
          (type === "pullRequest" || type === "pullRequestOpened"
            ? found?.pullRequests
            : found?.issues) ?? null
        );
      };
      const projectServices = Option.isSome(forge)
        ? yield* forge.value.issues.allServices.pipe(orWithout({}))
        : {};
      const mask = yield* secrets;
      return {
        services: projectServices,
        automations: rows.map(
          ({
            runStatus,
            runStartedAt,
            runEndedAt,
            runDetail,
            runId,
            runFailedStep,
            titles,
            triggerProject,
            stepProjects,
            watching,
            problem,
            heldFull,
            pausedByPerson,
            pausedTogether,
            taskRunAt,
            taskRunStatus,
            taskRunError,
            taskMissed,
            waitingCalls: callsWaiting,
            taskId,
            spaceId,
            scheduleNextAt,
            taskNextAt,
            ...row
          }) => {
            const triggerService =
              row.trigger === null ? null : serviceOf(triggerProject, row.trigger);
            const watches = row.publishedVersion !== null && WATCHERS.includes(row.trigger ?? "");
            // An engine step named "close/intent" belongs to the step "close".
            const failedStep = titles.get(runFailedStep?.split("/", 1)[0] ?? "");
            const stepServices = [
              ...new Set(stepProjects.flatMap((step) => serviceOf(step.project, step.type) ?? [])),
            ];
            const lastRunOf = (): AutomationLastRun | null => {
              const run =
                runStatus === null || runStartedAt === null
                  ? null
                  : {
                      status: runStatus,
                      startedAt: runStartedAt,
                      endedAt: runEndedAt,
                      detail: runDetail === null ? null : mask.text(runDetail),
                      ...(runId === null ? {} : { runId }),
                      ...(failedStep === undefined ? {} : { failedStep }),
                    };
              if (
                taskRunAt === null ||
                (taskRunStatus !== "succeeded" && taskRunStatus !== "failed")
              )
                return run;
              const isItsOwn = run !== null && run.startedAt >= taskRunAt;
              // Its run ends once the prompt is sent; the task knows how the bot's turn went, and
              // what ran before an automation held it.
              if (isItsOwn && (run.status !== "completed" || taskRunStatus === "succeeded")) {
                return run;
              }
              return {
                status:
                  taskRunStatus === "succeeded" ? "completed" : isItsOwn ? "unfinished" : "stopped",
                startedAt: taskRunAt,
                endedAt: isItsOwn ? run.endedAt : taskRunAt,
                detail: taskRunError === null ? null : mask.text(taskRunError),
                ...(isItsOwn && runId !== null ? { runId } : {}),
              };
            };
            const lastRun = lastRunOf();
            return {
              ...row,
              enabled: row.enabled === 1,
              // Of the trigger it has now: another one's time stays stored until it is looked at.
              nextRunAt:
                row.trigger === "scheduledTask"
                  ? taskNextAt
                  : row.trigger === "time" || row.trigger === "interval"
                    ? scheduleNextAt
                    : null,
              lastRun,
              // A run that is not over, or stopped on a step, comes before a time nothing ran.
              ...(taskMissed === 1 &&
              row.trigger === "scheduledTask" &&
              (lastRun === null ||
                ["completed", "cancelled", "unfinished"].includes(lastRun.status))
                ? { missedWhileOff: true }
                : {}),
              ...(taskId === null ? {} : { task: taskId }),
              ...(spaceId === null ? {} : { spaceId }),
              ...(callsWaiting === 0 ? {} : { waitingCalls: callsWaiting }),
              ...(watches && row.enabled === 1 ? { watching: watching === 1 } : {}),
              ...(problem === null ? {} : { problem }),
              ...(heldFull === 1 ? { heldFull: true } : {}),
              ...(pausedByPerson === 1 && row.heldStarts > 0 ? { pausedByPerson: true } : {}),
              ...(pausedTogether === 1 ? { pausedTogether: true } : {}),
              ...(triggerService === null ? {} : { triggerService }),
              ...(stepServices.length === 0 ? {} : { stepServices }),
            };
          },
        ),
      };
    }).pipe(Effect.withSpan("Automations.list")),

    held: Effect.gen(function* () {
      const active = yield* sql`
        SELECT
          a.automation_id AS "id",
          a.name,
          (
            SELECT COUNT(*) FROM automation_held_starts h WHERE h.automation_id = a.automation_id
          ) AS "waiting"
        FROM automations a
        WHERE a.enabled = 1 AND a.published_version IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM automation_tasks t WHERE t.automation_id = a.automation_id
          )
        ORDER BY a.name, a.automation_id
      `.pipe(Effect.flatMap(decodeHeldActive));
      const runs = yield* sql`
        SELECT r.status = 'paused' AS "paused", COUNT(*) AS "count" FROM workflow_runs r
        WHERE r.ended_at IS NULL
          AND substr(r.workflow, 1, ${AUTOMATION_PREFIX.length}) = ${AUTOMATION_PREFIX}
          AND NOT EXISTS (
            SELECT 1 FROM automation_tasks t WHERE r.workflow = ${AUTOMATION_PREFIX} || t.automation_id
          )
        GROUP BY r.status = 'paused'
      `.pipe(Effect.flatMap(decodeHeldRuns));
      // `begun` as `runsNotBegun` in AutomationRuns has it: those are what a pause stops.
      const [pausing] = yield* sql`
        SELECT
          (SELECT COUNT(*) FROM automations WHERE enabled = 1) AS "active",
          COUNT(*) FILTER (WHERE begun AND status != 'paused') AS "underWay",
          COUNT(*) FILTER (WHERE NOT begun) + (
            SELECT COUNT(*) FROM scheduled_task_webhook_pending p
            JOIN automation_tasks t ON t.task_id = p.task_id
            JOIN automations a ON a.automation_id = t.automation_id
            WHERE a.enabled = 1 AND ${isCallNotBegun(sql)}
          ) AS "waiting"
        FROM (
          SELECT r.status, EXISTS (
            SELECT 1 FROM workflow_steps s WHERE s.run_id = r.run_id AND s.kind != 'queue'
          ) OR EXISTS (
            SELECT 1 FROM automation_released_starts k
            WHERE r.workflow = ${AUTOMATION_PREFIX} || k.automation_id
              AND k.start_key = r.idempotency_key
          ) AS begun
          FROM workflow_runs r
          WHERE r.ended_at IS NULL
            AND substr(r.workflow, 1, ${AUTOMATION_PREFIX.length}) = ${AUTOMATION_PREFIX}
        )
      `.pipe(Effect.flatMap(decodePausing));
      const runsOf = (paused: number) => runs.find((each) => each.paused === paused)?.count ?? 0;
      return {
        active: active.map(({ id, name }) => ({ id, name })),
        unfinishedRuns: runsOf(0),
        pausedRuns: runsOf(1),
        waitingStarts: active.reduce((sum, { waiting }) => sum + waiting, 0),
        pausing,
      };
    }).pipe(Effect.mapError(readFailed), Effect.withSpan("Automations.held")),

    names: Effect.fn("Automations.names")(function* (input) {
      yield* enabled;
      if (Option.isNone(forge)) return { states: null, labels: null };
      // Each given a moment: a list that does not come leaves the setting to be typed.
      const named = (read: Effect.Effect<ReadonlyArray<string> | null, WorkflowForgeError>) =>
        read.pipe(
          Effect.timeoutOption("3 seconds"),
          Effect.map((found) => Option.getOrNull(found) ?? null),
          Effect.orElseSucceed(() => null),
        );
      const [states, labels] = yield* Effect.all(
        [
          named(forge.value.issues.stateNames(input.project)),
          named(forge.value.issues.labelNames(input.project)),
        ],
        { concurrency: 2 },
      );
      return { states, labels };
    }),

    find: Effect.fn("Automations.find")(function* (input) {
      yield* enabled;
      return yield* read(input.id);
    }),

    findPublished: Effect.fn("Automations.findPublished")(function* (input) {
      yield* enabled;
      return yield* Effect.flatMap(rowOf(input.id), toPublished);
    }),

    get: Effect.fn("Automations.get")(function* (input) {
      yield* enabled;
      const automation = yield* read(input.id);
      if (Option.isNone(forge)) return automation;
      const graph = automation.draft.graph;
      const named = new Set(
        [
          graph.trigger !== null && "project" in graph.trigger ? graph.trigger.project : undefined,
          ...graph.steps.map((step) => ("project" in step ? step.project : undefined)),
        ].flatMap((project) => (typeof project === "string" && project !== "" ? [project] : [])),
      );
      // Every project's, so the editor offers each connected service; and those the draft names.
      const services: Record<
        string,
        { readonly issues: string | null; readonly pullRequests: string | null }
      > = { ...(yield* forge.value.issues.allServices.pipe(Effect.orElseSucceed(() => ({})))) };
      // Those the list left out, side by side and each given a moment, as the list's own.
      const missing = [...named].filter((project) => !(project in services));
      const found = yield* Effect.forEach(
        missing,
        (project) =>
          forge.value.issues.servicesOf(project).pipe(
            Effect.timeoutOption("2 seconds"),
            Effect.map((each) => [project, Option.getOrNull(each)] as const),
            Effect.orElseSucceed(() => [project, null] as const),
          ),
        { concurrency: 8 },
      );
      for (const [project, each] of found) {
        if (each !== null) services[project] = each;
      }
      return { ...automation, services };
    }),

    create: Effect.fn("Automations.create")(function* (input) {
      yield* enabled;
      const id = AutomationId.make(yield* random.uuidV4());
      yield* insert(
        id,
        input.name,
        input.graph ?? EMPTY_AUTOMATION_GRAPH,
        sql`${input.spaceId ?? null}`,
      );
      yield* touched;
      return yield* read(id);
    }),

    adopt: Effect.fn("Automations.adopt")(({ id, name, graph, botId }) =>
      insert(id, name, graph, sql`(SELECT space_id FROM space_bots WHERE bot_id = ${botId})`),
    ),

    updateDraft: Effect.fn("Automations.updateDraft")(function* (input) {
      yield* enabled;
      if (input.graph !== undefined) yield* checked(input.graph, false);
      const isTask = yield* transaction(
        Effect.gen(function* () {
          const row = yield* rowOf(input.id);
          const json =
            input.graph === undefined ? undefined : yield* storable(input.graph, row.draft);
          // A name alone is not what runs: it neither waits for nor moves the draft's revision,
          // so renaming in one window never makes another one's next save a conflict.
          if (json !== undefined && row.revision !== input.revision) {
            return yield* new AutomationConflictError({ what: "draft" });
          }
          const now = yield* nowIso;
          // Only what is given: `row` shows a damaged column as another, which must not replace it.
          yield* sql`
            UPDATE automations SET
              ${input.name === undefined ? sql`` : sql`name = ${input.name},`}
              ${
                json === undefined
                  ? sql``
                  : sql`draft_json = ${json}, draft_revision = ${row.revision + 1},
                      draft_updated_at = ${now},`
              }
              updated_at = ${now}
            WHERE automation_id = ${input.id}
          `;
          return yield* taskOf(input.id, tasks.mirror(input.id));
        }),
      );
      yield* touched;
      if (isTask) yield* taskTouched;
      return yield* readChanged(input.id);
    }),

    restartDraft: Effect.fn("Automations.restartDraft")(function* (input) {
      yield* enabled;
      const isReplaced = yield* transaction(
        Effect.gen(function* () {
          const row = yield* rowOf(input.id);
          // Replaced from another window, or read by a newer server: what it holds is kept.
          if (Option.isSome(readGraph(row.draft))) return false;
          if (row.published === null || Option.isNone(readGraph(row.published))) return false;
          const now = yield* nowIso;
          yield* sql`
            UPDATE automations SET
              draft_json = ${row.published},
              draft_revision = draft_revision + 1,
              draft_updated_at = ${now},
              updated_at = ${now}
            WHERE automation_id = ${input.id}
          `;
          return true;
        }),
      );
      if (isReplaced) yield* touched;
      return yield* read(input.id);
    }),

    publish: Effect.fn("Automations.publish")(function* (input, alongside, first) {
      yield* enabled;
      const isTask = yield* transaction(
        Effect.gen(function* () {
          if (first !== undefined) yield* first;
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
          if (alongside !== undefined) yield* alongside(graph);
          const before = row.published === null ? null : Option.getOrNull(readGraph(row.published));
          // Its time was that of another trigger: the next look counts from now, as it does for one
          // turned on again, and until then a list shows none.
          if (before !== null && !isSameTrigger(before.trigger, graph.trigger)) {
            yield* sql`DELETE FROM automation_schedules WHERE automation_id = ${input.id}`;
          }
          return yield* taskOf(
            input.id,
            tasks.settled(input.id, yield* localNow, { published: graph, before }),
          );
        }),
      );
      yield* announce;
      yield* touched;
      if (isTask) yield* taskTouched;
      return yield* read(input.id);
    }),

    setEnabled: Effect.fn("Automations.setEnabled")(function* (input, pausedBy) {
      yield* enabled;
      const row = yield* rowOf(input.id);
      if (input.enabled && row.publishedVersion === null) {
        return yield* new AutomationNotPublishedError({ id: input.id });
      }
      const isTask = yield* transaction(turn(input, pausedBy));
      yield* touched;
      if (isTask) yield* taskTouched;
      // What starts a run is decided before it starts: the engine runs the same versions.
      return yield* readChanged(input.id);
    }),

    pauseAll: Effect.gen(function* () {
      yield* enabled;
      const { ids, isTask } = yield* transaction(
        Effect.gen(function* () {
          const on = yield* sql<{ readonly id: AutomationId }>`
            SELECT automation_id AS "id" FROM automations WHERE enabled = 1
          `;
          const turned = yield* Effect.forEach(on, ({ id }) =>
            Effect.andThen(tasks.refuseCalls(id), turn({ id, enabled: false }, TOGETHER)),
          );
          // What a bot had paused is now the person's to turn on, as all the rest.
          yield* sql`
            UPDATE automations SET paused_by = NULL
            WHERE enabled = 0 AND substr(paused_by, 1, 4) = 'bot:'
          `;
          return { ids: on.map(({ id }) => id), isTask: turned.includes(true) };
        }),
      );
      if (ids.length > 0) yield* touched;
      if (isTask) yield* taskTouched;
      return ids;
    }).pipe(Effect.withSpan("Automations.pauseAll")),

    pausedTogether: togetherNow.pipe(Effect.mapError(readFailed)),

    resumeTogether: Effect.fn("Automations.resumeTogether")(function* (ids, others) {
      yield* enabled;
      const isTask = yield* transaction(
        Effect.gen(function* () {
          // Read again: one a person turned on meanwhile, or paused since, is theirs.
          const still = new Set((yield* togetherNow).map(({ id }) => id));
          const turned = yield* Effect.forEach(
            ids.filter((id) => still.has(id)),
            (id) => turn({ id, enabled: true }),
          );
          if (others.length > 0) {
            yield* sql`
              UPDATE automations SET paused_by = NULL
              WHERE enabled = 0 AND paused_by = ${TOGETHER} AND automation_id IN ${sql.in(others)}
            `;
          }
          return turned.includes(true);
        }),
      );
      yield* touched;
      if (isTask) yield* taskTouched;
    }),

    delete: Effect.fn("Automations.delete")(function* (input) {
      yield* enabled;
      const row = yield* transaction(
        Effect.gen(function* () {
          const found = yield* rowOf(input.id);
          // What an outage says, or was put away of it, stays with another that waits on it.
          yield* sql`
            UPDATE automation_inbox SET automation_id = heir.id
            FROM (
              SELECT f.automation_id AS id, 'watch:' || f.account AS run_id
              FROM automation_failures f WHERE f.automation_id != ${input.id}
              ORDER BY f.failing_since
            ) AS heir
            WHERE automation_inbox.automation_id = ${input.id}
              AND automation_inbox.kind = 'failure' AND automation_inbox.run_id = heir.run_id
          `;
          const isTask = yield* taskOf(input.id, tasks.forget(input.id));
          yield* sql`DELETE FROM automation_versions WHERE automation_id = ${input.id}`;
          yield* sql`DELETE FROM automations WHERE automation_id = ${input.id}`;
          return { ...found, isTask };
        }),
      );
      yield* touched;
      if (row.isTask) yield* taskTouched;
      // Only a published one is among what the engine runs.
      if (row.publishedVersion !== null) yield* announce;
    }),

    runnable: sql<{
      readonly id: AutomationId;
      readonly version: number;
      readonly isTask: number;
    }>`
      SELECT
        a.automation_id AS "id",
        a.name,
        v.version,
        v.graph_json AS "graph",
        v.version = a.published_version AS "latest",
        a.enabled,
        EXISTS (
          SELECT 1 FROM automation_tasks t WHERE t.automation_id = a.automation_id
        ) AS "isTask"
      FROM automations a
      JOIN automation_versions v ON v.automation_id = a.automation_id
      WHERE v.version = a.published_version
        OR EXISTS (
          SELECT 1 FROM workflow_runs r
          WHERE r.workflow = 'automation:' || a.automation_id
            AND r.version = v.version
            AND r.ended_at IS NULL
        )
      ORDER BY a.automation_id, v.version
    `.pipe(
      Effect.mapError(readFailed),
      Effect.flatMap(
        Effect.forEach((row) =>
          decodeRunnable(row).pipe(
            Effect.map((read) => ({
              ...read,
              latest: read.latest === 1,
              enabled: read.enabled === 1,
              isTask: read.isTask === 1,
            })),
            // One that cannot be read must not take the others down, and its runs still need it.
            Effect.orElseSucceed(() => ({
              id: AutomationId.make(row.id),
              version: row.version,
              isTask: row.isTask === 1,
            })),
          ),
        ),
      ),
      Effect.withSpan("Automations.runnable"),
    ),

    startingOn: Effect.fn("Automations.startingOn")((triggers: ReadonlyArray<string>) =>
      Effect.map(newestWhere(sql`a.enabled = 1`, "skip"), startedBy(triggers)),
    ),

    watching: Effect.fn("Automations.watching")((triggers: ReadonlyArray<string>) =>
      Effect.map(
        newestWhere(sql`(a.enabled = 1 OR a.paused_by = 'starts')`, "skip"),
        startedBy(triggers),
      ),
    ),

    newest: Effect.fn("Automations.newest")((id: AutomationId) =>
      Effect.map(newestWhere(sql`a.automation_id = ${id}`, "fail"), ([version]) => version),
    ),

    version: Effect.fn("Automations.version")((id: AutomationId, version: number) =>
      Effect.suspend(() => {
        const read = decodedVersions.get(`${id}@${version}`);
        return read === undefined
          ? Effect.map(versionText(id, version), (text) => graphOf(id, version, text))
          : Effect.succeed(read);
      }),
    ),

    triggerOf: Effect.fn("Automations.triggerOf")((id: AutomationId, version: number) =>
      Effect.map(versionText(id, version), (text) =>
        text === null ? Option.none() : triggerIn(text),
      ),
    ),

    subscribeChanges: Effect.map(PubSub.subscribe(changed), Stream.fromSubscription),
    // Subscribed before the first, so a change while it is read is not missed.
    touches: Stream.unwrap(
      Effect.map(PubSub.subscribe(touches), (subscription) =>
        Stream.concat(Stream.make(undefined), Stream.fromSubscription(subscription)),
      ),
    ),
    touched,
    tasks: { ...tasks, reconcile, starting },
    taskChanges: Stream.fromPubSub(taskTouches),
    taskTouched,
  });
});

export const layer = Layer.effect(Automations, make);
