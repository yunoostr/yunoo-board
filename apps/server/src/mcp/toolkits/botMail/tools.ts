import {
  BOT_CHAIN_MESSAGE_LIMIT,
  BOT_EXCHANGE_MESSAGE_LIMIT,
  BotMessageId,
  BotMessageLinks,
  BotMessageStatus,
  BotMessageType,
  OrchestratorMcpFailure,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as BotMail from "../../../bots/BotMail.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const SendToBotTool = Tool.make("send_to_bot", {
  description: `Write to another bot on the user's team. A "question" or "handoff" opens a task of its own for that bot with your message, and its reply comes back to this thread as a new message. Answer a message you received with type "reply" and its id in inReplyTo. After ${BOT_EXCHANGE_MESSAGE_LIMIT} messages in one exchange, or ${BOT_CHAIN_MESSAGE_LIMIT} in one chain of tasks opened by mail, the next one waits for the user (status "held"): end your turn, the user answers or lets you go on.`,
  parameters: Schema.Struct({
    to: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)).annotate({
      description: "The bot's name or id.",
    }),
    type: BotMessageType,
    subject: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
    body: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
    inReplyTo: Schema.optionalKey(BotMessageId),
    links: Schema.optionalKey(BotMessageLinks),
  }),
  success: Schema.Struct({
    messageId: BotMessageId,
    status: BotMessageStatus,
    threadId: Schema.NullOr(ThreadId),
    exchangeMessageCount: Schema.Number,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotMail.BotMail,
  ],
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThread);

export const BotMailToolkit = Toolkit.make(SendToBotTool);
