import { BOT_COLORS, OrchestratorMcpFailure } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import * as BotCreations from "../../../bots/BotCreations.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { COLOR_NAMES, CreateBotToolkit } from "./tools.ts";

const handlers = {
  create_bot: McpToolAccess.actsAsCaller(({ accessory, color: colorName, shape, ...input }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "create_bot");
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const shell = yield* threads
        .getThreadShell(thread.threadId)
        .pipe(Effect.mapError(unavailable));
      if (
        shell?.botId === undefined ||
        !scope.capabilities.has("bot-memory") ||
        thread.subagent === true
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only the bot the user talks to creates a bot.",
        });
      }
      yield* assertNotLinked({ scope, caller: shell }, "create a bot");
      const color = BOT_COLORS.find((each) => COLOR_NAMES[each] === colorName);
      const creations = yield* BotCreations.BotCreations;
      const { bot, existed, notes } = yield* creations
        .create(
          thread.threadId,
          {
            ...input,
            look: {
              ...(shape === undefined ? {} : { shape }),
              ...(color === undefined ? {} : { color }),
              ...(accessory === undefined ? {} : { accessory }),
            },
          },
          scope.runtimeModeCeiling,
        )
        .pipe(
          Effect.tapErrorTag("BotStorageError", (error) =>
            Effect.logWarning("A bot could not create another", { cause: error }),
          ),
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure(
                error._tag === "BotCreationRefusedError"
                  ? {
                      code: error.why === "denied" ? "capability_denied" : "invalid_request",
                      message: error.message,
                    }
                  : {
                      code: "orchestration_error",
                      message:
                        "The bot could not be saved. Try once more: it is never created twice.",
                    },
              ),
          ),
        );
      return {
        createdBot: { botId: bot.id, name: bot.name },
        permissions: bot.permissions,
        alreadyCreated: existed,
        notes,
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof CreateBotToolkit.tools>;

export const layer = McpToolAccess.toLayer(CreateBotToolkit, handlers);
