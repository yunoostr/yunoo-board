import { OrchestratorMcpFailure } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import * as BotMail from "../../../bots/BotMail.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotMailToolkit } from "./tools.ts";

const handlers = {
  send_to_bot: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const thread = yield* McpInvocationContext.requireThreadScope(scope, "send_to_bot");
      if (!scope.capabilities.has("bot-memory")) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only a bot's task can write to other bots.",
        });
      }
      const mail = yield* BotMail.BotMail;
      const { message, exchangeMessageCount } = yield* mail
        .send({ ...input, fromThreadId: thread.thread.threadId })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code:
                  error._tag === "BotMailRefusedError" ? "invalid_request" : "orchestration_error",
                message: error.message,
              }),
          ),
        );
      return {
        messageId: message.id,
        status: message.status,
        threadId: message.toThreadId,
        exchangeMessageCount,
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof BotMailToolkit.tools>;

export const layer = McpToolAccess.toLayer(BotMailToolkit, handlers);
