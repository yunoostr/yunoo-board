import { assert, it } from "@effect/vitest";
import {
  AutomationId,
  BotId,
  BotNotFoundError,
  ProjectId,
  SpaceId,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import { moveBots } from "../bots/spaceMates.testkit.ts";
import { OrchestratorThreadMovedError } from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as BotAccount from "../protect/BotAccount.ts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ServerSettings from "../serverSettings.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as Automations from "./Automations.ts";
import * as AutomationTasks from "./AutomationTasks.ts";
import { madeOfTask, type PromptChange, TASK_PROMPT, taskGraph } from "./testing/scheduledTask.ts";

const id = AutomationId.make("report");
const opened = ThreadId.make("thread:opened");
const AT = "2026-12-01T08:00:00.000Z";
const kept = ThreadId.make("thread:kept");

type Launch = Parameters<ThreadLaunchService.ThreadLaunchService["Service"]["launch"]>[0];
type Send = Parameters<
  ThreadManagementService.ThreadManagementService["Service"]["sendToThread"]
>[0];

interface Sent {
  readonly launches: Array<Launch>;
  readonly sends: Array<Send>;
  /** Threads that are deleted, and threads another machine has now. */
  readonly deleted: Set<ThreadId>;
  readonly departed: Set<ThreadId>;
  readonly botOf: Map<ThreadId, BotId>;
}

const withTasks = <A, E, R>(
  use: (sent: Sent) => Effect.Effect<A, E, R>,
  step: PromptChange = {},
  isProtected = false,
) =>
  Effect.suspend(() => {
    const sent: Sent = {
      launches: [],
      sends: [],
      deleted: new Set(),
      departed: new Set(),
      botOf: new Map(),
    };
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
            getThreadShell: (threadId) =>
              Effect.succeed({
                deletedAt: sent.deleted.has(threadId) ? {} : null,
                botId: sent.botOf.get(threadId),
              } as never),
            sendToThread: (input) =>
              Effect.suspend(() => {
                if (sent.departed.has(input.threadId)) {
                  return Effect.fail(
                    new OrchestratorThreadMovedError({
                      commandId: input.commandId,
                      threadId: input.threadId,
                      label: "Mac",
                      state: "departed",
                    }),
                  );
                }
                sent.sends.push(input);
                return Effect.succeed({} as never);
              }),
          }),
          Layer.mock(BotAccount.BotAccount)({
            bound: () => false,
            runsAsOwner: () => false,
            release: () => {},
            launch: () => undefined,
            isOn: Effect.succeed(isProtected),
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
      Layer.provideMerge(Layer.mergeAll(Automations.layer, AutomationInbox.layer)),
      Layer.provideMerge(SecureRandom.layerWebCrypto),
      Layer.provideMerge(ServerSettings.layerTest({ automationsEnabled: true })),
      Layer.provideMerge(SqlitePersistence.layerMemory),
    );
    const graph = JSON.stringify(taskGraph(step));
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO automations (
          automation_id, name, enabled, published_version, draft_json, draft_updated_at, created_at,
          updated_at
        ) VALUES (${id}, 'Rapport du lundi', 1, 1, ${graph}, ${AT}, ${AT}, ${AT})
      `;
      yield* sql`
        INSERT INTO automation_versions (automation_id, version, graph_json, published_at)
        VALUES (${id}, 1, ${graph}, ${AT})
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

it.effect("opens its threads in the space it was made in", () =>
  withTasks(({ launches }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* madeOfTask(id);
      yield* sql`UPDATE automations SET space_id = 'shop'`;
      yield* run("run-1", { threadMode: "new_thread" });
      assert.deepStrictEqual(
        launches.map(({ spaceId }) => spaceId),
        [SpaceId.make("shop")],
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

const paused = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [task] = yield* sql<{ readonly enabled: number; readonly next: string | null }>`
    SELECT a.enabled, t.next_run_at AS "next"
    FROM automations a JOIN automation_tasks t ON t.automation_id = a.automation_id
  `;
  const inbox = yield* AutomationInbox.AutomationInbox;
  const [list] = yield* inbox.list.pipe(Stream.take(1), Stream.runCollect);
  return {
    ...task,
    told: list!.items.flatMap((item) => (item.kind === "message" ? [item.text] : [])),
  };
});
const NEXT = "2026-12-28T08:00:00.000Z";

it.effect("a task whose bot is gone is paused, and its owner is told why", () =>
  withTasks(
    () =>
      Effect.gen(function* () {
        yield* madeOfTask(id, { nextRunAt: NEXT });
        const { reason } = yield* Effect.flip(run("run-1", { bot: "hugo" }));
        assert.strictEqual(reason, "Bot hugo no longer exists on this environment.");
        assert.deepStrictEqual(yield* paused, { enabled: 0, next: null, told: [reason] });
        // A second run under way says it once: the task is paused already.
        yield* Effect.flip(run("run-2", { bot: "hugo" }));
        assert.lengthOf((yield* paused).told, 1);
      }),
    { bot: "hugo" },
  ),
);

it.effect("a prompt filled in with a call goes with the bot that wrote it", () =>
  withTasks(
    ({ sends }) =>
      Effect.gen(function* () {
        yield* madeOfTask(id, { threadId: kept, nextRunAt: NEXT });
        const tasks = yield* AutomationTasks.AutomationTasks;
        const { reason } = yield* tasks
          .send({
            automationId: id,
            runId: "run-1",
            step: TASK_PROMPT,
            threadId: kept,
            filledIn: { prompt: "Look at #1", promptBy: BotId.make("hugo") },
          })
          .pipe(Effect.flip);
        assert.include(reason, "it would now run as you");
        assert.lengthOf(sends, 0);
        assert.deepStrictEqual(yield* paused, { enabled: 0, next: null, told: [reason] });
      }),
    {},
    true,
  ),
);

it.effect.each([
  { how: "its own bot", threadId: null, botId: "arthur" },
  { how: "the bot of its thread", threadId: kept, botId: null },
])("what a bot wrote wakes $how only in the same space, else its owner is told", (row) =>
  withTasks(
    ({ botOf, launches, sends }) =>
      Effect.gen(function* () {
        const [arthur, hugo] = [BotId.make("arthur"), BotId.make("hugo")];
        yield* madeOfTask(id, {
          nextRunAt: NEXT,
          ...(row.threadId === null ? {} : { threadId: row.threadId }),
        });
        botOf.set(kept, arthur);
        const tasks = yield* AutomationTasks.AutomationTasks;
        const step = { ...TASK_PROMPT, ...(row.botId === null ? {} : { bot: arthur }) };
        const send = (runId: string, filledIn?: { prompt: string; promptBy: BotId }) =>
          tasks
            .send({
              automationId: id,
              runId,
              step,
              threadId: row.threadId,
              ...(filledIn === undefined ? {} : { filledIn }),
            })
            .pipe(Effect.match({ onSuccess: () => "", onFailure: ({ reason }) => reason }));
        const byHugo = { prompt: "Look at #1", promptBy: hugo };

        yield* moveBots("shop", hugo);
        const reason = yield* send("run-1", byHugo);
        assert.include(reason, "are in different spaces");
        assert.notMatch(reason, /hugo|arthur/i);
        assert.deepStrictEqual([launches, sends], [[], []]);
        assert.deepStrictEqual(yield* paused, { enabled: 0, next: null, told: [reason] });

        // The owner's own prompt goes to any bot, and Hugo's to one that joined it.
        assert.notInclude(yield* send("run-2"), "different spaces");
        yield* moveBots("shop", arthur);
        assert.notInclude(yield* send("run-3", byHugo), "different spaces");
        assert.lengthOf(sends, row.threadId === null ? 0 : 2);
      }),
    row.botId === null ? {} : { bot: row.botId },
  ),
);

it.effect("a task given another bot while it was sent goes on", () =>
  withTasks(
    () =>
      Effect.gen(function* () {
        yield* madeOfTask(id, { nextRunAt: NEXT });
        yield* Effect.flip(run("run-1", { bot: "hugo" }));
        assert.deepStrictEqual(yield* paused, { enabled: 1, next: NEXT, told: [] });
      }),
    { bot: "arthur" },
  ),
);

it.effect("a task whose thread went to another machine is paused, and its owner is told why", () =>
  withTasks(({ departed, launches, sends }) =>
    Effect.gen(function* () {
      yield* madeOfTask(id, { threadId: kept, nextRunAt: NEXT });
      departed.add(kept);
      const { reason } = yield* Effect.flip(run("run-1"));
      assert.deepStrictEqual(yield* paused, { enabled: 0, next: null, told: [reason] });
      assert.deepStrictEqual([launches, sends], [[], []]);
    }),
  ),
);

it.effect("a task goes with the thread it opened when that one is deleted before it is kept", () =>
  withTasks(({ deleted }) =>
    Effect.gen(function* () {
      yield* madeOfTask(id);
      deleted.add(opened);
      yield* run("run-1");
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(yield* sql`SELECT automation_id FROM automations`, []);
      assert.deepStrictEqual(yield* sql`SELECT task_id FROM automation_tasks`, []);
    }),
  ),
);
