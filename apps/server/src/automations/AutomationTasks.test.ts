import { assert, it } from "@effect/vitest";
import { AutomationId, BotNotFoundError, ProjectId, ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as AutomationTasks from "./AutomationTasks.ts";
import { madeOfTask, type PromptChange, TASK_PROMPT } from "./testing/scheduledTask.ts";

const id = AutomationId.make("report");
const opened = ThreadId.make("thread:opened");
const kept = ThreadId.make("thread:kept");

type Launch = Parameters<ThreadLaunchService.ThreadLaunchService["Service"]["launch"]>[0];
type Send = Parameters<
  ThreadManagementService.ThreadManagementService["Service"]["sendToThread"]
>[0];

const withTasks = <A, E, R>(
  use: (sent: {
    readonly launches: Array<Launch>;
    readonly sends: Array<Send>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.suspend(() => {
    const sent = { launches: [] as Array<Launch>, sends: [] as Array<Send> };
    const layer = AutomationTasks.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({
            launch: (input) =>
              Effect.sync(() => {
                sent.launches.push(input);
                return { threadId: opened, resumed: false } as never;
              }),
          }),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: (input) =>
              Effect.sync(() => {
                sent.sends.push(input);
                return {} as never;
              }),
          }),
          Layer.mock(Bots.Bots)({
            get: (bot) => Effect.fail(new BotNotFoundError({ id: bot })),
          }),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
        ),
      ),
      Layer.provideMerge(SqlitePersistence.layerMemory),
    );
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO automations (
          automation_id, name, draft_json, draft_updated_at, created_at, updated_at
        ) VALUES (${id}, 'Rapport', '{}', '', '', '')
      `;
      return yield* use(sent);
    }).pipe(Effect.provide(layer));
  });

/** Runs the step, as an automation does: where to first, then what it sends. */
const run = Effect.fnUntraced(function* (runId: string, step: PromptChange = {}) {
  const tasks = yield* AutomationTasks.AutomationTasks;
  const whole = { ...TASK_PROMPT, ...step };
  const threadId = yield* tasks.threadFor(id, whole);
  return yield* tasks.send({ automationId: id, runId, step: whole, threadId });
});

it.effect("opens a thread as the task did, then goes on in it", () =>
  withTasks(({ launches, sends }) =>
    Effect.gen(function* () {
      yield* madeOfTask(id);
      assert.strictEqual(yield* run("run-1"), opened);
      assert.strictEqual(yield* run("run-2"), opened);
      assert.deepStrictEqual(launches, [
        {
          commandId: "scheduled-task:automation:run-1:prompt",
          projectId: ProjectId.make("project-1"),
          title: "Rapport du lundi",
          titleRenamed: true,
          modelSelection: { instanceId: "codex", model: "gpt-5.4" },
          runtimeMode: "full-access",
          workspaceStrategy: { type: "root" },
          interactionMode: "default",
          initialMessage: {
            messageId: "scheduled-task-message:automation:run-1:prompt",
            scheduledTaskId: "task-of-report",
            text: "Fais le rapport {{ref}}",
            attachments: [],
          },
          createdBy: "user",
          creationSource: "web",
        },
      ] as never);
      assert.deepStrictEqual(
        sends.map(({ threadId, text, commandId, mode, scheduledTaskId, freshContext }) => ({
          threadId,
          text,
          commandId,
          mode,
          scheduledTaskId,
          freshContext,
        })),
        [
          {
            threadId: opened,
            text: "Fais le rapport {{ref}}",
            commandId: "scheduled-task:automation:run-2:prompt",
            mode: "queue",
            scheduledTaskId: "task-of-report",
            freshContext: undefined,
          },
        ] as never,
      );
    }),
  ),
);

it.effect("starts fresh in the thread it keeps, or opens one each time", () =>
  withTasks(({ launches, sends }) =>
    Effect.gen(function* () {
      yield* madeOfTask(id, { threadId: kept });
      assert.strictEqual(yield* run("run-1", { threadMode: "fresh_session" }), kept);
      assert.deepStrictEqual(
        sends.map(({ threadId, freshContext }) => ({ threadId, freshContext })),
        [{ threadId: kept, freshContext: true }],
      );
      assert.strictEqual(yield* run("run-2", { threadMode: "new_thread" }), opened);
      assert.strictEqual(yield* run("run-3", { threadMode: "new_thread" }), opened);
      assert.lengthOf(launches, 2);
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(yield* sql`SELECT thread_id AS "threadId" FROM automation_tasks`, [
        { threadId: kept },
      ]);
    }),
  ),
);

it.effect("sends nothing, and says why, without its task, its bot or a setting it can read", () =>
  withTasks(({ launches, sends }) =>
    Effect.gen(function* () {
      const without = yield* Effect.flip(run("run-1"));
      assert.strictEqual(without.reason, "This automation is not a scheduled task.");
      yield* madeOfTask(id);
      const gone = yield* Effect.flip(run("run-2", { bot: "hugo" }));
      assert.strictEqual(gone.reason, "Bot hugo no longer exists on this environment.");
      const newer = yield* Effect.flip(run("run-3", { runtimeMode: "of-a-newer-version" }));
      assert.strictEqual(newer.failure?.code, "unsupported");
      assert.deepStrictEqual([launches, sends], [[], []]);
    }),
  ),
);
