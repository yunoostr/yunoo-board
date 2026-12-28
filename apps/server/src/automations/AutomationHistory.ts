// What an automation did: its runs and the starts that did not happen, latest first, a page at a
// time, and the version each run was made of. All of it is data; the app writes the sentences.
import {
  AutomationEventAbout,
  AutomationGraph,
  type AutomationHistoryEntry,
  type AutomationHistoryInput,
  type AutomationHistoryResult,
  type AutomationRunDid,
  AutomationRunError,
  type AutomationRunGetInput,
  AutomationRunInput,
  type AutomationRunSource,
  AutomationStorageError,
  type AutomationTryItem,
  WorkflowIssueAddress,
  WorkflowPullRequestAddress,
  WorkflowReferenceKind,
  WorkflowStepFailure,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as Automations from "./Automations.ts";
import { CALL_EVENTS, EVENTS_KEPT, PAUSED_BEFORE_START } from "./AutomationRuns.ts";
import { FIX, fixedStepOf, FixNote } from "./AutomationInbox.ts";
import { itemOf } from "./automationValues.ts";
import { withFix } from "./automationWorkflow.ts";

type HistoryError = Automations.AutomationError;

export class AutomationHistory extends Context.Service<
  AutomationHistory,
  {
    readonly page: (
      input: AutomationHistoryInput,
    ) => Effect.Effect<AutomationHistoryResult, HistoryError>;
    readonly run: (
      input: AutomationRunGetInput,
    ) => Effect.Effect<AutomationRunSource, HistoryError | AutomationRunError>;
  }
>()("yunoo/automations/AutomationHistory") {}

const PAGE = 20;

const Fired = Schema.Record(Schema.String, Schema.Json);
const isRunInput = Schema.is(AutomationRunInput);
const isFired = Schema.is(Fired);
const firedOf = (input: Schema.Json | null) =>
  isRunInput(input) ? input.trigger : isFired(input) ? input : null;

const RunRow = Schema.Struct({
  runId: Schema.String,
  version: Schema.Number,
  status: Schema.String,
  detail: Schema.NullOr(Schema.String),
  input: Schema.NullOr(Schema.fromJsonString(Schema.Json)),
  startedAt: Schema.String,
  endedAt: Schema.NullOr(Schema.String),
});
const decodeRuns = Schema.decodeUnknownEffect(Schema.Array(RunRow));
const EventRow = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  reason: Schema.String,
  about: Schema.NullOr(Schema.fromJsonString(AutomationEventAbout)),
  firstAt: Schema.String,
  lastAt: Schema.String,
  count: Schema.Number,
});
const decodeEvents = Schema.decodeUnknownEffect(Schema.Array(EventRow));
const StepRow = Schema.Struct({
  runId: Schema.String,
  name: Schema.String,
  status: Schema.String,
  attempts: Schema.Number,
  detail: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Schema.fromJsonString(WorkflowStepFailure)),
  /** It had nothing to write, so it wrote nothing. */
  empty: Schema.Number,
  saidDone: Schema.Number,
});
const decodeSteps = Schema.decodeUnknownEffect(Schema.Array(StepRow));
const TouchedRow = Schema.Struct({
  runId: Schema.String,
  kind: Schema.String,
  address: Schema.fromJsonString(Schema.Json),
  title: Schema.String,
  url: Schema.String,
  steps: Schema.fromJsonString(Schema.Array(Schema.String)),
});
const decodeTouched = Schema.decodeUnknownEffect(Schema.Array(TouchedRow));
const FixRow = Schema.Struct({ runId: Schema.String, name: Schema.String, note: FixNote });
const decodeFixes = Schema.decodeUnknownEffect(Schema.Array(FixRow));
const RunSourceRow = Schema.Struct({
  version: Schema.Number,
  graph: Schema.String,
  input: Schema.NullOr(Schema.fromJsonString(Schema.Json)),
  status: Schema.String,
  detail: Schema.NullOr(Schema.String),
});
const decodeSource = Schema.decodeUnknownEffect(Schema.Array(RunSourceRow));
const decodeGraph = Schema.decodeEffect(Schema.fromJsonString(AutomationGraph));

const asIssueAddress = Schema.decodeUnknownOption(WorkflowIssueAddress);
const asPullRequestAddress = Schema.decodeUnknownOption(WorkflowPullRequestAddress);

/** An issue or a pull request a step touched, as people name it. */
const touchedItem = (row: typeof TouchedRow.Type): AutomationTryItem | null => {
  const name =
    row.kind === WorkflowReferenceKind.issue
      ? Option.map(asIssueAddress(row.address), ({ scope, key }) =>
          /^\d+$/.test(key) ? `${scope}#${key}` : key,
        )
      : row.kind === WorkflowReferenceKind.pullRequest
        ? Option.map(
            asPullRequestAddress(row.address),
            ({ repository, number }) => `${repository}#${number}`,
          )
        : Option.none();
  return Option.isNone(name) ? null : { name: name.value, title: row.title, url: row.url };
};

const pausedFirst = (
  mask: KnownSecrets.Mask,
  run: { readonly status: string; readonly detail: string | null },
) =>
  run.status === "cancelled" && run.detail === mask.text(PAUSED_BEFORE_START)
    ? { pausedBeforeStart: true as const }
    : {};

/** A place of the history, as `automationHistoryPlace` writes it. */
const placeOf = (place: string | undefined) => {
  const cut = place?.indexOf(" ") ?? -1;
  return place === undefined || cut < 0
    ? null
    : { at: place.slice(0, cut), key: place.slice(cut + 1) };
};

/** The step of the graph an engine's step belongs to: `ask/open` is a part of `ask`. */
const graphStepOf = (name: string) => name.split("/", 1)[0] ?? name;

const readFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "read", cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const automations = yield* Automations.Automations;
  const workflows = yield* Workflows.Workflows;
  const secrets = yield* KnownSecrets.mask;

  /** What a person corrected in these runs, by step. */
  const fixesOf = Effect.fnUntraced(function* (runs: ReadonlyArray<string>) {
    const rows = yield* sql`
      SELECT run_id AS "runId", step AS "name", body AS "note" FROM automation_intents
      WHERE run_id IN ${sql.in(runs)} AND kind = ${FIX}
    `.pipe(Effect.flatMap(decodeFixes), Effect.mapError(readFailed));
    return rows.map(({ runId, name, note }) => ({
      runId,
      step: fixedStepOf(name),
      values: note.values,
    }));
  });

  /** The steps `runs` finished, grouped by kind, and the one each is on or stopped on. */
  const toldRuns = Effect.fn("AutomationHistory.toldRuns")(function* (
    id: AutomationHistoryInput["id"],
    runs: ReadonlyArray<typeof RunRow.Type>,
  ) {
    if (runs.length === 0) return [];
    const mask = yield* secrets;
    const ids = runs.map((run) => run.runId);
    const steps = yield* sql`
      SELECT run_id AS "runId", name, status, attempts, detail, failure_json AS "failure",
        COALESCE(json_extract(result_json, '$.empty') = 1, 0) AS "empty",
        COALESCE(json_extract(result_json, '$.isSaidDone') = 1, 0) AS "saidDone"
      FROM workflow_steps WHERE run_id IN ${sql.in(ids)} ORDER BY started_at, rowid
    `.pipe(Effect.flatMap(decodeSteps), Effect.mapError(readFailed));
    const touched = yield* sql`
      SELECT run_id AS "runId", kind, address_json AS "address", title, url, steps_json AS "steps"
      FROM workflow_run_references
      WHERE run_id IN ${sql.in(ids)} AND url IS NOT NULL
        AND kind IN ${sql.in([WorkflowReferenceKind.issue, WorkflowReferenceKind.pullRequest])}
    `.pipe(Effect.flatMap(decodeTouched), Effect.mapError(readFailed));
    // A run of a version that cannot be read is still a line, which says less.
    const graphs = new Map<number, AutomationGraph>();
    for (const version of new Set(runs.map((run) => run.version))) {
      const graph = yield* automations.version(id, version);
      if (Option.isSome(graph)) graphs.set(version, graph.value);
    }
    const fixes = yield* fixesOf(ids);

    return yield* Effect.forEach(runs, (run) =>
      Effect.gen(function* () {
        const graph = graphs.get(run.version);
        const own = steps.filter((step) => step.runId === run.runId);
        const did: Array<AutomationRunDid> = [];
        for (const { name, status, empty, saidDone } of own) {
          const step = graph?.steps.find((each) => each.id === name);
          if (step === undefined || status !== "completed") continue;
          const type = step.type === "unsupported" ? step.original.type : step.type;
          const action =
            step.type === "issue" || step.type === "pullRequest" ? step.action : undefined;
          if (action !== undefined && empty === 1) continue;
          const fix = fixes.find((each) => each.runId === run.runId && each.step === name)?.values;
          const set =
            step.type !== "issue"
              ? undefined
              : action === "setState"
                ? (fix?.state ?? step.state)
                : action === "setPriority"
                  ? (fix?.priority ?? step.priority)
                  : undefined;
          const to = set === undefined ? undefined : mask.text(set);
          const bot =
            step.type === "bot" && step.bot !== undefined ? mask.text(step.bot) : undefined;
          const seen = touched.filter((row) => row.runId === run.runId && row.steps.includes(name));
          // Corrected, a step may have read the item it was about first.
          const on = seen.find((row) => row.url === fix?.item) ?? seen[0];
          const touchedOne = on === undefined ? null : touchedItem(on);
          const item = touchedOne === null ? null : KnownSecrets.maskedItem(mask, touchedOne);
          const at = did.findIndex(
            (each) =>
              each.type === type &&
              each.action === action &&
              (each.isSaidDone === true) === (saidDone === 1) &&
              (each.isFixed === true) === (fix !== undefined),
          );
          const before = did[at];
          if (before === undefined) {
            did.push({
              step: name,
              type,
              ...(action === undefined ? {} : { action }),
              count: 1,
              ...(item === null ? {} : { item }),
              ...(to === undefined ? {} : { to }),
              ...(bot === undefined ? {} : { bot }),
              ...(saidDone === 1 ? { isSaidDone: true } : {}),
              ...(fix === undefined ? {} : { isFixed: true }),
            });
            continue;
          }
          const { item: first, to: firstTo, bot: firstBot, ...rest } = before;
          did[at] = {
            ...rest,
            count: before.count + 1,
            ...(first !== undefined && first.url === item?.url ? { item: first } : {}),
            ...(firstTo !== undefined && firstTo === to ? { to: firstTo } : {}),
            ...(firstBot !== undefined && firstBot === bot ? { bot: firstBot } : {}),
          };
        }
        const failed =
          run.status === "paused" ? own.findLast((step) => step.status === "failed") : undefined;
        const current = own.findLast((step) => step.status === "running");
        const currentStep = graph?.steps.find(
          (each) => current !== undefined && each.id === graphStepOf(current.name),
        );
        const going = run.endedAt === null && run.status !== "paused";
        const fired = firedOf(run.input);
        const item = fired === null ? null : itemOf(fired);
        const resumesAt =
          run.status === "paused"
            ? yield* workflows.get(run.runId).pipe(
                Effect.map((detail) => detail.run.resumesAt),
                // Ended or gone since the page was read.
                Effect.orElseSucceed(() => null),
              )
            : null;
        const failure = failed?.failure ?? null;
        return {
          kind: "run",
          runId: run.runId,
          version: run.version,
          status: run.status,
          startedAt: run.startedAt,
          endedAt: run.endedAt,
          ...pausedFirst(mask, run),
          resumesAt,
          ...(item === null ? {} : { item: KnownSecrets.maskedItem(mask, item) }),
          did,
          ...(going && current !== undefined ? { at: graphStepOf(current.name) } : {}),
          ...(going && currentStep !== undefined ? { atType: currentStep.type } : {}),
          ...(failed === undefined
            ? {}
            : {
                failed: {
                  step: graphStepOf(failed.name),
                  tries: Math.max(1, failed.attempts),
                  ...(failure === null
                    ? {}
                    : { failure: KnownSecrets.maskedFailure(mask, failure) }),
                },
              }),
          detail: run.detail === null ? null : mask.text(run.detail),
        } satisfies AutomationHistoryEntry;
      }),
    );
  });

  const page = Effect.fn("AutomationHistory.page")(function* (input: AutomationHistoryInput) {
    yield* automations.findPublished(input);
    const limit = input.limit ?? PAGE;
    const from = placeOf(input.before);
    const until = placeOf(input.until);
    const name = Automations.workflowName(input.id);
    // The run a pause stopped first has its own line: the event told with it is not a second one.
    // One more than asked of each, so a page knows whether another follows.
    const runs = yield* sql`
      SELECT run_id AS "runId", version, status, detail, input_json AS "input",
        started_at AS "startedAt", ended_at AS "endedAt"
      FROM workflow_runs
      WHERE workflow = ${name}
        ${from === null ? sql`` : sql`AND started_at <= ${from.at} AND (started_at < ${from.at} OR 'run:' || run_id < ${from.key})`}
        ${until === null ? sql`` : sql`AND started_at >= ${until.at} AND (started_at > ${until.at} OR 'run:' || run_id >= ${until.key})`}
      ORDER BY started_at DESC, run_id DESC LIMIT ${limit + 1}
    `.pipe(Effect.flatMap(decodeRuns), Effect.mapError(readFailed));
    const events = yield* sql`
      SELECT CAST(event_id AS TEXT) AS "id", kind, reason, about_json AS "about",
        first_at AS "firstAt", last_at AS "lastAt", count
      FROM automation_events
      WHERE automation_id = ${input.id}
        AND json_extract(about_json, '$.code') IS NOT 'pausedBeforeStart'
        ${from === null ? sql`` : sql`AND last_at <= ${from.at} AND (last_at < ${from.at} OR 'event:' || event_id < ${from.key})`}
        ${until === null ? sql`` : sql`AND last_at >= ${until.at} AND (last_at > ${until.at} OR 'event:' || event_id >= ${until.key})`}
      ORDER BY last_at DESC, 'event:' || event_id DESC LIMIT ${limit + 1}
    `.pipe(Effect.flatMap(decodeEvents), Effect.mapError(readFailed));
    const mask = yield* secrets;
    const lines = [
      ...runs.map((run) => ({ at: run.startedAt, key: `run:${run.runId}`, run, event: undefined })),
      ...events.map((event) => ({
        at: event.lastAt,
        key: `event:${event.id}`,
        run: undefined,
        event,
      })),
    ].toSorted((a, b) => (a.at === b.at ? (a.key < b.key ? 1 : -1) : a.at < b.at ? 1 : -1));
    // Half of a page that is full, so the next starts do not cut it again one by one.
    const shown = lines.slice(
      0,
      until !== null && lines.length > limit ? Math.ceil(limit / 2) : limit,
    );
    const told = new Map(
      (yield* toldRuns(
        input.id,
        shown.flatMap(({ run }) => (run === undefined ? [] : [run])),
      )).map((run) => [run.runId, run]),
    );
    const last = shown.at(-1);
    const [kept] = yield* sql<{ readonly calls: number; readonly others: number }>`
      SELECT COALESCE(SUM(kind IN ${sql.in(CALL_EVENTS)}), 0) AS calls,
        COALESCE(SUM(kind NOT IN ${sql.in(CALL_EVENTS)}), 0) AS others
      FROM automation_events WHERE automation_id = ${input.id}
    `.pipe(Effect.mapError(readFailed));
    return {
      entries: shown.flatMap(({ run, event }): ReadonlyArray<AutomationHistoryEntry> => {
        if (run !== undefined) {
          const line = told.get(run.runId);
          return line === undefined ? [] : [line];
        }
        const { id, about, ...rest } = event;
        return [
          {
            kind: "event",
            id,
            event: {
              ...rest,
              reason: mask.text(rest.reason),
              ...(about === null ? {} : { about: KnownSecrets.maskedAbout(mask, about) }),
            },
          },
        ];
      }),
      next: lines.length > shown.length && last !== undefined ? `${last.at} ${last.key}` : null,
      ...(Math.max(kept?.calls ?? 0, kept?.others ?? 0) >= EVENTS_KEPT
        ? { eventsKept: EVENTS_KEPT }
        : {}),
    } satisfies AutomationHistoryResult;
  });

  const run = Effect.fn("AutomationHistory.run")(function* (input: AutomationRunGetInput) {
    const { publishedVersion } = yield* automations.findPublished({ id: input.id });
    const [row] = yield* sql`
      SELECT runs.version, versions.graph_json AS "graph", runs.input_json AS "input",
        runs.status, runs.detail
      FROM workflow_runs AS runs JOIN automation_versions AS versions
        ON versions.automation_id = ${input.id} AND versions.version = runs.version
      WHERE runs.run_id = ${input.runId}
        AND runs.workflow = ${Automations.workflowName(input.id)}
    `.pipe(Effect.flatMap(decodeSource), Effect.mapError(readFailed));
    if (row === undefined) {
      return yield* new AutomationRunError({ problem: "This run is no longer kept." });
    }
    const graph = yield* decodeGraph(row.graph).pipe(
      Effect.mapError(
        (cause) => new AutomationStorageError({ operation: "read", cause, unreadable: true }),
      ),
    );
    const mask = yield* secrets;
    const fixes = yield* fixesOf([input.runId]);
    const fired = firedOf(row.input);
    const item = fired === null ? null : itemOf(fired);
    const steps = graph.steps.map((step) => {
      const fix = fixes.find((each) => each.step === step.id);
      return fix !== undefined && (step.type === "issue" || step.type === "pullRequest")
        ? withFix(step, fix.values)
        : step;
    });
    return {
      version: row.version,
      publishedVersion,
      graph: KnownSecrets.maskedGraph(mask, { ...graph, steps }),
      trigger: fired === null ? null : mask.json(fired),
      ...(item === null ? {} : { item: KnownSecrets.maskedItem(mask, item) }),
      ...pausedFirst(mask, row),
      ...(fixes.length === 0 ? {} : { fixed: fixes.map(({ step }) => step) }),
    } satisfies AutomationRunSource;
  });

  return AutomationHistory.of({ page, run });
});

export const layer = Layer.effect(AutomationHistory, make);
