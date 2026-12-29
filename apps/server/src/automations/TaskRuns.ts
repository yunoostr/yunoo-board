// The runs of the automations that hold a scheduled task: the task's own scheduler starts them,
// each under the key its send always had, and follows them until the prompt is sent.
import { type AutomationId, AutomationPromptResult, type ThreadId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Workflows from "../workflows/Workflows.ts";
import * as Automations from "./Automations.ts";
import { promptIn } from "./taskStore.ts";

/** A task's prompt was not sent, and why. */
export class TaskNotSentError extends Schema.TaggedError<TaskNotSentError>()("TaskNotSentError", {
  message: Schema.String,
  /** Its run is not over: a person can still make it go on, and send. */
  isPaused: Schema.optionalKey(Schema.Boolean),
}) {}

/** Nothing could start the run for now. It was not started, so its time is still to come. */
export class TaskCannotStartError extends Schema.TaggedError<TaskCannotStartError>()(
  "TaskCannotStartError",
  { message: Schema.String },
) {}

/** The task was paused before the run was stored: it started nothing, and nothing is to be sent. */
export class TaskPausedError extends Schema.TaggedError<TaskPausedError>()("TaskPausedError", {
  message: Schema.String,
}) {}

export interface TaskStart {
  readonly automationId: AutomationId;
  /** One key is one run and one message, however often it is started. */
  readonly key: string;
  /** What started it, for the run's steps and its history. */
  readonly trigger: Readonly<Record<string, Schema.Json>>;
  /** Not a person's: a pause that comes before the run is stored keeps it from starting. */
  readonly unlessPaused?: boolean;
}

export class TaskRuns extends Context.Service<
  TaskRuns,
  {
    /** Starts the run of `key`, or finds the one it has, and gives its id. */
    readonly start: (
      input: TaskStart,
    ) => Effect.Effect<string, TaskCannotStartError | TaskNotSentError | TaskPausedError>;
    /**
     * The thread the run sent the prompt to, once it did; null when it ends without sending. One
     * that pauses on a failure only a person can help with did not send either.
     */
    readonly sent: (
      automationId: AutomationId,
      runId: string,
    ) => Effect.Effect<ThreadId | null, TaskNotSentError>;
    /** The run started under one of these keys. */
    readonly find: (
      automationId: AutomationId,
      keys: ReadonlyArray<string>,
    ) => Effect.Effect<{ readonly runId: string; readonly key: string } | undefined>;
    /**
     * Whether a run of it is still at work, such as in a bot's step. One paused on a failure waits
     * for a person, and lets the next ones go.
     */
    readonly isGoing: (automationId: AutomationId) => Effect.Effect<boolean>;
    /** Stops what has not ended, for a task that is deleted. */
    readonly stop: (automationId: AutomationId) => Effect.Effect<void>;
  }
>()("yunoo/automations/TaskRuns") {}

/** Published or started a moment ago, the engine may still be taking the version in. */
const START_RETRIED_FOR = Duration.seconds(20);
/** The prompt can be sent long before the run ends, and only an end is told. */
const LOOK_EVERY = Schedule.min([
  Schedule.exponential("250 millis", 1.5),
  Schedule.spaced("5 seconds"),
]);

const StepRow = Schema.Struct({
  status: Schema.String,
  detail: Schema.NullOr(Schema.String),
  result: Schema.NullOr(Schema.fromJsonString(AutomationPromptResult)),
});
const decodeStep = Schema.decodeUnknownEffect(Schema.Array(StepRow));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const workflows = yield* Workflows.Workflows;
  const automations = yield* Automations.Automations;

  const unfinished = (id: AutomationId, where = sql``) =>
    sql<{ readonly runId: string }>`
      SELECT run_id AS "runId" FROM workflow_runs
      WHERE workflow = ${Automations.workflowName(id)} AND ended_at IS NULL ${where}
    `.pipe(Effect.orElseSucceed(() => []));

  const runOf = (id: AutomationId, keys: ReadonlyArray<string>) =>
    sql<{ readonly runId: string; readonly key: string }>`
      SELECT run_id AS "runId", idempotency_key AS "key" FROM workflow_runs
      WHERE workflow = ${Automations.workflowName(id)} AND idempotency_key IN ${sql.in(keys)}
      LIMIT 1
    `.pipe(Effect.map(([run]) => run));

  /** What the step that sends the prompt did so far; undefined while it did not end. */
  const promptOf = Effect.fnUntraced(function* (id: AutomationId, runId: string) {
    const [run] = yield* sql<{ readonly version: number }>`
      SELECT version FROM workflow_runs WHERE run_id = ${runId}
    `;
    const graph = run === undefined ? Option.none() : yield* automations.version(id, run.version);
    const step = Option.isNone(graph) ? undefined : promptIn(graph.value);
    if (step === undefined) return undefined;
    const [row] = yield* sql`
      SELECT status, detail, CASE WHEN status = 'completed' THEN result_json END AS "result"
      FROM workflow_steps WHERE run_id = ${runId} AND name = ${step.id}
    `.pipe(Effect.flatMap(decodeStep));
    return row;
  });

  /** Fails once the automation was paused since the first look, even if it is on again by now. */
  const stillOn = (id: AutomationId) => {
    let since: string | null | undefined;
    return Effect.gen(function* () {
      const [on] = yield* sql<{ readonly at: string | null }>`
        SELECT turned_on_at AS "at" FROM automations WHERE automation_id = ${id} AND enabled = 1
      `;
      if (on !== undefined && (since === undefined || since === on.at)) {
        since = on.at;
        return;
      }
      return yield* new TaskPausedError({ message: "The task was paused before it started." });
    });
  };

  return TaskRuns.of({
    start: Effect.fn("TaskRuns.start")(function* ({ automationId, key, trigger, unlessPaused }) {
      const stored = workflows.start(
        Automations.workflowName(automationId),
        { trigger },
        { idempotencyKey: key, from: "own" },
      );
      // Looked at before each try: they go on for a while, and a pause can come between two.
      const { runId } = yield* (
        unlessPaused === true
          ? automations.tasks.starting(automationId)(Effect.andThen(stillOn(automationId), stored))
          : stored
      ).pipe(
        // Starting again, the engine can also be stopped halfway: the key keeps it one run.
        Effect.sandbox,
        Effect.retry({
          schedule: Schedule.spaced("250 millis").pipe(
            Schedule.upTo({ duration: START_RETRIED_FOR }),
          ),
          while: (cause) => {
            const tag = Option.getOrUndefined(Cause.findErrorOption(cause))?._tag;
            return tag !== "WorkflowInputError" && tag !== "TaskPausedError";
          },
        }),
        Effect.catch((cause) =>
          Effect.gen(function* () {
            // Written down before it was refused, it goes on once it can: that is the run.
            const run = yield* runOf(automationId, [key]).pipe(Effect.orDie);
            if (run !== undefined) return run;
            const refusal = Option.getOrUndefined(Cause.findErrorOption(cause));
            if (refusal?._tag === "TaskPausedError") return yield* refusal;
            yield* Effect.logWarning("A scheduled task's run did not start", {
              automationId,
              cause,
            });
            if (refusal?._tag === "WorkflowInputError" && refusal.final === true) {
              return yield* new TaskNotSentError({ message: refusal.message });
            }
            return yield* new TaskCannotStartError({
              message: "It could not start for now. Yunoo tries again by itself.",
            });
          }),
        ),
      );
      return runId;
    }),

    sent: Effect.fn("TaskRuns.sent")(function* (automationId, runId) {
      const look = promptOf(automationId, runId).pipe(Effect.orElseSucceed(() => undefined));
      const isDone = (step: Effect.Success<typeof look>) =>
        step?.status === "completed" || step?.status === "failed";
      const ended = workflows.waitFor(
        runId,
        // An approval or a wait is no pause, and one the engine tries again by itself goes on.
        (run) => run.endedAt !== null || (run.status === "paused" && run.resumesAt === null),
      );
      const run = yield* Effect.raceFirst(
        Effect.as(look.pipe(Effect.repeat({ schedule: LOOK_EVERY, until: isDone })), null),
        ended,
      );
      const step = yield* look;
      if (step?.status === "completed") return step.result?.threadId ?? null;
      if (step?.status === "failed") {
        return yield* new TaskNotSentError({ message: step.detail ?? "The run failed." });
      }
      // It came to its end by a way that does not send, as a condition can decide.
      if (run === null || run.status === "completed") return null;
      return yield* new TaskNotSentError({
        message: run.detail ?? "The run stopped before it sent the prompt.",
        ...(run.endedAt === null ? { isPaused: true } : {}),
      });
    }),

    find: Effect.fn("TaskRuns.find")((automationId, keys) =>
      Effect.orElseSucceed(runOf(automationId, keys), () => undefined),
    ),

    isGoing: Effect.fn("TaskRuns.isGoing")((automationId) =>
      Effect.map(unfinished(automationId, sql`AND status != 'paused'`), (runs) => runs.length > 0),
    ),

    stop: Effect.fn("TaskRuns.stop")(function* (automationId) {
      for (const { runId } of yield* unfinished(automationId)) {
        yield* workflows
          .cancel(runId, "The scheduled task was deleted.")
          .pipe(Effect.ignore({ log: true }));
      }
    }),
  });
});

export const layer = Layer.effect(TaskRuns, make);
