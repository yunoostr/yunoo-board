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
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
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
const tasks = [task("own", arthur), task("camilles", BotId.make("camille")), task("owners")];

it.effect.each([true, false])(
  "a protected bot starts now its own automations only, and sees only bots' threads (bound: %s)",
  (bound) =>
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
          getThreadShell: () => Effect.succeed(caller),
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
      assert.deepEqual(started, bound ? ["own"] : tasks.map(({ id }) => id));
      assert.deepEqual(visible, [bound ? [true, false] : [undefined, undefined]]);
      if (!bound) return assert.deepEqual(refusals, {});
      // Another's automation reads as one that isn't there.
      assert.equal(refusals["camilles"], "The scheduled task was not found.");
      assert.equal(refusals["owners"], refusals["camilles"]);
    }),
);
