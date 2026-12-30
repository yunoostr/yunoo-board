import {
  type BotId,
  type OrchestrationV2OriginBot,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { IsMate } from "../bots/spaceMates.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";

/**
 * `spaceMates` for the tools. The bot tool guard gives it to every call; a call without it finds
 * no bot in the same space as another, so nothing passes unchecked.
 */
export const BotSpaces = Context.Reference<
  (bot: BotId | null) => Effect.Effect<IsMate, OrchestratorMcpFailure>
>("yunoo/mcp/BotSpaces", {
  defaultValue: () => (bot) => Effect.succeed((other) => other === bot),
});

type ThreadBot = Pick<OrchestrationV2ThreadShell, "botId" | "originBot">;

/** The bot a thread works for, one of this environment's, if it has any. */
export const localBotOf = ({ botId, originBot }: ThreadBot) =>
  botId ?? (originBot?.linkSessionId === undefined ? originBot?.botId : undefined);

/**
 * The bot the caller works for: its thread's own bot, or the one the server stamped when an agent
 * opened the thread from a bot's work (`originBot`). A linked environment's agent has no thread
 * here: it names its bot in `yunoo-sender-bot`, and the link session it authenticated with marks
 * that bot as one of the linked environment.
 */
export const callerBot = (
  scope: Pick<McpInvocationScope, "client">,
  thread: ThreadBot | undefined,
): OrchestrationV2OriginBot | undefined => {
  if (thread !== undefined) {
    return thread.botId === undefined ? thread.originBot : { botId: thread.botId };
  }
  const client = scope.client;
  return client?.linked === true && client.senderBotId !== undefined
    ? { botId: client.senderBotId, linkSessionId: client.sessionId }
    : undefined;
};

interface SpaceCaller {
  readonly scope: Pick<McpInvocationScope, "client">;
  readonly caller: ThreadBot | undefined;
}

/** Whether the caller may write to `bot`: always, unless it works for a bot of another space. */
export const mayWriteToBot = Effect.fn("mcp.mayWriteToBot")(function* (
  { scope, caller }: SpaceCaller,
  bot: BotId | undefined,
) {
  const from = callerBot(scope, caller);
  if (from === undefined || bot === undefined) return true;
  if (from.linkSessionId === undefined && from.botId === bot) return true;
  const isMate = yield* (yield* BotSpaces)(from.linkSessionId === undefined ? from.botId : null);
  return isMate(bot);
});

/** What a bot is told of a thread or an automation of a bot it cannot write to, without its name. */
export const outsideSpace = (what: string) =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message: `${what} belongs to a bot outside your space, so you can't write to it or change it. Don't look for another way: carry on without it, and tell the user if you need it.`,
  });

/** A bot writes in and changes no thread of a bot of another space. */
export const assertSameSpace = Effect.fn("mcp.assertSameSpace")(function* (
  caller: SpaceCaller,
  target: ThreadBot & Pick<OrchestrationV2ThreadShell, "id">,
) {
  if (yield* mayWriteToBot(caller, localBotOf(target))) return;
  return yield* outsideSpace(`Thread "${target.id}"`);
});
