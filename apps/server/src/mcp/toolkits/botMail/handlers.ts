import { OrchestratorMcpFailure } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as BotAccount from "../../../protect/BotAccount.ts";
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
      // A protected bot's reply never lands in a thread that runs as the owner.
      const botAccount = Option.getOrUndefined(yield* Effect.serviceOption(BotAccount.BotAccount));
      if (botAccount?.bound(thread.thread.threadId) === true && input.inReplyTo !== undefined) {
        const replied = yield* mail.get(input.inReplyTo).pipe(Effect.orElseSucceed(() => null));
        if (replied === null || botAccount.runsAsOwner(replied.fromThreadId)) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "Protection is on: send_to_bot is refused, as the thread to reply to runs as the owner.",
          });
        }
      }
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
