import { OrchestratorMcpFailure } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import * as Bots from "../../../bots/Bots.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { MemoryToolkit } from "./tools.ts";

const handlers = {
  remember: McpToolAccess.actsAsCaller((note) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const thread = yield* McpInvocationContext.requireThreadScope(scope, "remember");
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const shell = yield* threads
        .getThreadShell(thread.thread.threadId)
        .pipe(Effect.mapError(unavailable));
      if (shell?.botId === undefined || !scope.capabilities.has("bot-memory")) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only a bot's task has a memory to write to.",
        });
      }
      // The bot reads its notes again in the user's own tasks: a limited link leaves none there.
      yield* assertNotLinked({ scope, caller: shell }, "write to a bot's memory");
      const bots = yield* Bots.Bots;
      return yield* bots.remember(shell.botId, note).pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({
              code: error._tag === "BotStorageError" ? "orchestration_error" : "invalid_request",
              message:
                error._tag === "BotMemoryRefusedError"
                  ? error.message
                  : "The note could not be saved.",
            }),
        ),
      );
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof MemoryToolkit.tools>;

export const layer = McpToolAccess.toLayer(MemoryToolkit, handlers);
