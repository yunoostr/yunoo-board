// The scheduled tasks as the server has them, without the engine that runs their automations: a
// run does the one step that sends the prompt, as the real one would, and is stored as one.
import { BotId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as AutomationInbox from "../../automations/AutomationInbox.ts";
import * as Automations from "../../automations/Automations.ts";
import * as AutomationTasks from "../../automations/AutomationTasks.ts";
import * as TaskRuns from "../../automations/TaskRuns.ts";
import { promptIn } from "../../automations/taskStore.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ScheduledTaskService from "../ScheduledTaskService.ts";

const directRuns = Layer.effect(
  TaskRuns.TaskRuns,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const automations = yield* Automations.Automations;
    const sends = yield* AutomationTasks.AutomationTasks;
    const at = "2026-01-01T00:00:00.000Z";
    const prompts = new Map<string, { prompt: string; promptBy?: BotId }>();
    return TaskRuns.TaskRuns.of({
      start: ({ automationId, key, trigger }) =>
        Effect.gen(function* () {
          const [version] = yield* sql<{ readonly version: number }>`
            SELECT published_version AS version FROM automations WHERE automation_id = ${automationId}
          `;
          const runId = `run:${key}`;
          if (typeof trigger["prompt"] === "string") {
            const { prompt, promptBy } = trigger;
            prompts.set(runId, {
              prompt,
              ...(typeof promptBy === "string" ? { promptBy: BotId.make(promptBy) } : {}),
            });
          }
          yield* sql`
            INSERT INTO workflow_runs (
              run_id, workflow, version, engine_tag, idempotency_key, title, status, started_at,
              updated_at
            ) VALUES (
              ${runId}, ${Automations.workflowName(automationId)}, ${version?.version ?? 1}, 'test',
              ${key}, 'Task', 'running', ${at}, ${at}
            ) ON CONFLICT DO NOTHING
          `;
          return runId;
        }).pipe(Effect.orDie),
      sent: (automationId, runId) =>
        Effect.gen(function* () {
          const [run] = yield* sql<{ readonly version: number }>`
            SELECT version FROM workflow_runs WHERE run_id = ${runId}
          `.pipe(Effect.orDie);
          const graph = yield* Effect.orDie(automations.version(automationId, run?.version ?? 1));
          const step = Option.isNone(graph) ? undefined : promptIn(graph.value);
          if (step === undefined) return yield* Effect.die("This run has no prompt to send.");
          const sent = yield* sends.threadFor(automationId, step).pipe(
            Effect.flatMap((threadId) =>
              sends.send({ automationId, runId, step, threadId, filledIn: prompts.get(runId) }),
            ),
            Effect.exit,
          );
          yield* sql`
            UPDATE workflow_runs SET ended_at = ${at},
              status = ${sent._tag === "Success" ? "completed" : "stopped"}
            WHERE run_id = ${runId}
          `.pipe(Effect.orDie);
          if (sent._tag === "Success") return sent.value;
          const failure = Cause.squash(sent.cause);
          return yield* new TaskRuns.TaskNotSentError({
            message:
              typeof failure === "object" && failure !== null && "reason" in failure
                ? String(failure.reason)
                : String(failure),
          });
        }),
      find: (_automationId, keys) =>
        sql<{ readonly runId: string; readonly key: string }>`
          SELECT run_id AS "runId", idempotency_key AS "key" FROM workflow_runs
          WHERE idempotency_key IN ${sql.in(keys)}
        `.pipe(
          Effect.map(([run]) => run),
          Effect.orDie,
        ),
      isGoing: () => Effect.succeed(false),
      stop: () => Effect.void,
    });
  }),
);

/** Automations are off: tasks run all the same. */
export const scheduledTaskLayer = ScheduledTaskService.layer.pipe(
  Layer.provide(directRuns),
  Layer.provide(AutomationTasks.layer),
  Layer.provide(Layer.mergeAll(Automations.layer, AutomationInbox.layer)),
  Layer.provide(ServerSettings.layerTest({ automationsEnabled: false })),
);
