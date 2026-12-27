// What an automation made of a scheduled task has beside its graph, and how its step sends the
// task's prompt: as the scheduler does, under the task's own id.
import {
  type AutomationId,
  type AutomationStep,
  AutomationStorageError,
  CommandId,
  MessageId,
  ScheduledTask,
  scheduledTaskPromptOf,
  type ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as taskLaunch from "../scheduledTasks/taskLaunch.ts";
import { StepFailure } from "../workflows/workflow.ts";
import { stepFailure } from "./stepFailures.ts";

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
    }) => Effect.Effect<ThreadId, StepFailure>;
  }
>()("yunoo/automations/AutomationTasks") {}

const isStepFailure = Schema.is(StepFailure);
const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: ScheduledTask.fields.id,
      threadId: ScheduledTask.fields.threadId,
      createdBy: ScheduledTask.fields.createdBy,
      creationSource: ScheduledTask.fields.creationSource,
    }),
  ),
);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const launch = yield* taskLaunch.make;

  const taskOf = Effect.fn("AutomationTasks.taskOf")(
    function* (id: AutomationId) {
      const [task] = yield* sql`
        SELECT task_id AS "id", thread_id AS "threadId", created_by AS "createdBy",
          creation_source AS "creationSource"
        FROM automation_tasks WHERE automation_id = ${id}
      `.pipe(Effect.flatMap(decodeRows));
      if (task !== undefined) return task;
      return yield* stepFailure("This automation is not a scheduled task.", { code: "failed" });
    },
    Effect.mapError((error) =>
      error._tag === "StepFailure"
        ? error
        : stepFailure(new AutomationStorageError({ operation: "read", cause: error }).message, {
            code: "failed",
          }),
    ),
  );

  return AutomationTasks.of({
    threadFor: Effect.fn("AutomationTasks.threadFor")((automationId, step) =>
      Effect.map(taskOf(automationId), (task) =>
        step.threadMode === "new_thread" ? null : task.threadId,
      ),
    ),
    send: Effect.fn("AutomationTasks.send")(
      function* ({ automationId, runId, step, threadId }) {
        const task = yield* taskOf(automationId);
        const settings = scheduledTaskPromptOf(step);
        if (settings === null) {
          return yield* stepFailure("Some of its settings need a newer version of Yunoo.", {
            code: "unsupported",
          });
        }
        const { bot, project, threadTitle, ...rest } = settings;
        const key = `automation:${runId}:${step.id}`;
        return yield* launch.send(
          {
            ...task,
            ...rest,
            title: threadTitle,
            projectId: project,
            threadId,
            ...(bot === undefined ? {} : { botId: bot }),
          },
          {
            commandId: CommandId.make(`scheduled-task:${key}`),
            messageId: MessageId.make(`scheduled-task-message:${key}`),
          },
          // Its run started the thread already, so a write that fails only costs the binding.
          (opened) =>
            sql`
              UPDATE automation_tasks SET thread_id = ${opened}
              WHERE automation_id = ${automationId} AND thread_id IS NULL
            `.pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not bind a task to its first thread", cause),
              ),
              Effect.asVoid,
            ),
        );
      },
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause as Cause.Cause<never>);
        const failure = Cause.squash(cause);
        return isStepFailure(failure)
          ? Effect.fail(failure)
          : stepFailure(taskLaunch.dispatchErrorMessage(cause), { code: "failed" });
      }),
    ),
  });
});

export const layer = Layer.effect(AutomationTasks, make);
