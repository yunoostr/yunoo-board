// The automation the server makes of a scheduled task, and the row that says it did.
import type { AutomationGraph, AutomationId, AutomationStep } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

type PromptStep = Extract<AutomationStep, { readonly type: "prompt" }>;

/** The settings of the task a test changes. */
export type PromptChange = Readonly<Record<string, Schema.Json>>;

export const TASK_PROMPT: PromptStep = {
  id: "prompt",
  title: "Rapport du lundi",
  type: "prompt",
  prompt: "Fais le rapport {{ref}}",
  threadTitle: "Rapport du lundi",
  project: "project-1",
  threadMode: "continue",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
};

export const taskGraph = (
  step: PromptChange = {},
  schedule: Schema.Json = { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
): AutomationGraph => ({
  trigger: { type: "scheduledTask", schedule },
  steps: [{ ...TASK_PROMPT, ...step }],
  links: [{ from: "trigger", to: "prompt" }],
});

export const madeOfTask = Effect.fnUntraced(function* (
  id: AutomationId,
  row: { readonly threadId?: string; readonly nextRunAt?: string } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO automation_tasks (
      automation_id, task_id, thread_id, next_run_at, created_by, creation_source
    ) VALUES (
      ${id}, ${`task-of-${id}`}, ${row.threadId ?? null}, ${row.nextRunAt ?? null}, 'user', 'web'
    )
  `;
});
