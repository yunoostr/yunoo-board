// The workflow service on Effect's workflow engine. Loaded only when workflows are enabled: the
// engine's modules are not worth their load time on a server that registers none.
import * as Cause from "effect/Cause";
import {
  ClusterWorkflowEngine,
  EntityAddress,
  EntityId,
  EntityType,
  MessageStorage,
  RunnerHealth,
  RunnerStorage,
  Runners,
  Sharding,
  ShardingConfig,
  Snowflake,
  SqlMessageStorage,
  SqlRunnerStorage,
} from "effect/cluster";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { DurableDeferred, WorkflowEngine } from "effect/workflow";
import {
  DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT,
  type PullRequestListCursors,
  type WorkflowRunProgress,
  type WorkflowRunsUpdate,
  type WorkflowSummary,
  workflowHistoryPlace,
  workflowQuestionKey,
  WorkflowStepFailure,
  WorkflowDoubtError,
} from "@yunoo/contracts";

import { checkOutput, rejectionText } from "../orchestration-v2/runOutput.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  currentFixedTimeSlot,
  isMissedFixedTimeRun,
  nextScheduledRunAt,
} from "../scheduledTasks/Schedule.ts";
import { WITHHELD } from "../scheduledTasks/webhookUrlToken.ts";
import { ServerStop } from "../serverStop.ts";
import * as cutOffRuns from "./cutOffRuns.ts";
import { currentScheduleId } from "./triggers.ts";
import { constantTimeEquals } from "../scheduledTasks/webhookVerification.ts";
import {
  answerStamped,
  choiceMeant,
  END_STEP,
  type DoubtAnswer,
  type EngineWorkflow,
  engineTag,
  engineWorkflow,
  isAtRest,
  parked,
  pauseAt,
  rest,
  type Runner,
  runnerOf,
  waitsForPerson,
  wakeOf,
  type Woke,
  type WorkflowDefinition,
  wholeText,
} from "./workflow.ts";
import { issueReference, noteFor, stepReferences, subjectSet } from "./runReferences.ts";
import { LiveWaits, layerLiveWaits } from "./liveWaits.ts";
import { forStep, KeyValues, layerKeyValues, EngineLink, layerEngineLink } from "./stepServices.ts";
import {
  isOutage,
  isOutageCause,
  layerStorageWaits,
  makeTimeBack,
  StorageHealth,
  StorageWait,
  StorageWaits,
  stored,
  UNSAVED,
} from "./storageWait.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import { answerProblem, settleTurn, TurnEnd, TurnWatch } from "./workflowAgent.ts";
import {
  type Issue,
  isSettled,
  type PullRequest,
  type PullRequestAddress,
  type PullRequestPage,
  type PullRequestWatch,
  pullRequestReferenceOf,
  standingOf,
  unavailable,
  WorkflowForge,
} from "./WorkflowForge.ts";
import {
  ANSWERED_ALREADY,
  QUESTION_CLOSED,
  type AtPause,
  hookId as hookIdOf,
  LiveVersions,
  WorkflowHookBusyError,
  WorkflowInputError,
  MayExist,
  WorkflowAnswerHeldError,
  WorkflowNotRegisteredError,
  WorkflowRunNotFoundError,
  Workflows,
  WorkflowsStoppingError,
} from "./Workflows.ts";
import * as WorkflowStore from "./WorkflowStore.ts";
import { routineSpan, withoutRoutineSpans } from "@yunoo/shared/observability";

const SWEEP_EVERY = Duration.seconds(15);
const STOP_RETRY_EVERY = Duration.seconds(30);
// A remote peer may need time both to answer its probe and to start an MCP session.
const STOP_TIMEOUT = Duration.seconds(30);
const STOP_CONCURRENCY = 4;
const LOOK_EVERY = Duration.minutes(1);
const LOOK_AT_MOST = 100;
const DEFAULT_SIGNAL_TTL = Duration.days(7);
/** The kinds of error that are told by name. Any other may come from a workflow's own code. */
const ERROR_KINDS = new Set([
  "SqlError",
  "PersistenceError",
  "MalformedMessage",
  "SchemaError",
  "SyntaxError",
  "TypeError",
  "RangeError",
]);
const errorKind = (error: unknown) => {
  if (cutOffRuns.isUnregistered(error)) return "its version was unknown";
  const name = Predicate.hasProperty(error, "_tag")
    ? error._tag
    : error instanceof Error
      ? error.name
      : undefined;
  return typeof name === "string" && ERROR_KINDS.has(name) ? name : "other";
};
const RESUME_LOOK_EVERY = Duration.millis(25);
const RESUME_LOOKS = 80;
const decodeFailure = Schema.decodeOption(Schema.fromJsonString(WorkflowStepFailure));
const WATCH_SETTLE = Duration.millis(100);
const HISTORY_PAGE = 20;

/** A place of a workflow's history, as `workflowHistoryPlace` writes it. */
const placeOf = (place: string | undefined) => {
  const cut = place?.indexOf(" run:") ?? -1;
  return place === undefined || cut < 0
    ? null
    : { at: place.slice(0, cut), runId: place.slice(cut + 5) };
};
// What a watcher was last sent, as text to compare against, by run and by question.
interface Sent {
  readonly runs: Map<string, string>;
  readonly questions: Map<string, { runId: string; name: string; text: string }>;
}
const END_TRIES = 5;
// How long a cancelled run's cleanup rests after each failed try before the sweep tries again.
const END_AFTER = ["5 minutes", "20 minutes", "80 minutes", "5 hours"] as const;
// An ended run's engine journal only answers replays that will not come; the run's own rows stay.
const PRUNE_AFTER = Duration.hours(1);
const PRUNE_BATCH = 100;
// Skipped runs deleted per sweep, small enough that the writer lock is never held for long.
const SKIPPED_PRUNE_BATCH = 500;
// Delivery ids that common senders put on a request and keep when they send it again.
const DELIVERY_HEADERS = [
  "x-github-delivery",
  "x-gitea-delivery",
  "linear-delivery",
  "webhook-id",
  "svix-id",
  "idempotency-key",
];
// Anyone who holds a hook's URL can call it.
const HOOK_RUNS_PER_MINUTE = 60;
const CANCEL_WAITS = Duration.seconds(30);
const decodeTurnWatch = Schema.decodeUnknownEffect(Schema.toCodecJson(TurnWatch));
const encodeTurnEnd = Schema.encodeEffect(Schema.toCodecJson(TurnEnd));
// Times of day are the server's own, as they are for scheduled tasks.
const localNow = DateTime.withCurrentZoneLocal(DateTime.nowInCurrentZone);

const isInputError = Schema.is(WorkflowInputError);

/**
 * Whether `given` is the answer a question `kept`: the same choice, for the same reason. What is
 * kept may have its secrets withheld, as may what a client was told and sends back.
 */
const isSameAnswer = (mask: KnownSecrets.Mask, kept: Schema.Json, given: Schema.Json) => {
  if (typeof given !== "object" || given === null || Array.isArray(given)) return false;
  // A step keeps the start of a long one, as text.
  if (typeof kept === "string") {
    const start = kept.slice(0, -1);
    const sent = WorkflowStore.jsonText(mask.json(given)).slice(0, -1);
    return sent.startsWith(start) || start.startsWith(sent);
  }
  if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return false;
  return (["choice", "reason"] as const).every((field) => {
    const [had, has] = [(kept as Schema.JsonObject)[field], (given as Schema.JsonObject)[field]];
    if (typeof had !== "string" || typeof has !== "string") return had === has;
    return had === has || mask.text(had) === has || had === mask.text(has);
  });
};

/**
 * All that follows from the definitions, in one object that `replace` puts another in place of.
 * Nothing else may keep any of it, so it cannot be read while the engine is still being made.
 */
interface Versions {
  /** What can be started, one definition a version. */
  readonly startable: ReadonlyArray<WorkflowDefinition>;
  /** The newest version of each workflow, whose triggers and schedules are the ones that count. */
  readonly newest: ReadonlyMap<string, WorkflowDefinition>;
  /** By engine tag, with those that only have runs: `unknown` and `leaving`. */
  readonly byTag: ReadonlyMap<string, Version>;
  /** Versions that only their runs name: these wait, and nothing else is to see them. */
  readonly unknown: ReadonlySet<string>;
  /** Versions taken away, which their last runs end on. */
  readonly leaving: ReadonlySet<string>;
  /** What each schedule and look for new items is stored under, by `triggerKey`. */
  readonly triggerIds: ReadonlyMap<string, string>;
  readonly hooks: ReadonlyArray<Hook>;
  readonly summaries: ReadonlyArray<WorkflowSummary>;
}
const triggerKey = (definition: WorkflowDefinition, trigger: { readonly id: string }) =>
  `${definition.name}/${trigger.id}`;
interface Version {
  readonly definition: WorkflowDefinition;
  readonly engine: EngineWorkflow;
  readonly run: Runner;
  /** What a run under way compares, to know that it has new code to take. */
  readonly code: WorkflowDefinition;
}
interface Hook {
  readonly hookId: string;
  readonly token: string;
  readonly trigger: Extract<WorkflowDefinition["triggers"][number], { readonly kind: "webhook" }>;
  readonly workflow: string;
  readonly name: string;
  readonly path: string;
}

const make = Effect.fn("WorkflowEngine.make")(function* (
  definitions: ReadonlyArray<WorkflowDefinition>,
  unknownDefinitions: ReadonlyArray<WorkflowDefinition>,
) {
  const store = yield* WorkflowStore.WorkflowStore;
  const keyValues = yield* KeyValues;
  const link = yield* EngineLink;
  const trackers = Option.getOrElse(yield* Effect.serviceOption(WorkflowForge), () => unavailable);
  const messages = yield* Effect.serviceOption(MessageStorage.MessageStorage);
  const sharding = yield* Effect.serviceOption(Sharding.Sharding);
  const cutOff =
    Option.isSome(messages) && Option.isSome(sharding)
      ? Option.some(yield* cutOffRuns.make(store, messages.value, sharding.value))
      : Option.none();
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  // The engine reads its own tables as BigInts. The rest of the server's queries must not.
  const plain =
    <Args extends ReadonlyArray<unknown>, A, E>(call: (...args: Args) => Effect.Effect<A, E>) =>
    (...args: Args) =>
      call(...args).pipe(Effect.provideService(SqlClient.SafeIntegers, false));
  const forge = WorkflowForge.of({
    issues: {
      list: plain(trackers.issues.list),
      sourcePage: plain(trackers.issues.sourcePage),
      listsByCreation: plain(trackers.issues.listsByCreation),
      stateNames: plain(trackers.issues.stateNames),
      labelNames: plain(trackers.issues.labelNames),
      servicesOf: plain(trackers.issues.servicesOf),
      allServices: trackers.issues.allServices.pipe(
        Effect.provideService(SqlClient.SafeIntegers, false),
      ),
      read: plain(trackers.issues.read),
      owns: plain(trackers.issues.owns),
      comment: plain(trackers.issues.comment),
      setState: plain(trackers.issues.setState),
      update: plain(trackers.issues.update),
      create: plain(trackers.issues.create),
    },
    pullRequests: {
      list: plain(trackers.pullRequests.list),
      listPage: plain(trackers.pullRequests.listPage),
      sourcePage: plain(trackers.pullRequests.sourcePage),
      notListingByCreation: plain(trackers.pullRequests.notListingByCreation),
      read: plain(trackers.pullRequests.read),
      owns: plain(trackers.pullRequests.owns),
      comment: plain(trackers.pullRequests.comment),
      comments: plain(trackers.pullRequests.comments),
      label: plain(trackers.pullRequests.label),
      act: plain(trackers.pullRequests.act),
    },
  });
  const scope = yield* Scope.Scope;
  // Forked first, so it closes last: the steps under way end once `stopping` lets go of their
  // writes, all versions at a time.
  const entitiesScope = yield* Scope.fork(scope, "parallel");
  const sql = yield* SqlClient.SqlClient;
  const health = yield* StorageHealth;
  const { through, stopping } = yield* StorageWaits;
  yield* Effect.addFinalizer(() => stopping);
  const stop = yield* ServerStop;
  const waiting = Effect.provideService(StorageWait, through);
  /** Work the sweep does again: during an outage it ends there, without a word each time. */
  const untilStored = <E, R>(work: Effect.Effect<void, E, R>) =>
    Effect.catchCauseIf(work, isOutageCause, () => health.refused);
  const passedOver = new Set<string>();
  /**
   * What the sweep does for one run, or one trigger: what it cannot do ends there, and the others
   * still have their turn. Said once until it can again, as the next sweep meets it too, with the
   * kind of error alone: its text may quote the run.
   */
  const alone = <A, R>(
    work: string,
    id: string,
    effect: Effect.Effect<A, never, R>,
    /** Which wait or place of the run: told apart by it, though a name is not logged. */
    name = "",
  ) => {
    const key = `${work} ${id} ${name}`;
    return effect.pipe(
      Effect.andThen(Effect.sync(() => void passedOver.delete(key))),
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause) && !isOutageCause(cause),
        (cause) => {
          if (passedOver.has(key)) return Effect.void;
          passedOver.add(key);
          const error = errorKind(Cause.squash(cause));
          return Effect.logWarning("A workflow run or trigger could not be looked after", {
            id,
            work,
            error,
          });
        },
      ),
    );
  };
  const agents = yield* WorkflowAgents;
  const stopTurn = plain(agents.interrupt);
  const random = yield* SecureRandom.SecureRandom;
  const secrets = yield* KnownSecrets.mask;
  const digest = yield* Digest.Digest;
  const context = yield* Effect.context<WorkflowEngine.WorkflowEngine>();
  const cluster = yield* WorkflowEngine.WorkflowEngine;
  const registering = yield* Effect.context<
    KeyValues | EngineLink | LiveWaits | StorageWaits | WorkflowAgents | WorkflowStore.WorkflowStore
  >();
  // The engine keeps 64-bit ids, which this SQLite client only reads when asked for BigInts.
  // Callers keep their own span annotations, so a user's start or cancel is not marked routine.
  const withEngine = <A, E>(effect: Effect.Effect<A, E, WorkflowEngine.WorkflowEngine>) =>
    Effect.flatMap(References.TracerSpanAnnotations, (annotations) =>
      effect.pipe(
        Effect.provideService(References.TracerSpanAnnotations, annotations),
        Effect.provideContext(context),
        Effect.provideService(SqlClient.SafeIntegers, true),
      ),
    );
  let current: Versions | undefined;
  const versions = (): Versions => {
    if (current === undefined) {
      throw new Error("What the definitions give is read when it is needed: it changes.");
    }
    return current;
  };
  /** The definition a run is on, and what the engine knows it by. */
  const versionOf = (row: { readonly engine_tag: string }) => versions().byTag.get(row.engine_tag);
  /** One change of the versions, or of what is stored for their triggers, at a time. */
  const changing = yield* Semaphore.make(1);
  /** How many starts are under way on each version, by engine tag. */
  const starting = new Map<string, number>();

  /** When the sweep resumes a paused run; undefined once it has used up its tries. */
  const resumesAt = (row: WorkflowStore.RunSummaryRow) => {
    if (row.status !== "paused" || Number(row.held) === 1) return undefined;
    const rest = versionOf(row)?.definition.resumeAfter[Number(row.pauses) - 1];
    if (rest === undefined) return undefined;
    const due = DateTime.addDuration(DateTime.makeUnsafe(row.updated_at), rest);
    return Number.isNaN(DateTime.toDateUtc(due).getTime()) ? undefined : due;
  };
  /** The runs below another that wait for a person: not those that go on by themselves. */
  const pausedForPerson = Effect.fnUntraced(function* (runId?: string) {
    const mask = yield* secrets;
    return (yield* store.pausedBelow(runId)).flatMap((row) =>
      resumesAt(row) === undefined
        ? [
            {
              above: row.above,
              step: row.below,
              workflow: mask.text(row.workflow),
              runId: row.run_id,
              pausedAt: row.updated_at,
            },
          ]
        : [],
    );
  });
  const toRun = (
    row: WorkflowStore.RunSummaryRow,
    mask: KnownSecrets.Mask,
  ): WorkflowStore.WorkflowRun => {
    const resumes = resumesAt(row);
    return toRunAt(row, resumes === undefined ? null : DateTime.formatIso(resumes), mask);
  };
  const toRuns = (rows: ReadonlyArray<WorkflowStore.RunSummaryRow>) =>
    Effect.map(secrets, (mask) => rows.map((row) => toRun(row, mask)));
  const toRunAt = (
    row: WorkflowStore.RunSummaryRow,
    resumes: string | null,
    mask: KnownSecrets.Mask,
  ): WorkflowStore.WorkflowRun => ({
    runId: row.run_id,
    workflow: row.workflow,
    version: Number(row.version),
    title: mask.text(row.title),
    status: row.status,
    detail: row.detail === null ? null : mask.text(row.detail),
    // Kept as the run gave it, for the run that invoked it: masked for who reads it here.
    result: row.result_json === null ? null : mask.json(WorkflowStore.jsonValue(row.result_json)),
    pauses: Number(row.pauses),
    retired:
      row.ended_at === null &&
      (versionOf(row) === undefined || versions().unknown.has(row.engine_tag)),
    resumesAt: resumes,
    parentRunId: row.parent_run_id,
    parentStep: row.parent_wait,
    // Left out of a run with none: most have none, and every run is in each whole list sent.
    ...(row.tags_json === "[]"
      ? {}
      : { tags: mask.json(WorkflowStore.jsonValue(row.tags_json) as ReadonlyArray<string>) }),
    ...(row.subject_json === null
      ? {}
      : { subject: mask.json(WorkflowStore.subjectOf(row.subject_json)) }),
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
  });
  /** Read with its secrets withheld, a key sent back would name another entry. */
  const withheldKey = new WorkflowInputError({
    problem: `The key has ${WITHHELD} in it, which stands for a secret this server does not show, so it names no entry. Nothing was changed.`,
  });
  /** An error for whoever reads why something was refused: masked, then cut. */
  const shown = (error: unknown) =>
    Effect.map(secrets, (mask) => WorkflowStore.detailCut(mask.text(wholeText(error))));
  const requireRun = Effect.fn("WorkflowEngine.requireRun")(function* (runId: string) {
    const row = yield* store.run(runId);
    if (row === undefined) return yield* new WorkflowRunNotFoundError({ runId });
    return row;
  });
  const send = (wait: WorkflowStore.WaitRow, value: typeof Woke.Type) =>
    withEngine(
      DurableDeferred.succeed(wakeOf(wait.name), {
        token: wait.token as DurableDeferred.Token,
        value,
      }),
    );
  // Runs being resumed now: until the engine has them, the sweep must not take them for paused.
  const resuming = new Set<string>();
  // Runs resumed whose failure the engine has yet to record, as a step beside the failed one still
  // works: the sweep resumes them once it has. A restart before that pauses them again.
  const resumedEarly = new Set<string>();
  // The engine would replay a paused run for the wake and run its failed step again unasked. The
  // claim keeps the value, and the resume sends it.
  const wake = Effect.fnUntraced(function* (wait: WorkflowStore.WaitRow, value: typeof Woke.Type) {
    if (resuming.has(wait.run_id) || (yield* store.run(wait.run_id))?.status === "paused") return;
    // Resumed, but held back until it has its places again: the resume sends the wake.
    if (yield* store.placesReturning(wait.run_id)) return;
    yield* send(wait, value);
  });

  // Agent turns being watched now, by run and wait. The fibers live in the engine's scope, so a
  // reload stops them at once and the next engine picks the turns up from their open waits.
  const watchingTurns = new Set<string>();
  const seeTurn = Effect.fn("WorkflowEngine.seeTurn")(function* (wait: WorkflowStore.WaitRow) {
    const id = `${wait.run_id}/${wait.name}`;
    // Taken before the first yield: the wait's own step and the sweep can both ask at once.
    if (watchingTurns.has(id)) return;
    watchingTurns.add(id);
    const watch = yield* decodeTurnWatch(WorkflowStore.jsonValue(wait.watch_json ?? "null")).pipe(
      Effect.option,
    );
    if (Option.isNone(watch)) {
      watchingTurns.delete(id);
      return;
    }
    const { step, startedAt } = watch.value.agent;
    yield* settleTurn(
      watch.value,
      (asking) => store.runAsking(wait.run_id, step, asking),
      (machine) => store.runAway(wait.run_id, step, machine, startedAt),
      (error) => store.cut(wholeText(error)),
    ).pipe(
      Effect.flatMap(encodeTurnEnd),
      Effect.catch((error) =>
        Effect.flatMap(store.cut(wholeText(error)), (lost) => encodeTurnEnd({ lost })),
      ),
      Effect.flatMap(
        Effect.fnUntraced(function* (end) {
          const woke = { expired: false, value: end as Schema.Json };
          if (yield* store.waitSignalled(wait.run_id, wait.name, woke)) yield* wake(wait, woke);
        }),
      ),
      Effect.provideService(WorkflowAgents, agents),
      Effect.provideContext(stepReferences(store, wait.run_id, watch.value.agent.step)),
      Effect.provideService(SqlClient.SafeIntegers, false),
      waiting,
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.logWarning("A workflow could not see an agent's turn through", cause).pipe(
              Effect.annotateLogs({ wait: id }),
            ),
      ),
      Effect.ensuring(Effect.sync(() => watchingTurns.delete(id))),
      Effect.forkIn(scope),
    );
  });
  const watchTurn = Effect.fn("WorkflowEngine.watchTurn")(function* (runId: string, name: string) {
    const wait = yield* store.waitAt({ runId, wait: name });
    if (wait !== undefined) yield* seeTurn(wait);
  });

  // A start cut off between its row and the engine left a run nothing executes. Executing one
  // the engine has is a no-op.
  const dispatch = (row: WorkflowStore.RunRow) => {
    const engine = versionOf(row)?.engine;
    if (engine === undefined || row.input_json === null) return Effect.void;
    return withEngine(
      engine.execute(
        { idempotencyKey: row.idempotency_key, input: WorkflowStore.jsonValue(row.input_json) },
        { discard: true },
      ),
    );
  };
  const dispatched = new Set<string>();
  const handingOver = new Map<string, Deferred.Deferred<void>>();
  // A cancel waits for a hand-off in flight: its interrupt finds nothing the engine has not got.
  // Checked and marked with no yield between, as `cancelRun` marks and checks.
  // A stopping server hands over nothing: that work would hold up the stop, and the run is
  // stored, so the next start's first sweep hands it over, as after a crash.
  const handOver = Effect.fn("WorkflowEngine.handOver")(function* <E, R>(
    runId: string,
    execute: Effect.Effect<unknown, E, R>,
  ) {
    return yield* Effect.uninterruptibleMask((restore) => {
      if (stop.isAsked() || cancelling.has(runId) || handingOver.has(runId)) {
        return Effect.succeed(false);
      }
      const handedOver = Deferred.makeUnsafe<void>();
      handingOver.set(runId, handedOver);
      return restore(
        Effect.gen(function* () {
          const now = yield* store.run(runId);
          if (now === undefined || now.ended_at !== null) return false;
          yield* execute;
          return true;
        }),
      ).pipe(
        Effect.ensuring(
          Effect.suspend(() => {
            handingOver.delete(runId);
            return Deferred.succeed(handedOver, undefined);
          }),
        ),
      );
    });
  });

  const start: Workflows["Service"]["start"] = Effect.fn("Workflows.start")(
    function* (name, input, options) {
      // Counted with no yield since it was found: until it is over, its version stays.
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          // A parent written against one version of a child must not get another one's payload.
          const found =
            options.version === undefined
              ? versions().newest.get(name)
              : versions().startable.find(
                  (each) => each.name === name && each.version === options.version,
                );
          const version = found && versions().byTag.get(engineTag(found));
          if (version) starting.set(version.engine._tag, countStarts(version) + 1);
          return version;
        }),
        (version) =>
          version === undefined
            ? Effect.fail(
                new WorkflowNotRegisteredError({
                  workflow: name,
                  ...(options.version === undefined ? {} : { version: options.version }),
                }),
              )
            : startOn(version, input, options),
        (version) =>
          Effect.sync(() => {
            if (version === undefined) return;
            const left = countStarts(version) - 1;
            if (left > 0) starting.set(version.engine._tag, left);
            else starting.delete(version.engine._tag);
          }),
      );
    },
  );
  const countStarts = ({ engine }: Version) => starting.get(engine._tag) ?? 0;
  const startOn = Effect.fn("WorkflowEngine.startOn")(function* (
    { definition, engine }: Version,
    input: Parameters<Workflows["Service"]["start"]>[1],
    options: Parameters<Workflows["Service"]["start"]>[2],
  ) {
    const { name } = definition;
    // A key is one run of the workflow: the engine's own id also counts the version, so a
    // start after a new version would otherwise begin the same work again.
    const other = Effect.fnUntraced(function* (earlier: WorkflowStore.RunRow) {
      if (
        options.parent !== undefined &&
        (earlier.parent_run_id !== options.parent.runId ||
          earlier.parent_wait !== options.parent.wait)
      ) {
        return yield* new WorkflowInputError({
          problem: `Run ${earlier.run_id} of ${name} was started by something else under this key, so it cannot be invoked. Give the invoke a key of its own.`,
        });
      }
      if (earlier.ended_at === null) yield* handOver(earlier.run_id, dispatch(earlier));
      return { runId: earlier.run_id };
    });
    const earlier = yield* store.runByKey(name, options.idempotencyKey);
    // An ended run's journal may be pruned, so executing it again would start the work over.
    if (
      earlier !== undefined &&
      (earlier.engine_tag !== engineTag(definition) || earlier.ended_at !== null)
    ) {
      return yield* other(earlier);
    }
    if (definition.parked) {
      if (earlier !== undefined) return yield* other(earlier);
      return yield* new WorkflowNotRegisteredError({
        workflow: name,
        version: definition.version,
      });
    }
    // A pruned run has no row to answer with, and its work must not start again. A live row
    // another start just wrote is not a receipt: it goes on to the holder check below.
    if (earlier === undefined && (yield* store.runPruned(name, options.idempotencyKey))) {
      return yield* new WorkflowInputError({
        problem: `The run of ${name} under this key was skipped and has since been deleted, so it is not started again. Give the start a key of its own.`,
        final: true,
      });
    }
    const payloadCodec = Schema.toCodecJson(definition.payload);
    const encode = Schema.encodeUnknownEffect(payloadCodec);
    const encoded = yield* encode(input).pipe(
      Effect.catch((error) =>
        Effect.flatMap(shown(error), (problem) =>
          Effect.fail(
            new WorkflowInputError({
              problem: `The payload does not fit workflow ${name}: ${problem}`,
              final: true,
            }),
          ),
        ),
      ),
    );
    const payload = { idempotencyKey: options.idempotencyKey, input: encoded as Schema.Json };
    // The row is written first, with who waits for it: the run's own first step writes the same
    // row without that, and whichever write lands first is the one that stays.
    const runId = yield* engine.executionId(payload);
    yield* store.runStarted({
      runId,
      workflow: definition.name,
      version: definition.version,
      engineTag: engineTag(definition),
      idempotencyKey: options.idempotencyKey,
      input: payload.input,
      parent: options.parent,
      from: options.from,
    });
    // The key is unique, so the row holding it is the run, even one another version started.
    const holder = yield* store.runByKey(name, options.idempotencyKey);
    if (holder !== undefined && holder.run_id !== runId) return yield* other(holder);
    if (earlier === undefined && options.subject !== undefined) {
      yield* subjectSet(store, runId, options.subject);
    }
    yield* handOver(runId, withEngine(engine.execute(payload, { discard: true })));
    if (options.parent !== undefined) {
      // The key named a run that someone else started: it would never tell this parent.
      const row = yield* store.run(runId);
      if (row?.parent_run_id !== options.parent.runId || row.parent_wait !== options.parent.wait) {
        return yield* new WorkflowInputError({
          problem: `Run ${runId} of ${name} was started by something else under this key, so it cannot be invoked. Give the invoke a key of its own.`,
        });
      }
    }
    return { runId };
  });

  /** Notes when a trigger is next due, unless it was taken away: put back, it is new again. */
  const triggerSet = (id: string, nextAt: string) =>
    Effect.suspend(() =>
      [...versions().triggerIds.values()].includes(id) ? store.triggerSet(id, nextAt) : Effect.void,
    ).pipe(changing.withPermits(1));
  const unrepresentableSchedules = new Set<string>();
  /** Start what each schedule is due for, once, however long ago that was. */
  const fireSchedules = Effect.gen(function* () {
    const now = yield* localNow;
    for (const definition of versions().newest.values()) {
      // Due still, once the version is back.
      if (definition.parked) continue;
      for (const trigger of definition.triggers) {
        if (trigger.kind !== "schedule") continue;
        const id = versions().triggerIds.get(triggerKey(definition, trigger));
        // Taken away since this look began.
        if (id === undefined) continue;
        yield* alone(
          "start on schedule",
          id,
          Effect.gen(function* () {
            const due = yield* store.triggerNext(id);
            if (due !== undefined) {
              const dueAt = DateTime.makeUnsafe(due);
              if (DateTime.isLessThan(now, dueAt)) return;
              const missed = isMissedFixedTimeRun(trigger.schedule, dueAt, now);
              // A missed daily time does not skip a later one the server is back in time for.
              const slot = missed ? currentFixedTimeSlot(trigger.schedule, now) : dueAt;
              if (slot !== null) {
                const scheduledAt = missed ? DateTime.formatIso(slot) : due;
                // The key is the time it was due, so a crash before the next line starts no second run.
                const started = yield* start(
                  definition.name,
                  { scheduledAt },
                  { idempotencyKey: `trigger:${id}:${scheduledAt}`, from: "own" },
                ).pipe(
                  Effect.as(true),
                  Effect.catch((error) =>
                    Effect.as(
                      Effect.logWarning("A scheduled workflow run did not start", {
                        trigger: id,
                        error,
                      }),
                      false,
                    ),
                  ),
                );
                // Not moved past a time it has not started: the next sweep tries that one again.
                if (!started) return;
              }
            }
            const next = nextScheduledRunAt(trigger.schedule, now);
            if (next === null) return;
            const nextAt = DateTime.toDateUtc(next);
            if (Number.isNaN(nextAt.getTime())) {
              if (!unrepresentableSchedules.has(id)) {
                unrepresentableSchedules.add(id);
                yield* Effect.logWarning("A scheduled workflow's next run time is out of range", {
                  trigger: id,
                });
              }
              return;
            }
            yield* triggerSet(id, nextAt.toISOString());
          }),
        );
      }
    }
  }).pipe(Effect.withSpan("Workflows.fireSchedules"));

  // Trackers and hosts count requests, and nothing here is in that much of a hurry.
  const lookedAt = new Map<string, number>();
  // Said once per engine: the same item is in every look until newer ones push it out.
  const turnedDown = new Set<string>();
  const millisOf = (at: string) =>
    Option.match(DateTime.make(at), { onNone: () => undefined, onSome: DateTime.toEpochMillis });
  const openedPoll = yield* Semaphore.make(1);
  /**
   * Pull request listings put the most recently updated first, so a new one can sit behind any
   * number of older ones updated since. One is never updated before it was created. A page merges
   * repositories each listed on its own, so read on until every repository on the page has a row
   * last updated before the mark, and every one opened since has been read.
   */
  const pullRequestsUpdatedSince = Effect.fnUntraced(function* (
    trigger: { readonly project: string; readonly query?: string | undefined },
    sinceMillis: number,
  ) {
    const read: Array<PullRequest> = [];
    let cursors: PullRequestListCursors | undefined;
    do {
      const page: PullRequestPage = yield* forge.pullRequests.listPage({
        project: trigger.project,
        state: "all",
        limit: LOOK_AT_MOST,
        query: trigger.query,
        cursors,
      });
      read.push(...page.entries);
      const oldestByRepository = new Map<string, number>();
      for (const entry of page.entries) {
        const key = `${entry.host}\n${entry.repository}`;
        const updated = millisOf(entry.updatedAt) ?? Number.POSITIVE_INFINITY;
        oldestByRepository.set(key, Math.min(oldestByRepository.get(key) ?? updated, updated));
      }
      const readOn = [...oldestByRepository.values()].some((oldest) => oldest >= sinceMillis);
      cursors = readOn ? page.cursors : undefined;
    } while (cursors !== undefined);
    return read;
  });

  /**
   * Start a run for each issue or pull request opened since the trigger last looked. The first
   * look only notes the time, so a workflow never starts on everything that was already there.
   */
  const fireOpened = Effect.gen(function* () {
    const now = yield* DateTime.now;
    for (const definition of versions().newest.values()) {
      if (definition.parked) continue;
      for (const trigger of definition.triggers) {
        if (trigger.kind !== "issues" && trigger.kind !== "pullRequests") continue;
        const id = versions().triggerIds.get(triggerKey(definition, trigger));
        // Taken away since this look began.
        if (id === undefined) continue;
        yield* alone(
          "look for new items",
          id,
          Effect.gen(function* () {
            const since = yield* store.triggerNext(id);
            if (since === undefined) {
              yield* triggerSet(id, DateTime.formatIso(now));
              return;
            }
            const last = lookedAt.get(id);
            const at = DateTime.toEpochMillis(now);
            if (last !== undefined && at - last < Duration.toMillis(LOOK_EVERY)) return;
            lookedAt.set(id, at);
            const sinceMillis = millisOf(since) ?? at;
            const found =
              trigger.kind === "issues"
                ? forge.issues.list({
                    project: trigger.project,
                    // Closed ones too: an item can open and close between two looks.
                    state: "all",
                    sort: "created",
                    limit: LOOK_AT_MOST,
                    labels: trigger.labels,
                    query: trigger.query,
                  })
                : pullRequestsUpdatedSince(trigger, sinceMillis);
            yield* found.pipe(
              Effect.flatMap(
                Effect.fnUntraced(function* (entries: ReadonlyArray<Issue | PullRequest>) {
                  // From the mark on, not after it: two items can share a moment. As times, since a
                  // host writes them in its own format and the mark is ours.
                  const fresh = entries
                    .flatMap((entry) => {
                      const created = millisOf(entry.createdAt);
                      return created === undefined || created < sinceMillis
                        ? []
                        : [{ entry, created }];
                    })
                    .toSorted((a, b) => a.created - b.created);
                  if (
                    trigger.kind === "issues" &&
                    entries.length >= LOOK_AT_MOST &&
                    fresh.length === entries.length
                  ) {
                    yield* Effect.logWarning(
                      "More new items than one look reads; older ones among them start no run",
                      { trigger: id, read: entries.length },
                    );
                  }
                  for (const { entry, created } of fresh) {
                    // The key is the address, so an issue seen twice is still one run. One the
                    // workflow turns down is passed over, so it does not hold back the ones after it.
                    const key = `trigger:${id}:${entry.url}`;
                    if (!turnedDown.has(key) && !(yield* store.runSeen(definition.name, key))) {
                      yield* start(definition.name, entry, {
                        idempotencyKey: key,
                        from: "own",
                      }).pipe(
                        // What started the run is the first thing it touched.
                        Effect.flatMap(({ runId }) =>
                          noteFor(
                            store,
                            runId,
                            null,
                            "tracker" in entry
                              ? issueReference(entry, entry)
                              : pullRequestReferenceOf(entry, entry),
                          ),
                        ),
                        Effect.catchTags({
                          WorkflowInputError: (error) =>
                            Effect.andThen(
                              Effect.sync(() => turnedDown.add(key)),
                              Effect.logWarning(
                                "A workflow turned down an item it was started on",
                                {
                                  trigger: id,
                                  item: entry.url,
                                  error,
                                },
                              ),
                            ),
                        }),
                      );
                    }
                    yield* triggerSet(id, DateTime.formatIso(DateTime.makeUnsafe(created)));
                  }
                }),
              ),
              Effect.catch((error) =>
                Effect.logWarning("A workflow could not look for new work", { trigger: id, error }),
              ),
            );
          }),
        );
      }
    }
  }).pipe(openedPoll.withPermits(1), Effect.withSpan("Workflows.fireOpened"));

  const noChecksSince = new Map<string, number>();
  /** End each wait on a pull request that has got where the wait wanted it. */
  const fireWatches = Effect.gen(function* () {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    for (const wait of yield* store.watches) {
      yield* alone(
        "look at a pull request",
        wait.run_id,
        Effect.gen(function* () {
          const watched = WorkflowStore.jsonValue(wait.watch_json ?? "null");
          // An agent's turn is watched by a fiber of its own, started again here after a reload.
          if (typeof watched === "object" && watched !== null && "agent" in watched) {
            yield* seeTurn(wait);
            return;
          }
          const id = `watch:${wait.run_id}/${wait.name}`;
          const last = lookedAt.get(id);
          if (last !== undefined && now - last < Duration.toMillis(LOOK_EVERY)) return;
          lookedAt.set(id, now);
          const watch = watched as unknown as PullRequestWatch;
          yield* forge.pullRequests.read(watch.pullRequest as PullRequestAddress).pipe(
            // Each look keeps where the pull request stands on the wait's own step.
            Effect.provideContext(stepReferences(store, wait.run_id, wait.name)),
            Effect.flatMap(
              Effect.fnUntraced(function* (detail) {
                const standing = standingOf(detail);
                // How long the host has listed no checks, not how long the wait is open: a push can
                // clear the list for a moment in the middle of a long wait.
                if (standing.checks !== "none") noChecksSince.delete(id);
                else if (!noChecksSince.has(id)) noChecksSince.set(id, now);
                const without = now - (noChecksSince.get(id) ?? now);
                if (!isSettled(watch.until, standing, without)) return;
                const woke = { expired: false, value: standing };
                if (!(yield* store.waitSignalled(wait.run_id, wait.name, woke))) return;
                lookedAt.delete(id);
                noChecksSince.delete(id);
                yield* wake(wait, woke);
              }),
            ),
            // The wait's own timeout is what ends a wait on something that cannot be read.
            Effect.catch((error) =>
              Effect.logWarning("A workflow could not look at a pull request", { wait: id, error }),
            ),
          );
        }),
        wait.name,
      );
    }
  }).pipe(Effect.withSpan("Workflows.fireWatches"));

  const hookStarts = new Map<string, ReadonlyArray<number>>();
  /** Whoever called reads why it was refused, in words that can quote the run or its workflow. */
  const refusalMasked = <A, E, R>(effect: Effect.Effect<A, E | WorkflowInputError, R>) =>
    Effect.catchIf(effect, isInputError, ({ problem }) =>
      Effect.flatMap(secrets, (mask) =>
        Effect.fail(
          new WorkflowInputError({ problem: WorkflowStore.detailCut(mask.text(problem)) }),
        ),
      ),
    );
  const deliver: Workflows["Service"]["deliver"] = Effect.fn("Workflows.deliver")(function* (
    delivery,
  ) {
    const hook = versions().hooks.find((candidate) => candidate.hookId === delivery.hookId);
    // A wrong token reads the same as an unknown hook, so the URL does not say which exist.
    const known =
      hook !== undefined &&
      (yield* constantTimeEquals(delivery.token, hook.token).pipe(
        Effect.provideService(Digest.Digest, digest),
        Effect.orElseSucceed(() => false),
      ));
    if (!known) return Option.none();
    const authored = yield* Effect.try({
      try: () => hook.trigger.key?.(delivery.request),
      catch: (error) =>
        new WorkflowInputError({
          problem: `The key of hook ${hook.name} could not be read from the request: ${wholeText(error)}`,
        }),
    });
    // A sender's own delivery id is kept on its retry, so the retry is the same run.
    const sent = DELIVERY_HEADERS.find((header) => delivery.request.headers[header]);
    const key =
      authored ??
      (sent === undefined ? undefined : `${sent}:${delivery.request.headers[sent]}`) ??
      delivery.deliveryId ??
      (yield* random.uuidV4());
    const idempotencyKey = `hook:${hook.hookId}:${key}`;
    // A retry of a run that exists starts nothing, so it takes none of the minute.
    if (!(yield* store.runSeen(hook.workflow, idempotencyKey))) {
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const recent = (hookStarts.get(hook.hookId) ?? []).filter((at) => now - at < 60_000);
      if (recent.length >= HOOK_RUNS_PER_MINUTE) {
        return yield* new WorkflowHookBusyError({ hook: hook.name });
      }
      hookStarts.set(hook.hookId, [...recent, now]);
    }
    const begun = start(hook.workflow, delivery.request, { idempotencyKey, from: "own" });
    // An engine that goes away cuts the start short, or fails it, with its run stored or not.
    const noted = Effect.catchCauseIf(
      begun,
      (cause) => !Cause.hasFails(cause),
      Effect.fnUntraced(function* (cause) {
        // The start is over by now, and so is its write: what is stored says what to answer.
        const row = yield* store.runByKey(hook.workflow, idempotencyKey).pipe(
          Effect.catchCause((unread) =>
            // Not known, it is not said to be accepted.
            Effect.logWarning("Whether a call to a workflow is stored is not known", unread),
          ),
        );
        if (row) return { runId: row.run_id };
        if (Cause.hasInterruptsOnly(cause)) return yield* new WorkflowsStoppingError();
        return yield* Effect.failCause(cause);
      }),
    );
    return Option.some(yield* noted);
  }, refusalMasked);

  // A place given to a queued step wakes its wait. A place given back to a resumed run, once it
  // has all it gave up, resumes it, apart from whatever handed the place out.
  const placeWake = (runId: string, name: string) =>
    Effect.ignore(
      signalWait({ runId, wait: name }, null, { id: `place:${runId}/${name}`, from: "own" }, true),
    );
  // Typed, as it and the resume it starts refer to each other.
  const placesTaken: (given: ReadonlyArray<WorkflowStore.PlaceRow>) => Effect.Effect<void> =
    Effect.fnUntraced(function* (given) {
      // Several of one run's places can come back at once; the run is resumed once.
      const resumed = new Set<string>();
      for (const place of given) {
        yield* alone(
          "give a place",
          place.run_id,
          Effect.gen(function* () {
            if (place.state === "queued") return yield* placeWake(place.run_id, place.name);
            if (resumed.has(place.run_id)) return;
            if (yield* store.placesReturning(place.run_id)) return;
            resumed.add(place.run_id);
            yield* store.runResumed(place.run_id);
            yield* Effect.forkIn(Effect.ignore(resumeRun(place.run_id)), scope);
          }),
          place.name,
        );
      }
    });
  const placesFreed: Effect.Effect<void> = Effect.flatMap(store.placesGiven, (given) =>
    placesTaken(given),
  );

  /** For who asked for a change of a run: made with all that goes with it, or not at all. */
  const orUnsaved = <A, E>(save: Effect.Effect<A, E>) =>
    Effect.catchCauseIf(save, Cause.hasDies, (cause) =>
      Effect.andThen(
        isOutageCause(cause)
          ? health.refused
          : Effect.logWarning("A change of a run could not be stored", cause),
        Effect.fail(new WorkflowInputError({ problem: UNSAVED })),
      ),
    );
  interface ResumeWith {
    readonly answer?: DoubtAnswer | null;
    readonly along?: Effect.Effect<void> | undefined;
  }
  /** With `pause`, the sweep's own resume, which only resumes that pause and not a later one. */
  const resumeRun = Effect.fn("WorkflowEngine.resumeRun")(function* (
    runId: string,
    pause?: WorkflowStore.RunRow,
    { answer = null, along }: ResumeWith = {},
  ) {
    const row = yield* requireRun(runId);
    const engine = versionOf(row)?.engine;
    if (engine === undefined) {
      return yield* new WorkflowNotRegisteredError({ workflow: row.engine_tag, ofRun: true });
    }
    // Someone else is resuming it: twice at once, one would stop the steps the other set going.
    if (row.ended_at !== null || resuming.has(runId)) return false;
    resuming.add(runId);
    let unpausedHere = false;
    const goingOn = Effect.gen(function* () {
      // The places its pause gave up come back first, in its old turn.
      if (yield* store.placesBack(runId)) return "queued" as const;
      if (yield* store.placesReturning(runId)) return "queued" as const;
      const held = {
        isFailed: Effect.map(
          withEngine(engine.poll(runId)),
          (now) =>
            Option.isSome(now) && now.value._tag === "Suspended" && now.value.failed === true,
        ),
        resume: withEngine(engine.resume(runId)),
      };
      if (Option.isSome(cutOff) && (yield* cutOff.value.takeBack(runId, row.engine_tag, held))) {
        resumedEarly.delete(runId);
        yield* store.runUnheld(runId);
        return true;
      }
      // The step marks its run paused from inside the engine, a moment before the engine records
      // the failure. Resuming in that moment would do nothing, so the record is waited for.
      const recorded = yield* withEngine(engine.poll(runId)).pipe(
        Effect.repeat({
          until: (result) => Option.isSome(result) && result.value._tag === "Suspended",
          schedule: Schedule.spaced(RESUME_LOOK_EVERY),
          times: RESUME_LOOKS,
        }),
        Effect.andThen(withEngine(engine.poll(runId))),
      );
      if (Option.isSome(recorded)) resumedEarly.delete(runId);
      yield* held.resume;
      yield* store.runUnheld(runId);
      return true;
    });
    const resumed = yield* Effect.gen(function* () {
      // Marked first: once the engine is resumed, the step may fail again and pause the run, and
      // that must be the last word. A crash in between leaves `running`, which the sweep corrects.
      if (row.status === "paused") {
        const goesOn =
          versionOf(row)?.definition.onResume?.(runId, { answer }) ?? Effect.succeed(Effect.void);
        const unpaused = yield* orUnsaved(
          store.runUnpaused(
            runId,
            pause === undefined
              ? undefined
              : { pauses: Number(pause.pauses), updatedAt: pause.updated_at },
            along === undefined ? goesOn : Effect.andThen(along, goesOn),
          ),
        );
        if (!unpaused && pause !== undefined) return false;
        unpausedHere = unpaused;
        if (unpaused) resumedEarly.add(runId);
      }
      return yield* waiting(goingOn);
    }).pipe(Effect.ensuring(Effect.sync(() => resuming.delete(runId))));
    if (resumed === "queued") {
      yield* placesFreed;
      return unpausedHere;
    }
    // Read once `resuming` is clear, so a wake held back meanwhile is among them.
    if (!resumed) return false;
    for (const wait of yield* store.waitsClaimed(runId)) {
      yield* send(wait, WorkflowStore.jsonValue(wait.woke_json ?? "null") as typeof Woke.Type);
    }
    return unpausedHere;
  });
  const isAtPause = (row: WorkflowStore.RunRow, at: AtPause) =>
    row.status === "paused" && row.updated_at === at.pausedAt;
  /** The step `runId` is paused on, and why it failed when it says so as data. */
  const pausedOn = Effect.fnUntraced(function* (runId: string) {
    const failed = (yield* store.steps(runId)).findLast((step) => step.status === "failed");
    return {
      step: failed?.name ?? "",
      failure: Option.getOrUndefined(decodeFailure(failed?.failure_json ?? "null")),
    };
  });
  const resume: Workflows["Service"]["resume"] = Effect.fn("Workflows.resume")(
    function* (runId, at) {
      const row = yield* requireRun(runId);
      const isStepDone = at?.isStepDone === true;
      const isAnswer = isStepDone || at?.along !== undefined;
      if (at?.pausedAt === undefined ? isAnswer : !isAtPause(row, at)) return false;
      // Taken now, it would wait unseen for its version: the run stays paused, and it is said.
      if (row.ended_at === null && versionOf(row)?.definition.parked) {
        return yield* new WorkflowNotRegisteredError({
          workflow: row.workflow,
          version: Number(row.version),
          ofRun: true,
        });
      }
      const { step = "", failure } = row.status === "paused" ? yield* pausedOn(runId) : {};
      if (isStepDone && !(failure?.unsure === true && failure.skippable === true)) return false;
      const isInDoubt = failure?.unsure === true && failure.checkable !== true;
      if (at?.isDoubtShown === false && !isStepDone && isInDoubt) {
        return yield* new WorkflowDoubtError({ pausedAt: row.updated_at });
      }
      // Only a pause that asks takes an answer: one given to an earlier pause is not turned over.
      const said = isStepDone ? "done" : isInDoubt ? "allowed" : null;
      return yield* resumeRun(runId, at?.pausedAt === undefined ? undefined : row, {
        answer: said === null ? null : { step, said },
        along: at?.along,
      });
    },
  );

  /** A run the engine holds as failed while its row says it goes on: paused, after all. */
  const reconcile = Effect.fn("WorkflowEngine.reconcile")(function* (row: WorkflowStore.RunRow) {
    if (resuming.has(row.run_id)) return;
    const engine = versionOf(row)?.engine;
    if (engine === undefined) return;
    // Resumed already, and held back until it has its places again or its engine is resumed.
    if (yield* store.placesPending(row.run_id)) return;
    const result = yield* withEngine(engine.poll(row.run_id));
    // No result may be a start cut off before the engine got it: once a process is enough,
    // but a dispatch that failed is tried again by the next sweep.
    if (Option.isNone(result) && !dispatched.has(row.run_id)) {
      if (yield* handOver(row.run_id, dispatch(row))) dispatched.add(row.run_id);
      return;
    }
    if (Option.isNone(result) || result.value._tag !== "Suspended") return;
    const isResumed = resumedEarly.delete(row.run_id) && !link.unsaid.has(row.run_id);
    if (isAtRest(result.value) || (isResumed && result.value.failed === true)) {
      if (versionOf(row)?.definition.parked) return;
      yield* withEngine(engine.resume(row.run_id));
      return;
    }
    if (result.value.failed !== true) return;
    const cause = result.value.cause;
    const detail = cause === undefined ? "A step failed." : wholeText(Cause.squash(cause));
    const definition = versionOf(row)?.definition;
    const failed = (yield* store.steps(row.run_id)).findLast((step) => step.status === "failed");
    const input = yield* Option.match(Option.fromNullishOr(definition), {
      onNone: () => Effect.succeedNone,
      onSome: ({ payload }) => {
        const payloadCodec = Schema.toCodecJson(payload);
        const decode = Schema.decodeEffect(payloadCodec);
        return decode(
          row.input_json === null ? null : WorkflowStore.jsonValue(row.input_json),
        ).pipe(Effect.option);
      },
    });
    if (definition === undefined || failed === undefined || Option.isNone(input)) {
      // Held as it was: a run that waited for a person still does.
      yield* store.runPaused(row.run_id, detail);
    } else {
      // The server stopped between the failure and its pause, or as the run was resumed.
      const { failure } = yield* pausedOn(row.run_id);
      yield* pauseAt(store, link, definition, input.value as never, {
        runId: row.run_id,
        name: failed.name,
        reason: failed.detail ?? detail,
        detail,
        held: Number(row.held) === 1 || (failure !== undefined && waitsForPerson(failure)),
        failure,
      });
    }
    yield* placesFreed;
  });

  // A cancelled run's body is gone, so its `onEnd` runs here, outside the engine. The sweep asks
  // again after a failure or a restart, and `ending` keeps the two from running it at once.
  const ending = new Set<string>();
  const endCancelled = Effect.fn("WorkflowEngine.endCancelled")(function* (
    row: WorkflowStore.RunRow,
  ) {
    const definition = versionOf(row)?.definition;
    if (definition?.onEnd === undefined || ending.has(row.run_id)) return;
    const onEnd = definition.onEnd;
    ending.add(row.run_id);
    yield* Effect.gen(function* () {
      // A step still running would race the cleanup: a machine deleted before it is made.
      yield* link.inFlight.settled(row.run_id);
      // The body may have run its own `onEnd` just as the run was cancelled: once is enough.
      const steps = yield* store.steps(row.run_id);
      if (
        steps.some((step) => step.name === END_STEP && step.status === "completed") ||
        !(yield* store.cancelStopReady(row.run_id))
      ) {
        return;
      }
      yield* store.stepStarted(row.run_id, END_STEP, "step");
      const payloadCodec = Schema.toCodecJson(definition.payload);
      const decode = Schema.decodeEffect(payloadCodec);
      yield* decode(row.input_json === null ? null : WorkflowStore.jsonValue(row.input_json)).pipe(
        Effect.flatMap((input) =>
          withoutRoutineSpans(
            onEnd(input as never, {
              id: row.run_id,
              outcome: "cancelled",
              reason: row.detail ?? undefined,
            }),
          ),
        ),
        Effect.provideContext(forStep(store, keyValues, link, forge, row.run_id, END_STEP)),
        // The sweep that runs it reads the engine's BigInts; the cleanup's own code must not.
        Effect.provideService(SqlClient.SafeIntegers, false),
        Effect.matchCauseEffect({
          onSuccess: () => store.stepEnded(row.run_id, END_STEP, "completed", null),
          onFailure: (cause) =>
            store.stepEnded(row.run_id, END_STEP, "failed", wholeText(Cause.squash(cause))),
        }),
      );
    }).pipe(waiting, Effect.ensuring(Effect.sync(() => ending.delete(row.run_id))));
  });

  const prune = Effect.fn("WorkflowEngine.prune")(function* (at: DateTime.Utc) {
    if (Option.isNone(messages) || Option.isNone(sharding)) return;
    const before = DateTime.formatIso(DateTime.subtractDuration(at, PRUNE_AFTER));
    for (const row of yield* store.prunable(before, PRUNE_BATCH)) {
      const entityId = EntityId.make(row.run_id);
      const shardId = sharding.value.getShardId(entityId, "default");
      // Its sleeps are entities of their own under the same id.
      yield* Effect.forEach(
        [`Workflow/${row.engine_tag}`, "Workflow/-/DurableClock"],
        (type) =>
          messages.value.clearAddress(
            EntityAddress.make({ shardId, entityType: EntityType.make(type), entityId }),
          ),
        { discard: true },
      ).pipe(
        Effect.andThen(store.enginePruned(row.run_id)),
        // Left unmarked, so the next sweep tries it again.
        Effect.orDie,
        (pruned) => alone("clear its history", row.run_id, pruned),
      );
    }
    const kept = yield* Option.match(settings, {
      onNone: () => Effect.succeed(DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT),
      onSome: (service) =>
        service.getSettings.pipe(
          Effect.map((current) => current.workflowSkippedRunsKept),
          Effect.orElseSucceed(() => DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT),
        ),
    });
    yield* store.pruneSkipped(kept, SKIPPED_PRUNE_BATCH);
  });

  const timeBack = Effect.orDie(makeTimeBack(sql, health, "waits", store.deadlinesMoved));
  /** A change asks for one too: two at once would give the time of an outage back twice. */
  const sweeping = yield* Semaphore.make(1);
  const sweep: Workflows["Service"]["sweep"] = Effect.gen(function* () {
    // First, as it tells whether the rest can be stored.
    yield* store.mailExpire;
    yield* health.taken;
    yield* timeBack;
    // Before anything wakes them: what was cut off comes first, as when an engine starts.
    yield* recoverBack;
    for (const [runId, beside] of link.unsaid) {
      yield* alone(
        "save its pause",
        runId,
        Effect.gen(function* () {
          const isPaused = (yield* store.run(runId))?.status === "paused";
          if (!isPaused || (yield* store.savedBeside(beside))) link.unsaid.delete(runId);
        }),
      );
    }
    for (const wait of yield* store.waitsPastDeadline) {
      yield* alone(
        "end its wait",
        wait.run_id,
        Effect.gen(function* () {
          const woke = { expired: true, value: null };
          if (yield* store.waitSignalled(wait.run_id, wait.name, woke)) yield* wake(wait, woke);
        }),
        wait.name,
      );
    }
    // A claim whose wake a crash swallowed: the wake is made again. Waking twice is harmless.
    for (const wait of yield* store.waitsToWake) {
      const { woke_json: woke } = wait;
      if (woke === null) continue;
      yield* alone(
        "wake it again",
        wait.run_id,
        Effect.suspend(() => wake(wait, WorkflowStore.jsonValue(woke) as typeof Woke.Type)),
        wait.name,
      );
    }
    // Places a pause or an end gave back, and places whose wake a crash swallowed.
    yield* placesFreed;
    // A run being resumed now has its places back already and is not resumed twice.
    const unwoken = yield* store.placesUnwoken;
    yield* placesTaken(unwoken.filter((place) => !resuming.has(place.run_id)));
    // A cancel that was cut short before it reached what the run had invoked.
    for (const child of yield* store.orphans) {
      const cancelled = cancelRun(child, "the run that invoked it was cancelled", false);
      yield* alone("stop with its parent", child.run_id, Effect.ignore(cancelled));
    }
    // A run that ended without its parent hearing of it. Telling twice is harmless.
    for (const child of yield* store.untold)
      yield* alone("tell its parent", child.run_id, ended(child.run_id));
    yield* fireSchedules;
    yield* fireOpened;
    yield* fireWatches;
    const at = yield* DateTime.now;
    // A run with a step still going is ended by its cancel, which waits for that step.
    for (const row of yield* store.runsToEnd(END_STEP, END_TRIES)) {
      const rest = END_AFTER[Number(row.end_attempts ?? 0) - 1];
      if (row.end_ended_at !== null && rest !== undefined) {
        const due = DateTime.addDuration(
          DateTime.makeUnsafe(row.end_ended_at),
          Duration.fromInputUnsafe(rest),
        );
        if (DateTime.isLessThan(at, due)) continue;
      }
      if (!cancelling.has(row.run_id) && !link.inFlight.busy(row.run_id)) {
        // Forked: a cleanup can wait minutes, and the sweep delivers every other run's timeouts.
        yield* Effect.forkIn(
          endCancelled(row).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not clean up a cancelled workflow run", cause),
            ),
          ),
          scope,
        );
      }
    }
    const possiblyEnded = new Set(dispatched);
    for (const status of ["running", "waiting", "paused"] as const) {
      for (const row of yield* store.everyRun(status)) {
        possiblyEnded.delete(row.run_id);
        if (status !== "paused") {
          yield* alone("reconcile", row.run_id, reconcile(row));
          continue;
        }
        const due = resumesAt(row);
        if (due === undefined || DateTime.isLessThan(at, due)) continue;
        yield* alone("resume", row.run_id, Effect.ignore(resumeRun(row.run_id, row)));
      }
    }
    // A run can move between statuses during these reads, so confirm it has ended.
    for (const runId of possiblyEnded) {
      const row = yield* store.run(runId);
      if (row === undefined || row.ended_at !== null) dispatched.delete(runId);
    }
    yield* leave;
    yield* prune(at);
  }).pipe(untilStored, sweeping.withPermit, Effect.withSpan("Workflows.sweep"));

  const questionsOf = Effect.fnUntraced(function* (open: ReadonlyArray<WorkflowStore.WaitRow>) {
    const waits = open.filter((wait) => wait.request_json !== null);
    const threads = yield* store.latestThreads(waits.map((wait) => wait.run_id));
    const mask = yield* secrets;
    return waits.map((wait) => {
      const request = WorkflowStore.jsonValue(wait.request_json ?? "null");
      const kind =
        request !== null && typeof request === "object" && !Array.isArray(request)
          ? (request as { readonly kind?: unknown }).kind
          : undefined;
      return {
        runId: wait.run_id,
        name: wait.name,
        request: mask.json(request),
        ...(typeof kind === "string" ? { kind: mask.text(kind) } : {}),
        askedAt: wait.opened_at,
        thread: threads.get(wait.run_id) ?? null,
      };
    });
  });
  const questions = Effect.flatMap(store.requests, questionsOf);
  const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const triggerText = (trigger: WorkflowDefinition["triggers"][number]) => {
    if (trigger.kind === "webhook") return `webhook ${trigger.name}`;
    if (trigger.kind !== "schedule") {
      return `new ${trigger.kind === "issues" ? "issues" : "pull requests"} in ${trigger.project}`;
    }
    if (trigger.schedule.type === "interval") {
      return `every ${Duration.format(Duration.millis(trigger.schedule.everyMs))}`;
    }
    // Read as the schedule does: repeats once, in order, and all seven are every day.
    const days = [...new Set(trigger.schedule.weekdays)].toSorted();
    return `daily at ${trigger.schedule.timeOfDay}${
      days.length > 0 && days.length < 7
        ? ` on ${days.map((day) => WEEKDAYS[day] ?? day).join(", ")}`
        : ""
    }`;
  };
  const watch: Workflows["Service"]["watch"] = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribed before the first look, so a change in between is not missed.
      const changes = yield* PubSub.subscribe(store.changes);
      const dirtyRuns = new Set<string>();
      let progressByRun = new Map<string, WorkflowRunProgress | undefined>();
      const snapshot = Effect.gen(function* () {
        // The runs this watcher was last sent.
        const sent = [...progressByRun.keys()];
        for (const runId of dirtyRuns) progressByRun.delete(runId);
        dirtyRuns.clear();
        const newest = yield* store.runs(undefined, "preview");
        const listed = new Set(newest.map((row) => row.run_id));
        // A run sent stays while it waits on a person, though newer ones push it past the limit:
        // leaving the list would tell its open questions as closed. Past the limit again, the
        // watcher starts over on a whole list, which a client takes in place of what it holds.
        const kept = yield* store.waitingAmong(sent.filter((runId) => !listed.has(runId)));
        const whole = kept.length > WorkflowStore.WAITING_LISTED;
        const listedRows = whole ? newest : [...newest, ...kept];
        // The latest run of a workflow is listed too, however many of the others came since.
        const ran = new Set(
          newest
            .filter((row) => row.status !== "skipped" || row.parent_run_id !== null)
            .map((row) => row.workflow),
        );
        const latestRuns = yield* store.latestRuns(
          versions().summaries.flatMap(({ name }) => (ran.has(name) ? [] : [name])),
        );
        const known = new Set(listedRows.map((row) => row.run_id));
        const rows = [...listedRows, ...latestRuns.filter((row) => !known.has(row.run_id))];
        const missing = rows
          .filter((row) => !progressByRun.has(row.run_id))
          .map((row) => row.run_id);
        const fetched = missing.length > 0 ? yield* store.progress(missing) : undefined;
        const next = new Map<string, WorkflowRunProgress | undefined>();
        const mask = yield* secrets;
        const runs = rows.map((row) => {
          const run = toRun(row, mask);
          const progress = progressByRun.get(row.run_id) ?? fetched?.get(row.run_id);
          next.set(row.run_id, progress);
          return progress === undefined ? run : { ...run, progress };
        });
        progressByRun = next;
        const open = yield* questionsOf(yield* store.requestsOf(rows.map((row) => row.run_id)));
        const waiting = yield* store.waitingOnPerson;
        const asked = new Set(open.map((question) => question.runId));
        const listedWaiting = rows.filter(
          (row) => row.status === "paused" || asked.has(row.run_id),
        ).length;
        // Counted apart from the list, so a run that changed in between can make this slightly off.
        const unlisted = {
          runs: Math.max(0, waiting.runs - listedWaiting),
          questions: Math.max(0, waiting.questions - open.length),
        };
        return {
          whole,
          list: {
            workflows: versions().summaries,
            runs,
            questions: open,
            ...(unlisted.runs === 0 && unlisted.questions === 0 ? {} : { unlisted }),
          },
        };
      });
      return Stream.concat(
        Stream.fromEffect(snapshot),
        // A run writes several rows per step; one list answers a burst of them.
        Stream.fromSubscription(changes).pipe(
          // Debounce keeps one notification, so record every run before it drops the rest.
          Stream.tap((runId) => Effect.sync(() => dirtyRuns.add(runId))),
          Stream.debounce(WATCH_SETTLE),
          Stream.mapEffect(() => snapshot),
        ),
      ).pipe(
        // Each list is told as what differs from the one before, which this watcher already has.
        // A list with no difference is still sent: a client reads an open run's steps again on it.
        Stream.mapAccum(
          () => undefined as Sent | undefined,
          (sent, { whole, list: next }) => {
            const now: Sent = {
              runs: new Map(next.runs.map((run) => [run.runId, JSON.stringify(run)])),
              questions: new Map(
                next.questions.map((question) => [
                  workflowQuestionKey(question),
                  { runId: question.runId, name: question.name, text: JSON.stringify(question) },
                ]),
              ),
            };
            const update: WorkflowRunsUpdate =
              sent === undefined || whole
                ? next
                : {
                    _tag: "changed",
                    runs: next.runs.filter(
                      (run) => sent.runs.get(run.runId) !== now.runs.get(run.runId),
                    ),
                    removed: [...sent.runs.keys()].filter((runId) => !now.runs.has(runId)),
                    questions: next.questions.filter((question) => {
                      const key = workflowQuestionKey(question);
                      return sent.questions.get(key)?.text !== now.questions.get(key)?.text;
                    }),
                    closed: [...sent.questions]
                      .filter(([key]) => !now.questions.has(key))
                      .map(([, { runId, name }]) => ({ runId, name })),
                    ...(next.unlisted === undefined ? {} : { unlisted: next.unlisted }),
                  };
            return [now, [update]] as const;
          },
        ),
      );
    }),
  );

  const counts: Workflows["Service"]["counts"] = Stream.unwrap(
    Effect.gen(function* () {
      const changes = yield* PubSub.subscribe(store.changes);
      return Stream.concat(
        Stream.fromEffect(store.counts),
        Stream.fromSubscription(changes).pipe(
          Stream.debounce(WATCH_SETTLE),
          Stream.mapEffect(() => store.counts),
        ),
        // Most changes move no count, and a badge has no use for hearing of those.
      ).pipe(Stream.changesWith((left, right) => JSON.stringify(left) === JSON.stringify(right)));
    }),
  );

  /**
   * A signal to a question, as its wait receives it: with who sent it and when, which the sender
   * does not get to say. Undefined for a wait that is not a question, or one asked before answers
   * kept that, whose closed schema would refuse them.
   */
  const answerOf = Effect.fn("WorkflowEngine.answerOf")(function* (
    wait: { readonly request_json: string | null; readonly schema_json: string },
    value: Schema.Json,
    sender: WorkflowStore.SignalSender,
  ) {
    if (wait.request_json === null || typeof value !== "object" || value === null) return undefined;
    if (Array.isArray(value)) return undefined;
    const problem = answerProblem(WorkflowStore.jsonValue(wait.request_json), value);
    if (problem !== undefined) return yield* new WorkflowInputError({ problem });
    return stamped(wait, value, sender);
  });
  /** `answerOf` without the words for an answer that lacks its reason, which the schema refuses too. */
  const stamped = (
    wait: { readonly request_json: string | null; readonly schema_json: string },
    value: Schema.Json,
    sender: WorkflowStore.SignalSender,
  ) => {
    const answer = answerStamped(
      { request: wait.request_json !== null, schemaJson: wait.schema_json },
      value,
      sender,
    );
    return answer === undefined ? undefined : { expired: false, value: answer };
  };
  /** `value` as `wait` offered it, or the refusal of a choice it cannot tell from another. */
  const meantFor = Effect.fnUntraced(function* (
    wait: { readonly name: string; readonly request_json: string | null },
    value: Schema.Json,
  ) {
    if (wait.request_json === null) return value;
    const meant = choiceMeant(yield* secrets, WorkflowStore.jsonValue(wait.request_json), value);
    if (meant !== undefined) return meant;
    return yield* new WorkflowInputError({
      problem: `Several choices of ${wait.name} read the same, because a secret is withheld in them. Answer from the command line with the full text of the choice, or withdraw the question.`,
    });
  });
  const notForQueue = (name: string) =>
    new WorkflowInputError({
      problem: `${name} waits for a place in a pool, and only the pool lets it in.`,
    });
  /**
   * What becomes of a signal that finds no open wait: `same` when the question it answers has that
   * answer, the refusal when nothing is left to take it, undefined when a wait may still open.
   */
  const lateFor = Effect.fnUntraced(function* (
    { runId, wait: name }: { readonly runId: string; readonly wait: string },
    value: Schema.Json,
  ) {
    const mask = yield* secrets;
    const judged = (kept: Schema.Json) =>
      isSameAnswer(mask, kept, value)
        ? ("same" as const)
        : new WorkflowInputError({ problem: ANSWERED_ALREADY });
    const closed = new WorkflowInputError({ problem: QUESTION_CLOSED });
    // The wait first: once it is gone, its step says what woke it.
    const claimed = (yield* store.waitsClaimed(runId)).find((wait) => wait.name === name);
    if (claimed !== undefined && claimed.request_json !== null) {
      const woke = WorkflowStore.jsonValue(claimed.woke_json ?? "null") as typeof Woke.Type;
      return woke.expired ? closed : judged(woke.value);
    }
    const asked = (yield* store.steps(runId)).find(
      (step) => step.name === name && step.kind === "ask",
    );
    if (asked !== undefined && asked.status !== "running") {
      if (asked.status !== "completed" || asked.result_json === null) return closed;
      const kept = WorkflowStore.jsonValue(asked.result_json);
      return typeof kept === "object" && kept !== null && "withdrawn" in kept
        ? closed
        : judged(kept);
    }
    const run = yield* store.run(runId);
    if (run !== undefined && run.ended_at === null) return undefined;
    return new WorkflowInputError({
      problem:
        run === undefined
          ? `There is no run ${runId}, so nothing takes this.`
          : `Run ${runId} is over, so nothing takes this.`,
    });
  });
  /** With `grant`, the pool letting a queued step in; nothing else wakes one. */
  const signalWait = Effect.fn("WorkflowEngine.signalWait")(function* (
    address: Parameters<Workflows["Service"]["signal"]>[0],
    value: Parameters<Workflows["Service"]["signal"]>[1],
    options: Parameters<Workflows["Service"]["signal"]>[2],
    grant = false,
  ): Effect.fn.Return<
    "delivered" | "buffered" | "already_delivered",
    WorkflowInputError | WorkflowAnswerHeldError
  > {
    // A sender's retry of a signal that already woke a wait is not a second signal.
    if (yield* store.signalSeen(options.id)) return "already_delivered" as const;
    // Who sent it and when it came, said once here and by no one else, however it is delivered.
    // A retry of a signal that is still kept is that signal: its first arrival says both.
    const from = options.from ?? "unknown";
    const arrived: WorkflowStore.SignalSender = {
      from,
      answeredBy: options.answeredBy,
      answeredBySession: options.answeredBySession,
      answeredAt: DateTime.formatIso(yield* DateTime.now),
    };
    let sender = (yield* store.mailSender(options.id)) ?? arrived;
    const lateHere =
      options.refusesLate === true && "wait" in address
        ? lateFor(address, value)
        : Effect.undefined;
    // One signal per wait: a wait another signal took first sends this one to the next.
    while (true) {
      const wait = yield* store.waitAt(address);
      if (wait === undefined) break;
      // Looked at on the wait itself: a queue step is written before its wait opens, so one
      // that opened since the sender was checked is still seen here.
      if (!grant && (yield* store.queuesForPlace(wait.run_id, wait.name))) {
        return yield* notForQueue(wait.name);
      }
      if (options.refusesLate === true && "wait" in address && wait.request_json !== null) {
        const row = yield* store.run(wait.run_id);
        // Taken now, it would be acted on whenever the version is back, however late.
        if (row !== undefined && versionOf(row)?.definition.parked) {
          return yield* new WorkflowAnswerHeldError({ workflow: row.workflow, isLoading: false });
        }
      }
      const meant = yield* meantFor(wait, value);
      const woke = (yield* answerOf(wait, meant, sender)) ?? { expired: false, value: meant };
      const schema = WorkflowStore.jsonValue(wait.schema_json) as Record<string, Schema.Json>;
      const checked = yield* checkOutput(schema, WorkflowStore.jsonText(woke.value));
      if (Result.isFailure(checked)) {
        return yield* new WorkflowInputError({
          problem: `The value does not fit what ${wait.name} waits for. ${rejectionText(checked.failure)}`,
        });
      }
      if (yield* store.waitSignalled(wait.run_id, wait.name, woke, options.id, from)) {
        yield* wake(wait, woke);
        return "delivered" as const;
      }
      // Refused for its id: the same signal, sent again at once, woke a wait.
      if (yield* store.signalSeen(options.id)) return "already_delivered" as const;
    }
    const tooLate = yield* lateHere;
    if (tooLate !== undefined) return tooLate === "same" ? "already_delivered" : yield* tooLate;
    const ttl = Duration.fromInputUnsafe(options.ttl ?? DEFAULT_SIGNAL_TTL);
    const now = yield* DateTime.now;
    // Expiries compare as ISO text; an infinite ttl keeps the signal until the end of year 9999.
    const expiresAt = Duration.isFinite(ttl)
      ? DateTime.formatIso(DateTime.addDuration(now, ttl))
      : Duration.isNegative(ttl)
        ? DateTime.formatIso(now)
        : "9999-12-31T23:59:59.999Z";
    if (yield* store.signalSeen(options.id)) return "already_delivered" as const;
    yield* store.mailPut({
      signalId: options.id,
      address,
      valueJson: WorkflowStore.jsonText(value),
      expiresAt,
      sender,
    });
    // A copy the same signal kept first, while this one looked for a wait, is the one that stays.
    sender = (yield* store.mailSender(options.id)) ?? sender;
    // The wait may have opened and looked for mail between the look above and this write.
    while (true) {
      const late = yield* store.waitAt(address);
      if (late === undefined) {
        // Its question may have opened and closed since, taking this one or another.
        const closedSince = yield* lateHere;
        if (closedSince === undefined) return "buffered" as const;
        yield* store.mailDelete(options.id);
        return closedSince === "same" ? "already_delivered" : yield* closedSince;
      }
      // A queue that opened while this was being kept: the signal is dropped, not left for it.
      if (yield* store.queuesForPlace(late.run_id, late.name)) {
        yield* store.mailDelete(options.id);
        return yield* notForQueue(late.name);
      }
      const schema = WorkflowStore.jsonValue(late.schema_json) as Record<string, Schema.Json>;
      // Kept for a wait it fits; this one, the oldest on the channel, is not it.
      const meant = yield* meantFor(late, value).pipe(
        Effect.tapError(() => store.mailDelete(options.id)),
      );
      const answered = stamped(late, meant, sender) ?? { expired: false, value: meant };
      if (Result.isFailure(yield* checkOutput(schema, WorkflowStore.jsonText(answered.value)))) {
        return "buffered" as const;
      }
      const outcome = yield* store.mailDeliver(options.id, late.run_id, late.name, answered, from);
      if (outcome === "delivered") {
        yield* wake(late, answered);
        return "delivered" as const;
      }
      if (outcome === "claimed") continue;
      // Not called a repeat: the opening wait may have taken this call's own kept copy.
      if (yield* store.signalSeen(options.id)) return "delivered" as const;
      return yield* new WorkflowInputError({ problem: "Buffered signal expired or was removed." });
    }
  });
  const signal: Workflows["Service"]["signal"] = Effect.fn("Workflows.signal")(function* (
    address,
    value,
    options,
  ) {
    // A step queued for a place goes in when the pool gives it one, never on a signal. Refused
    // here too, so a signal to a queue step that is done is not kept for nothing.
    if ("wait" in address && (yield* store.queuesForPlace(address.runId, address.wait))) {
      return yield* notForQueue(address.wait);
    }
    return yield* signalWait(address, value, options);
  }, refusalMasked);
  const answer: Workflows["Service"]["answer"] = Effect.fn("Workflows.answer")(
    function* (runId, name, value, answeredBy) {
      const address = { runId, wait: name };
      yield* orUnsaved(
        Effect.gen(function* () {
          const wait = yield* store.waitAt(address);
          if (wait !== undefined && wait.request_json !== null) {
            // Named by this asking of the question, so every answer to it is one signal.
            const id = `answer:${wait.token}`;
            const delivery = yield* signal(address, value, {
              id,
              // What its owner tells a run is theirs to pass on.
              from: "own",
              refusesLate: true,
              ...(answeredBy === undefined
                ? {}
                : { answeredBy: answeredBy.label, answeredBySession: answeredBy.sessionId }),
            });
            if (delivery === "delivered") return;
            // Kept, it would answer whatever asks there next.
            if (delivery === "buffered") yield* store.mailDelete(id);
          }
          // Not the answer that was taken, or none can be now: whoever gave it is told.
          const late = yield* lateFor(address, value);
          if (late === "same") return;
          return yield* (
            late ??
            new WorkflowInputError({
              problem: "This question is not open now, so the answer was not taken. Try again.",
            })
          );
        }),
      );
    },
  );
  const withdraw: Workflows["Service"]["withdraw"] = Effect.fn("Workflows.withdraw")(
    function* (runId, name, options) {
      yield* requireRun(runId);
      const wait = yield* store.waitAt({ runId, wait: name });
      // Only a question: a plain wait is something a run sleeps on, not something it asked.
      if (wait === undefined || wait.request_json === null) return "not_open" as const;
      const woke = {
        expired: true,
        value: null,
        withdrawn: { by: options.by, reason: options.reason ?? null },
      };
      if (!(yield* store.waitSignalled(runId, name, woke, undefined, options.from))) {
        return "not_open" as const;
      }
      yield* wake(wait, woke);
      return "withdrawn" as const;
    },
  );
  const signalAll = Effect.fn("WorkflowEngine.signalAll")(function* (
    address: { readonly channel: string; readonly workflow?: string | undefined },
    value: Schema.Json,
    from: WorkflowStore.RunSource,
  ) {
    const valueJson = WorkflowStore.jsonText(value);
    let woken = 0;
    for (const wait of yield* store.waitsOn(address.channel, address.workflow)) {
      const schema = WorkflowStore.jsonValue(wait.schema_json) as Record<string, Schema.Json>;
      // A wait this value does not fit was not waiting for it; the others are still woken.
      if (Result.isFailure(yield* checkOutput(schema, valueJson))) continue;
      const woke = { expired: false, value };
      if (!(yield* store.waitSignalled(wait.run_id, wait.name, woke, undefined, from))) continue;
      yield* wake(wait, woke);
      woken++;
    }
    return woken;
  });
  /** Tell the run that invoked this one, if one did, how it ended. */
  const ended = Effect.fn("WorkflowEngine.ended")(function* (runId: string) {
    const row = yield* store.run(runId);
    if (row === undefined || row.parent_run_id === null || row.parent_wait === null) return;
    if (row.ended_at === null) return;
    yield* signal(
      { runId: row.parent_run_id, wait: row.parent_wait },
      {
        outcome: row.status,
        value: row.result_json === null ? null : WorkflowStore.jsonValue(row.result_json),
        ...(row.detail === null ? {} : { reason: row.detail }),
      },
      { id: `${runId}/ended`, from: `run:${runId}` },
    ).pipe(Effect.ignore);
  });

  /** The turn of each open step of a cancelled run, as it was last asked to stop. */
  const askedToStop = new Map<string, ReadonlyMap<string, string>>();
  /** A step in flight cannot be interrupted, so the agent it waits on is stopped instead. */
  const stopSteps = Effect.fn("WorkflowEngine.stopSteps")(function* (runId: string, late: boolean) {
    // A launch already in flight can still record its turn after the run is cancelled.
    const idleBeforeStops = !link.inFlight.busy(runId);
    const threads = yield* store.runningThreads(runId);
    const unconfirmed: Array<Parameters<typeof store.stopsUnconfirmed>[1][number]> = [];
    const stopped = yield* Effect.filter(
      threads,
      (thread) =>
        Effect.gen(function* () {
          const { name, turn } = thread;
          const result = yield* stopTurn(turn, { once: true, late }).pipe(
            Effect.result,
            Effect.timeoutOption(STOP_TIMEOUT),
          );
          if (Option.isSome(result) && Result.isSuccess(result.value)) return true;
          const failure = Option.flatMap(result, Result.getFailure);
          // It is asked for again: a linked machine that refused, or was off, may confirm later.
          const machine = Option.getOrUndefined(failure)?.machine || turn.sent?.machine;
          if (machine) {
            const notAsked = Option.getOrUndefined(failure)?.notAsked === true;
            unconfirmed.push({ thread, machine, notAsked });
            return false;
          }
          if (Option.isNone(failure) || !failure.value.final) return false;
          yield* Effect.logWarning("Workflow agent stop refused", {
            runId,
            step: name,
            error: failure.value,
          });
          return true;
        }),
      { concurrency: STOP_CONCURRENCY },
    );
    askedToStop.set(runId, new Map(threads.map(({ name, row }) => [name, row])));
    // A step closes once each of its agents has stopped.
    const isLeft = new Set(
      threads.filter((each) => !stopped.includes(each)).map(({ name }) => name),
    );
    yield* store.stepsCancelled(
      runId,
      END_STEP,
      stopped.filter(({ name }) => !isLeft.has(name)),
      idleBeforeStops && !link.inFlight.busy(runId),
    );
    // Said once a step, and first of the one that only a person can look for.
    const said = unconfirmed
      .toSorted((left, right) => Number(right.notAsked) - Number(left.notAsked))
      .filter((each, at, all) => all.findIndex((o) => o.thread.name === each.thread.name) === at);
    const told = yield* store.stopsUnconfirmed(runId, said);
    yield* store.turnsStopped(
      runId,
      stopped.filter(({ name }) => isLeft.has(name)),
    );
    if (told.length > 0) {
      yield* Effect.logWarning("A linked machine did not confirm that an agent stopped", {
        runId,
        steps: told,
      });
    }
  });

  // Initial cancellation and retry sweeps must not both stop the same turn.
  const cancelling = new Set<string>();
  const recovery = yield* Semaphore.make(1);
  const recoverCancels = Effect.flatMap(store.cancelsCutShort(END_STEP), (rows) => {
    const open = new Set(rows.map((row) => row.run_id));
    for (const runId of askedToStop.keys()) if (!open.has(runId)) askedToStop.delete(runId);
    return Effect.forEach(
      rows,
      (row) =>
        alone(
          "stop its steps",
          row.run_id,
          Effect.gen(function* () {
            if (row.ended_at === null || cancelling.has(row.run_id)) return;
            const engine = versionOf(row)?.engine;
            if (engine !== undefined) yield* withEngine(engine.interrupt(row.run_id));
            yield* stopSteps(row.run_id, true);
          }),
        ),
      { discard: true, concurrency: STOP_CONCURRENCY },
    );
  }).pipe(untilStored, recovery.withPermit);
  const cancelRun = Effect.fn("WorkflowEngine.cancelRun")(function* (
    row: WorkflowStore.RunRow,
    reason: string | undefined,
    stopNow: boolean,
    only?: Parameters<typeof store.runEnded>[4],
  ) {
    const runId = row.run_id;
    if (row.ended_at !== null || cancelling.has(runId)) return false;
    const engine = versionOf(row)?.engine;
    cancelling.add(runId);
    const cancelled = yield* Effect.gen(function* () {
      const handedOver = handingOver.get(runId);
      if (handedOver !== undefined) yield* Deferred.await(handedOver);
      // Ended first, so nothing the run still does can be recorded as its outcome. A run that
      // finished in the meantime keeps its own ending, and its cleanup is its own. Not cut off
      // midway: the engine would go on with a cancelled run, or its parent wait forever.
      const endedNow = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const cancelled = yield* orUnsaved(
            store.runEnded(
              runId,
              "cancelled",
              reason ?? null,
              null,
              only,
              versionOf(row)?.definition.onCancel?.(runId),
            ),
          );
          if (!cancelled) return false;
          // The run is over. What an outage refuses from here on is left to the sweeps.
          yield* Effect.gen(function* () {
            if (engine !== undefined) yield* withEngine(engine.interrupt(runId));
            yield* ended(runId);
            yield* placesFreed;
          }).pipe(untilStored);
          return true;
        }),
      );
      if (endedNow && stopNow) yield* untilStored(stopSteps(runId, false));
      return endedNow;
    }).pipe(Effect.ensuring(Effect.sync(() => cancelling.delete(runId))));
    if (!cancelled || !stopNow) return cancelled;
    // What this run invoked was part of it.
    yield* Effect.forEach(
      yield* store.children(runId, "unfinished"),
      (child) => Effect.ignore(cancel(child.run_id, reason)),
      { discard: true },
    );
    // Waited for briefly, so the caller usually hears of a run that is cleaned up. A cleanup
    // can take minutes; it goes on by itself, and the sweep finishes one that is cut short.
    const cleanup = yield* Effect.forkIn(endCancelled({ ...row, detail: reason ?? null }), scope);
    yield* Fiber.join(cleanup).pipe(Effect.timeoutOption(CANCEL_WAITS));
    return true;
  });
  const cancel: Workflows["Service"]["cancel"] = Effect.fn("Workflows.cancel")(
    function* (runId, reason, at) {
      const row = yield* requireRun(runId);
      if (at?.from !== undefined && reason !== undefined && row.ended_at === null) {
        yield* orUnsaved(store.runFed(runId, at.from));
      }
      return yield* cancelRun(row, reason, true, { pausedAt: at?.pausedAt });
    },
  );
  const sayStopped: Workflows["Service"]["sayStopped"] = Effect.fn("Workflows.sayStopped")(
    function* (runId, step) {
      yield* requireRun(runId);
      // Its owner cannot know of a turn that a launch in flight records yet, or that it just did:
      // that one is asked to stop first.
      const known = link.inFlight.busy(runId, step) ? undefined : askedToStop.get(runId)?.get(step);
      return yield* store.stopSaid(runId, step, known);
    },
  );
  const cancelQueued: Workflows["Service"]["cancelQueued"] = Effect.fn("Workflows.cancelQueued")(
    function* (runId, reason) {
      const row = yield* requireRun(runId);
      // Asked again after a try that was cut short once the run had ended.
      if (row.ended_at !== null) {
        return row.status === "cancelled" && row.detail === (yield* secrets).text(reason);
      }
      const definition = versionOf(row)?.definition;
      // Without its version it begins nothing, whether or not it has its place.
      if (definition === undefined || definition.parked) {
        return yield* cancelRun(row, reason, true, { queued: "placed" });
      }
      // Nothing holds it back, so it can begin at any moment.
      if (definition.concurrency === undefined) return false;
      return yield* cancelRun(row, reason, true, { queued: true });
    },
  );

  const repeatSweep = (work: Effect.Effect<void>, interval: Duration.Duration) =>
    work.pipe(
      Effect.catchCause((cause) => Effect.logWarning("Workflow sweep failed", cause)),
      Effect.andThen(Effect.sleep(interval)),
      Effect.forever,
      Effect.forkScoped,
    );
  /** Puts right the runs cut off before on the versions `isKnown` says can run now. */
  const recover = (isKnown: (tag: string) => boolean) =>
    Option.match(cutOff, {
      onNone: () => Effect.void,
      onSome: (runs) =>
        runs.recover(isKnown).pipe(
          // Stored nowhere during an outage: it is done again once that is over.
          Effect.catchCauseIf(
            (cause) => !isOutageCause(cause),
            (cause) =>
              Effect.logWarning("The workflow runs cut off before could not be put right", cause),
          ),
          Effect.orDie,
        ),
    });
  const canRun = (tag: string) => {
    const version = versions().byTag.get(tag);
    return version !== undefined && !version.definition.parked;
  };
  /** The versions back since this engine is up, whose runs cut off before are still to put right. */
  const back = new Set<string>();
  // Kept until it is done, as an outage can end it after the change that brought them back.
  const recoverBack = Effect.gen(function* () {
    const tags = new Set([...back].filter(canRun));
    if (tags.size === 0) return;
    yield* recover((tag) => tags.has(tag));
    for (const tag of tags) back.delete(tag);
  });

  /** Works out all that follows from `startable`; the others are only there for their runs. */
  const versionsOf = Effect.fn("WorkflowEngine.versionsOf")(function* (
    startable: ReadonlyArray<WorkflowDefinition>,
    unknown: ReadonlyArray<WorkflowDefinition>,
    leaving: ReadonlyArray<Version>,
  ) {
    const newest = new Map<string, WorkflowDefinition>();
    for (const each of startable) {
      if ((newest.get(each.name)?.version ?? -Infinity) < each.version) newest.set(each.name, each);
    }
    const byTag = new Map<string, Version>(leaving.map((each) => [each.engine._tag, each]));
    for (const definition of [...startable, ...unknown]) {
      const tag = engineTag(definition);
      const before = current?.byTag.get(tag);
      const isSame =
        definition.fixed && !definition.parked && before !== undefined && !before.definition.parked;
      byTag.set(tag, {
        definition,
        engine: entities.get(tag) ?? engineWorkflow(definition),
        run: runnerOf(definition),
        code: isSame ? before.code : definition,
      });
    }
    const triggers = [...newest.values()].flatMap((definition) =>
      definition.triggers.map((trigger) => ({ definition, trigger })),
    );
    // A daily schedule saved under an id that followed its spelling keeps that id, for its next
    // time and for the keys of its runs: a time it has started is then not started again.
    const savedIds = yield* store.triggerIds;
    const triggerIds = new Map(
      triggers.flatMap(({ definition, trigger }) => {
        if (trigger.kind === "webhook") return [];
        const id = triggerKey(definition, trigger);
        if (trigger.kind !== "schedule" || savedIds.includes(id)) return [[id, id] as const];
        const prefix = `${definition.name}/`;
        const earlier = savedIds
          .filter(
            (saved) =>
              saved.startsWith(prefix) &&
              currentScheduleId(saved.slice(prefix.length)) === trigger.id,
          )
          .toSorted();
        return [[id, earlier[0] ?? id] as const];
      }),
    );
    const hooks = yield* Effect.forEach(
      triggers.flatMap(({ definition, trigger }) =>
        trigger.kind === "webhook" ? [{ definition, trigger }] : [],
      ),
      Effect.fnUntraced(function* ({ definition, trigger }) {
        const hookId = hookIdOf(definition.name, trigger.name);
        const token = yield* store.hookToken(hookId, yield* random.uuidV4());
        return {
          hookId,
          token,
          trigger,
          workflow: definition.name,
          name: trigger.name,
          path: `/api/hooks/${encodeURIComponent(hookId)}/${token}`,
        };
      }),
    );
    const made: Versions = {
      startable,
      newest,
      byTag,
      unknown: new Set(unknown.map(engineTag)),
      leaving: new Set(leaving.map(({ engine }) => engine._tag)),
      triggerIds,
      hooks,
      summaries: [...newest.values()].map(({ name, version, triggers, asks }) => ({
        name,
        version,
        triggers: triggers.map(triggerText),
        ...(Object.keys(asks).length === 0
          ? {}
          : { asks: Object.entries(asks).map(([kind, label]) => ({ kind, label })) }),
      })),
    };
    return made;
  });

  // Every version the cluster was told of. It cannot be told that one went, or changed: it is told
  // of each once, and asks here what to run.
  const entities = new Map<string, EngineWorkflow>();
  const register = Effect.fnUntraced(function* ({ engine }: Version) {
    const tag = engine._tag;
    if (entities.has(tag)) return;
    const version = () => current?.byTag.get(tag);
    const entityScope = yield* Scope.fork(entitiesScope);
    yield* (
      cluster
        .register(engine, (payload, runId) =>
          Effect.suspend(() => {
            const began = version();
            if (began === undefined) return rest;
            // Once old it stays so, whatever comes back: a step that began would be cut.
            let wasReplaced = false;
            const isOld = () => (wasReplaced ||= version()?.code !== began.code);
            return Effect.onExit(began.run(payload, runId, isOld), () =>
              wasReplaced ? goOn(engine, runId) : Effect.void,
            );
          }),
        )
        // The scope innermost: `registering` holds the engine's own, which would close it too soon.
        .pipe(Effect.provideService(Scope.Scope, entityScope), Effect.provideContext(registering))
    );
    entities.set(tag, engine);
  });
  /** Has a run that comes to rest here begin its body again at once; the sweep would, in a while. */
  const goOn = (engine: EngineWorkflow, runId: string) =>
    withEngine(engine.poll(runId)).pipe(
      Effect.repeat({
        until: (result) => Option.isSome(result) && isAtRest(result.value),
        schedule: Schedule.spaced(RESUME_LOOK_EVERY),
        times: RESUME_LOOKS,
      }),
      Effect.flatMap((result) =>
        Option.isSome(result) && isAtRest(result.value)
          ? withEngine(engine.resume(runId))
          : Effect.void,
      ),
      Effect.forkIn(scope),
    );

  // A schedule taken out and put back is new again: its first run is one interval away. What is
  // stored of the others goes with the change, so both are made or neither is.
  const change = Effect.fnUntraced(function* (next: Versions) {
    const mayExist = yield* MayExist;
    const unread = (yield* store.triggerIds).filter((id) => mayExist(id.split("/")[0]!));
    yield* store.triggersKeep([...next.triggerIds.values(), ...unread]);
    current = next;
  }, Effect.uninterruptible);

  const stillNeeded = Effect.map(
    Effect.all([store.unfinished, store.runsToEnd(END_STEP, END_TRIES)]),
    ([open, ending]) => [
      ...open,
      ...ending
        .filter((row) => versionOf(row)?.definition.onEnd !== undefined)
        .map((row) => ({ workflow: row.workflow, version: Number(row.version) })),
    ],
  );
  /** Lets go of the versions taken away that no run is on any more. */
  const leave = Effect.gen(function* () {
    // Looked at before the runs: a start that is over by now has stored its own.
    const idle = [...versions().leaving].filter((tag) => !starting.has(tag));
    if (idle.length === 0) return;
    const needed = new Set(
      (yield* stillNeeded).map(({ workflow, version }) => engineTag({ name: workflow, version })),
    );
    const now = versions();
    const isGone = (tag: string) => idle.includes(tag) && !needed.has(tag);
    current = {
      ...now,
      byTag: new Map([...now.byTag].filter(([tag]) => !isGone(tag))),
      leaving: new Set([...now.leaving].filter((tag) => !isGone(tag))),
    };
  }).pipe(changing.withPermits(1));

  const live = LiveVersions.of({
    replace: Effect.fn("WorkflowEngine.replace")(function* (definitions) {
      yield* Effect.gen(function* () {
        const before = versions();
        const wanted = new Set(definitions.map(engineTag));
        const others = [...before.byTag].filter(([tag]) => !wanted.has(tag));
        const next = yield* versionsOf(
          definitions,
          others.flatMap(([tag, { definition }]) => (before.unknown.has(tag) ? [definition] : [])),
          others.flatMap(([tag, version]) => (before.unknown.has(tag) ? [] : [version])),
        );
        yield* Effect.forEach(next.byTag.values(), register, { discard: true });
        yield* change(next);
        for (const tag of next.byTag.keys()) {
          if (before.byTag.get(tag)?.definition.parked && canRun(tag)) back.add(tag);
        }
      }).pipe(changing.withPermits(1));
      // As an engine that starts does: what is due, and the runs that waited for a version.
      yield* Effect.forkIn(Effect.ignoreCause(sweep), scope);
    }),
    tags: Effect.sync(
      () => new Set([...versions().startable.map(engineTag), ...versions().leaving]),
    ),
  });

  // Steps can reach the engine from here on, and none runs before.
  link.current = {
    // A retried step sends its numbered signals again; to its code they were delivered.
    signal: (address, value, options) =>
      signal(address, value, options).pipe(
        Effect.map((delivery) => (delivery === "already_delivered" ? "delivered" : delivery)),
        // Only an answer that `refusesLate` is, and code does not send one.
        Effect.catchTags({ WorkflowAnswerHeldError: Effect.die }),
      ),
    signalAll,
    start,
    ended,
    watchTurn,
    placeAsked: Effect.fn("WorkflowEngine.placeAsked")(function* (place) {
      const asked = yield* store.placeAsked(place);
      yield* placesTaken(asked.given);
      if (asked.held) yield* placeWake(place.runId, place.name);
      return asked.held;
    }),
    placeLeft: Effect.fn("WorkflowEngine.placeLeft")(function* (runId, name) {
      yield* store.placeLeft(runId, name);
      yield* placesFreed;
    }),
    placesFreed,
    cancel: (runId, reason, from) => cancel(runId, reason, { from }),
    withdraw,
    list: Effect.fn("WorkflowEngine.list")(function* (filter) {
      if (filter.before !== undefined && (yield* store.run(filter.before)) === undefined) {
        return yield* Effect.die(new Error(`runs' \`before\` names no run: ${filter.before}.`));
      }
      return (yield* store.runsWhere(filter)).map((row) => ({
        id: row.run_id,
        workflow: row.workflow,
        key: row.idempotency_key,
        title: row.title,
        status: row.status,
        detail: row.detail,
        tags: WorkflowStore.jsonValue(row.tags_json) as ReadonlyArray<string>,
        subject: row.subject_json === null ? null : WorkflowStore.subjectOf(row.subject_json),
        startedAt: row.started_at,
        endedAt: row.ended_at,
      }));
    }),
  };

  const first = yield* versionsOf(definitions, unknownDefinitions, []);
  yield* change(first);
  yield* Effect.forEach(first.byTag.values(), register, { discard: true });
  yield* recover(canRun);
  // Definition-dependent work needs loaded workflows. Pending stops only need the store.
  if (first.byTag.size > 0) yield* repeatSweep(sweep, SWEEP_EVERY);
  yield* repeatSweep(recoverCancels, STOP_RETRY_EVERY);

  const service = Workflows.of({
    start,
    hooks: Effect.sync(() =>
      versions().hooks.map(({ workflow, name, path }) => ({ workflow, name, path })),
    ),
    // A cancelled run whose cleanup has not worked yet still needs its version to run it.
    unfinished: stillNeeded,
    pausedForPerson: pausedForPerson(),
    deliver,
    signal,
    answer,
    resume,
    cancel,
    sayStopped,
    cancelQueued,
    withdraw,
    get: Effect.fn("Workflows.get")(function* (runId) {
      const row = yield* requireRun(runId);
      const steps = yield* store.steps(runId);
      const children = yield* store.children(runId, "all", "preview");
      const mask = yield* secrets;
      const pausedBelow = (yield* pausedForPerson(runId)).map(({ step, workflow, runId }) => ({
        step,
        workflow,
        runId,
      }));
      return {
        run: toRun(row, mask),
        references: yield* store.references(runId),
        questions: yield* questionsOf(yield* store.requestsOf([runId])),
        ...(children.length === 0 ? {} : { children: yield* toRuns(children) }),
        ...(pausedBelow.length === 0 ? {} : { pausedBelow }),
        steps: steps.map((step) => ({
          name: step.name,
          kind: step.kind,
          status: step.status,
          attempts: Number(step.attempts),
          detail: step.detail === null ? null : mask.text(step.detail),
          ...(step.failure_json === null
            ? {}
            : Option.match(decodeFailure(step.failure_json), {
                onNone: () => ({}),
                onSome: (failure) => ({ failure: KnownSecrets.maskedFailure(mask, failure) }),
              })),
          threadId: step.thread_id,
          environmentId: step.environment_id,
          result:
            step.result_json === null ? null : mask.json(WorkflowStore.jsonValue(step.result_json)),
          said: step.said === null ? null : mask.text(step.said),
          ...(step.ahead === null ? {} : { ahead: Number(step.ahead) }),
          startedAt: step.started_at,
          endedAt: step.ended_at,
        })),
      };
    }),
    list: Effect.fn("Workflows.list")(function* (filter) {
      if (filter?.before !== undefined || filter?.limit !== undefined) {
        if (filter.before !== undefined && (yield* store.run(filter.before)) === undefined) {
          return yield* new WorkflowInputError({
            problem: `No run ${filter.before} to list after.`,
          });
        }
        // One ordered list, so a page ends where the next begins. As in `yunoo workflow list`, a
        // skipped run no other run invoked is listed only when asked for by status.
        const rows = yield* store.runsWhere({
          status: filter.status,
          tag: filter.tag,
          subject: filter.subject,
          before: filter.before,
          limit: filter.limit,
          skippedTopLevel: filter.status === undefined ? false : undefined,
        });
        return yield* toRuns(rows);
      }
      if (filter?.tag === undefined && filter?.subject === undefined)
        return yield* toRuns(yield* store.runs(filter?.status));
      const where = { status: filter.status, tag: filter.tag, subject: filter.subject };
      if (filter.status !== undefined) return yield* toRuns(yield* store.runsWhere(where));
      // Skipped runs are counted apart, as in the unfiltered list, so they cannot push out the rest.
      const rows = [
        ...(yield* store.runsWhere({ ...where, skippedTopLevel: false })),
        ...(yield* store.runsWhere({ ...where, skippedTopLevel: true })),
      ];
      // The two reads are separate, so a run that turned skipped between them can be in both.
      return yield* toRuns(
        [...new Map(rows.map((row) => [row.run_id, row])).values()].toSorted((a, b) =>
          b.started_at.localeCompare(a.started_at),
        ),
      );
    }),
    about: Effect.fn("Workflows.about")(function* (item) {
      // Keyed as the subject was kept, so an item named without its address is found too.
      const identity =
        item.issue !== undefined
          ? issueReference(item.issue)
          : item.pullRequest !== undefined
            ? pullRequestReferenceOf(item.pullRequest, { url: item.subject })
            : undefined;
      // Each partition is capped on its own, as in `list`, so skipped runs cannot push out the rest.
      const newestFirst = (left: { started_at: string }, right: { started_at: string }) =>
        right.started_at.localeCompare(left.started_at);
      const found = [];
      for (const skippedTopLevel of [false, true]) {
        const rows = [
          ...(yield* store.runsWhere({ subject: item.subject, skippedTopLevel })),
          ...(identity === undefined
            ? []
            : yield* store.runsWhere({
                subject: { kind: identity.kind, key: identity.key },
                skippedTopLevel,
              })),
        ];
        found.push(
          ...[...new Map(rows.map((row) => [row.run_id, row])).values()]
            .toSorted(newestFirst)
            .slice(0, 500),
        );
      }
      // The two lookups are separate reads, so a run that turned skipped between them can be in both.
      const runs = yield* toRuns(
        [...new Map(found.map((row) => [row.run_id, row])).values()].toSorted(newestFirst),
      );
      const about = new Set(runs.map((run) => run.runId));
      const open = yield* questions;
      return { runs, questions: open.filter((question) => about.has(question.runId)) };
    }),
    history: Effect.fn("Workflows.history")(function* (input) {
      const limit = input.limit ?? HISTORY_PAGE;
      const until = placeOf(input.until);
      // One more than asked, so a page knows whether another follows.
      const found = yield* store.runsBetween({
        workflow: input.workflow,
        before: placeOf(input.before),
        until,
        withSkipped: input.withSkipped === true,
        limit: limit + 1,
      });
      // Half of a page that is full, so the next runs do not cut it again one by one.
      const entries = yield* toRuns(
        found.slice(0, until !== null && found.length > limit ? Math.ceil(limit / 2) : limit),
      );
      const last = entries.at(-1);
      return {
        entries,
        next:
          found.length > entries.length && last !== undefined ? workflowHistoryPlace(last) : null,
        skipped: yield* store.skippedOf(input.workflow),
      };
    }),
    waitFor: Effect.fn("Workflows.waitFor")(function* (runId, done) {
      // Subscribed before the first look, so a change in between is not missed.
      const changes = yield* PubSub.subscribe(store.changes);
      while (true) {
        const row = yield* store.run(runId);
        const run = row === undefined ? undefined : toRun(row, yield* secrets);
        if (run !== undefined && done(run)) return run;
        yield* Effect.repeat(PubSub.take(changes), { until: (changed) => changed === runId });
      }
    }, Effect.scoped),
    questions,
    counts,
    stored: Effect.fn("Workflows.stored")(function* (prefix) {
      const mask = yield* secrets;
      return (yield* keyValues.list(prefix)).map((row) => ({
        key: mask.text(row.key),
        value: mask.json(WorkflowStore.jsonValue(row.valueJson)),
      }));
    }),
    storeSet: Effect.fn("Workflows.storeSet")(function* (key, value) {
      // Read with its secrets withheld, a value sent back would replace them with the mark.
      if (key.includes(WITHHELD)) return yield* withheldKey;
      if (WorkflowStore.jsonText(value).includes(WITHHELD)) {
        return yield* new WorkflowInputError({
          problem: `The value has ${WITHHELD} in it, which stands for a secret this server does not show. Nothing was saved. Put the real text there, then set the value again.`,
        });
      }
      yield* keyValues.set(key, WorkflowStore.jsonText(value));
    }),
    storeDelete: Effect.fn("Workflows.storeDelete")(function* (key) {
      if (key.includes(WITHHELD)) return yield* withheldKey;
      yield* keyValues.delete(key);
    }),
    watch,
    sweep: Effect.all([sweep, recoverCancels], { concurrency: 2, discard: true }),
  });
  const made: Context.Context<Workflows> = Context.make(Workflows, service);
  // Started with nothing, it has no cluster to run anything on.
  return first.byTag.size === 0 ? made : Context.add(made, LiveVersions, live);
});

/**
 * The engine gives up on a step's result it cannot store, and the run is stuck until a restart: its
 * journal waits like the run's own writes.
 */
const layerJournal = Layer.effect(
  MessageStorage.MessageStorage,
  Effect.gen(function* () {
    const { through } = yield* StorageWaits;
    const waits = yield* LiveWaits;
    const journal = yield* SqlMessageStorage.makeEncoded();
    return yield* MessageStorage.makeEncoded({
      ...journal,
      // Read again at the next poll: an outage is said once, and not at each of them.
      unprocessedMessages: (...asked) =>
        journal
          .unprocessedMessages(...asked)
          .pipe(Effect.catchIf(isOutage, () => Effect.succeed([]))),
      saveEnvelope: (asked) => {
        const { envelope } = asked;
        const save = stored(journal.saveEnvelope(asked));
        return envelope._tag === "Request" && envelope.tag === "deferred"
          ? waits.saving(envelope.address.entityId, save)
          : save;
      },
      saveReply: (reply) => through(journal.saveReply(reply)),
    });
  }),
).pipe(Layer.provide(Snowflake.layerGenerator));

/**
 * The locks are kept in memory: there is one runner, and an outage would make it lose them with the
 * runs they hold. The database numbers each start, so that one right after a stop gives its messages
 * ids of their own. A start after a crash takes the same number again, but at a later time, which
 * the ids carry too.
 */
const layerRunnerStorage = Layer.effect(
  RunnerStorage.RunnerStorage,
  Effect.gen(function* () {
    const numbered = yield* RunnerStorage.RunnerStorage;
    const kept = yield* RunnerStorage.makeMemory;
    return RunnerStorage.RunnerStorage.of({
      ...kept,
      register: Effect.fnUntraced(function* (runner, healthy) {
        yield* kept.register(runner, healthy);
        return yield* numbered.register(runner, healthy);
      }),
      unregister: Effect.fnUntraced(function* (address) {
        yield* kept.unregister(address);
        yield* numbered.unregister(address);
      }),
    });
  }),
).pipe(Layer.provide(Layer.orDie(SqlRunnerStorage.layer)));

/** `SingleRunner.layer`, which takes no storage of its own, on the two above. */
const layerRunner = Sharding.layer.pipe(
  Layer.provideMerge(Runners.layerNoop),
  Layer.provideMerge(layerJournal),
  Layer.provide([layerRunnerStorage, RunnerHealth.layerNoop]),
  Layer.provide(ShardingConfig.layerFromEnv()),
);

/**
 * The versions that runs not over yet are on and that `definitions` lack. When they cannot be read
 * no engine starts, as it would end these runs for good (see `parked`).
 */
const unknownTo = Effect.fn("WorkflowEngine.unknownTo")(function* (
  definitions: ReadonlyArray<WorkflowDefinition>,
) {
  const sql = yield* SqlClient.SqlClient;
  const known = new Set(definitions.map(engineTag));
  const runs = yield* sql<{ name: string; version: number }>`
    SELECT DISTINCT workflow AS name, version FROM workflow_runs WHERE ended_at IS NULL
  `;
  return runs.filter((run) => !known.has(engineTag(run))).map(parked);
});

/**
 * The workflow service with these definitions registered, on the SQLite database provided to it.
 * Only one process may run this layer against a database.
 */
export const layer = (
  definitions: ReadonlyArray<WorkflowDefinition>,
  store: typeof WorkflowStore.layer = WorkflowStore.layer,
) =>
  Layer.unwrap(
    Effect.map(unknownTo(definitions), (unknown) => layerWith(definitions, unknown, store)),
  );
const layerWith = (
  definitions: ReadonlyArray<WorkflowDefinition>,
  unknownDefinitions: ReadonlyArray<WorkflowDefinition>,
  store: typeof WorkflowStore.layer,
) => {
  return Layer.effectContext(make(definitions, unknownDefinitions)).pipe(
    Layer.provide(store),
    Layer.provide(Layer.merge(layerKeyValues, layerEngineLink)),
    Layer.provide(
      definitions.length + unknownDefinitions.length === 0
        ? WorkflowEngine.layerMemory
        : ClusterWorkflowEngine.layer.pipe(
            // Merged so the sweep can prune ended runs' journals from the same storage.
            Layer.provideMerge(layerRunner),
          ),
    ),
    Layer.provide(Layer.merge(layerStorageWaits, layerLiveWaits)),
    Layer.provide(Layer.succeed(SqlClient.SafeIntegers, true)),
    // Engine fibers fork from this build, so polls, activities and their store calls are all marked.
    Layer.provide(Layer.succeed(References.TracerSpanAnnotations, routineSpan)),
  );
};
