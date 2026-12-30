import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ScheduledTask,
  ScheduledTaskId,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadSearch from "../../../orchestration-v2/ThreadSearch.ts";
import * as BotAccount from "../../../protect/BotAccount.ts";
import * as ScheduledTasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotSpaces } from "../../botSpaces.ts";
import { botSpaces, liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ThreadHandlers from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";

const arthur = BotId.make("arthur");
const caller: OrchestrationV2ThreadShell = {
  ...liveThreadShell(ThreadId.make("thread:arthur"), { runtimeMode: "full-access" }),
  botId: arthur,
};
const task = (id: string, botId?: BotId) =>
  ({
    id: ScheduledTaskId.make(id),
    threadId: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    nextRunAt: null,
    ...(botId === undefined ? {} : { botId }),
  }) as ScheduledTask;
const camille = BotId.make("camille");
const camillesThread = ThreadId.make("thread:camille");
const tasks = [
  task("own", arthur),
  task("camilles", camille),
  task("owners"),
  // What it runs in decides which bot it wakes.
  { ...task("in-camilles", arthur), threadId: camillesThread },
];

it.effect.each([
  { bound: true, away: [] },
  { bound: false, away: [] },
  { bound: false, away: ["camille"] },
])(
  "a protected bot starts now its own automations only, and sees only bots' threads: %o",
  ({ bound, away }) =>
    Effect.gen(function* () {
      const started: Array<string> = [];
      const visible: Array<unknown> = [];
      const dependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("environment"),
          requestNamespace: "session",
          thread: {
            threadId: caller.id,
            providerSessionId: "session",
            providerInstanceId: caller.modelSelection.instanceId,
          },
          client: undefined,
          issuedAt: 0,
          capabilities: new Set(["orchestration"] as const),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.succeed(id === camillesThread ? { ...caller, id, botId: camille } : caller),
        }),
        Layer.mock(ScheduledTasks.ScheduledTaskService)({
          list: () => Effect.succeed({ tasks }),
          runNow: ({ id }) =>
            Effect.sync(() => void started.push(id)).pipe(
              Effect.as({ task: tasks[0], threadId: null } as never),
            ),
        }),
        Layer.mock(ThreadSearch.ThreadSearch)({
          searchThreads: (input) => {
            visible.push([
              input.visible?.(caller as never),
              input.visible?.({ id: ThreadId.make("thread:owner") } as never),
            ]);
            return Effect.succeed({ matches: [] });
          },
        }),
        Layer.mock(BotAccount.BotAccount)({
          bound: () => bound,
          runsAsOwner: () => false,
          launch: () => undefined,
          release: () => {},
        }),
        Layer.succeed(BotSpaces, botSpaces(...away)),
      );
      const toolkit = yield* ThreadToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(ThreadHandlers.layer).pipe(Layer.provide(dependencies)),
        ),
      );
      const refusals: Record<string, string> = {};
      for (const { id } of tasks) {
        const result = (yield* toolkit
          .handle("run_scheduled_task_now", { taskId: id })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies))).at(-1)?.result;
        if (result !== undefined && "message" in result) refusals[id] = String(result.message);
      }
      yield* toolkit
        .handle("yunoo_thread_search", { query: "heron" })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
      const mayStart = bound
        ? ["own", "in-camilles"]
        : away.length > 0
          ? ["own", "owners"]
          : tasks.map(({ id }) => id);
      assert.deepEqual(started, mayStart);
      assert.deepEqual(visible, [bound ? [true, false] : [undefined, undefined]]);
      if (!bound) {
        assert.deepEqual(
          Object.keys(refusals),
          tasks.map(({ id }) => id).filter((id) => !mayStart.includes(id)),
        );
        for (const refusal of Object.values(refusals)) {
          assert.include(refusal, "a bot outside your space");
          assert.notInclude(refusal.toLowerCase(), "camille");
        }
        return;
      }
      // Another's automation reads as one that isn't there.
      assert.equal(refusals["camilles"], "The scheduled task was not found.");
      assert.equal(refusals["owners"], refusals["camilles"]);
    }),
);
