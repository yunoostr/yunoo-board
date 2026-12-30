// How the step of an automation that holds a scheduled task sends the task's prompt: to the thread
// the task keeps or to a new one, under the task's own id.
import {
  type AutomationId,
  type AutomationStep,
  AutomationStorageError,
  type BotId,
  CommandId,
  MessageId,
  ScheduledTask,
  scheduledTaskPromptOf,
  type ThreadId,
  SpaceId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { OrchestratorThreadMovedError } from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as taskLaunch from "../scheduledTasks/taskLaunch.ts";
import { iso } from "../scheduledTasks/taskRow.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import type { StepFailure } from "../workflows/workflow.ts";
import { AutomationInbox } from "./AutomationInbox.ts";
import { Automations } from "./Automations.ts";
import { stepFailure } from "./stepFailures.ts";
import { type StoredTask, TASK_KEY } from "./taskStore.ts";

export type PromptStep = Extract<AutomationStep, { readonly type: "prompt" }>;

export class AutomationTasks extends Context.Service<
  AutomationTasks,
  {
    /** The thread the task keeps; null before its first run, and for a step that opens one a run. */
    readonly threadFor: (
      automationId: AutomationId,
      step: PromptStep,
    ) => Effect.Effect<ThreadId | null, StepFailure>;
    /**
     * Sends what `step` says to `threadId`, or to a thread it opens. Asked again for the same run,
     * step and thread, it sends nothing more and gives the same thread.
     */
    readonly send: (input: {
      readonly automationId: AutomationId;
      readonly runId: string;
      readonly step: PromptStep;
      readonly threadId: ThreadId | null;
      /**
       * The prompt with what a call gave filled in, and the bot that wrote it if one did; the
       * step's own when absent.
       */
      readonly filledIn?:
        | { readonly prompt: string; readonly promptBy?: BotId | undefined }
        | undefined;
    }) => Effect.Effect<ThreadId, StepFailure>;
  }
>()("yunoo/automations/AutomationTasks") {}

const isBotGone = Schema.is(taskLaunch.ScheduledTaskBotGoneError);
const isKeptBack = Schema.is(taskLaunch.ScheduledTaskKeptBackError);
const isThreadMoved = Schema.is(OrchestratorThreadMovedError);

const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: ScheduledTask.fields.id,
      threadId: ScheduledTask.fields.threadId,
      createdBy: ScheduledTask.fields.createdBy,
      creationSource: ScheduledTask.fields.creationSource,
      takenAt: Schema.NullOr(Schema.String),
      spaceId: Schema.NullOr(SpaceId),
    }),
  ),
);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const automations = yield* Automations;
  const inbox = yield* AutomationInbox;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const secrets = yield* KnownSecrets.mask;
  const launch = yield* taskLaunch.make;

  const readFailed = (cause: AutomationStorageError["cause"]) =>
    stepFailure(new AutomationStorageError({ operation: "read", cause }).message, {
      code: "failed",
    });
  const taskOf = Effect.fn("AutomationTasks.taskOf")(function* (id: AutomationId) {
    const [task] = yield* sql`
      SELECT t.task_id AS "id", t.thread_id AS "threadId", t.created_by AS "createdBy",
        t.creation_source AS "creationSource", t.taken_at AS "takenAt", a.space_id AS "spaceId"
      FROM automation_tasks t JOIN automations a ON a.automation_id = t.automation_id
      WHERE t.automation_id = ${id}
    `.pipe(Effect.flatMap(decodeRows), Effect.catch(readFailed));
    if (task !== undefined) return task;
    return yield* stepFailure("This automation is not a scheduled task.", { code: "failed" });
  });

  /** A thread that was deleted before it was bound took no task with it: it does here. */
  const bind = Effect.fn("AutomationTasks.bind")(
    function* (taskId: string, project: string, threadId: ThreadId) {
      yield* automations.tasks.change(taskId, (task) =>
        Effect.succeed(
          task === undefined ||
            task.row.thread_id !== null ||
            task.row.thread_mode === "new_thread" ||
            task.row.project_id !== project
            ? undefined
            : { ...task.row, thread_id: threadId },
        ),
      );
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null || shell.deletedAt != null) {
        yield* automations.tasks.remove(({ row }) => row.thread_id === threadId);
      }
      yield* automations.taskTouched;
    },
    // Its run started the thread already, so a write that fails only costs the binding.
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not bind a scheduled task to its first thread.", cause),
    ),
  );

  /**
   * Every later run would fail the same way: the task is paused, and its owner told why. One that
   * was given another prompt, bot or thread meanwhile goes on.
   */
  const pause = Effect.fn("AutomationTasks.pause")(
    function* (
      input: { readonly automationId: AutomationId; readonly runId: string; readonly step: string },
      taskId: string,
      reason: string,
      isSame: (task: StoredTask) => boolean,
    ) {
      const now = yield* DateTime.now;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const { isWritten, task } = yield* automations.tasks.change(taskId, (known) =>
            Effect.succeed(
              known !== undefined && known.row.enabled === 1 && isSame(known)
                ? { ...known.row, enabled: 0, next_run_at: null, updated_at: iso(now) }
                : undefined,
            ),
          );
          if (!isWritten || task === undefined) return;
          yield* inbox.put({
            ...input,
            entry: { kind: "message", text: (yield* secrets).text(reason) },
          });
        }),
      );
      yield* automations.touched;
      yield* automations.taskTouched;
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not pause a scheduled task that cannot run any more", cause),
    ),
  );

  return AutomationTasks.of({
    threadFor: Effect.fn("AutomationTasks.threadFor")((automationId, step) =>
      Effect.map(taskOf(automationId), (task) =>
        step.threadMode === "new_thread" ? null : task.threadId,
      ),
    ),
    send: Effect.fn("AutomationTasks.send")(
      function* ({ automationId, filledIn, runId, step, threadId }) {
        const { spaceId, takenAt, ...task } = yield* taskOf(automationId);
        const settings = scheduledTaskPromptOf(step);
        if (settings === null) {
          return yield* stepFailure("Some of its settings need a newer version of Yunoo.", {
            code: "unsupported",
          });
        }
        const [run] = yield* sql<{ readonly key: string; readonly startedAt: string }>`
          SELECT idempotency_key AS "key", started_at AS "startedAt"
          FROM workflow_runs WHERE run_id = ${runId}
        `.pipe(Effect.catch(readFailed));
        if (run !== undefined && takenAt !== null && run.startedAt < takenAt) {
          return yield* stepFailure(
            "An earlier version of Yunoo ran this task since, so this run no longer sends.",
            { code: "failed" },
          );
        }
        const { bot, project, threadTitle, ...rest } = settings;
        const writtenBy =
          filledIn?.promptBy ??
          (yield* automations.tasks
            .writerOf(automationId, rest.prompt)
            .pipe(Effect.catch(readFailed)));
        // The scheduler's own key is the one it had before automations held tasks: sent under it
        // by an earlier Yunoo, a message is not sent again here, nor the other way round.
        const key = run?.key.startsWith(TASK_KEY)
          ? run.key.slice(TASK_KEY.length)
          : `automation:${runId}:${step.id}`;
        const sent = yield* Effect.exit(
          launch.send(
            {
              ...task,
              ...rest,
              ...(filledIn === undefined ? {} : { prompt: filledIn.prompt }),
              writtenBy,
              title: threadTitle,
              projectId: project,
              threadId,
              ...(bot === undefined ? {} : { botId: bot }),
              ...(spaceId === null ? {} : { spaceId }),
            },
            {
              commandId: CommandId.make(`${TASK_KEY}${key}`),
              messageId: MessageId.make(`scheduled-task-message:${key}`),
            },
            (opened) => bind(task.id, project, opened),
          ),
        );
        if (sent._tag === "Success") return sent.value;
        if (Cause.hasInterruptsOnly(sent.cause)) return yield* Effect.interrupt;
        const failure = Cause.squash(sent.cause);
        const reason = taskLaunch.dispatchErrorMessage(sent.cause);
        const at = { automationId, runId, step: step.id };
        if (isBotGone(failure)) {
          yield* pause(at, task.id, reason, ({ row }) => row.bot_id === (bot ?? null));
        } else if (isKeptBack(failure)) {
          yield* pause(
            at,
            task.id,
            reason,
            ({ row }) =>
              row.prompt === rest.prompt &&
              row.bot_id === (bot ?? null) &&
              row.project_id === project &&
              row.thread_id === threadId,
          );
        } else if (isThreadMoved(failure) && failure.state === "departed") {
          yield* pause(at, task.id, reason, ({ row }) => row.thread_id === threadId);
        }
        return yield* stepFailure(reason, { code: "failed" });
      },
      // A defect is no reason to leave the run waiting: its next time comes round as it did.
      Effect.catchDefect((defect) =>
        stepFailure(taskLaunch.errorMessage(defect), { code: "failed" }),
      ),
    ),
  });
});

export const layer = Layer.effect(AutomationTasks, make);
