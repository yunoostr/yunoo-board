import type { OrchestrationV2Command } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { botModelSelection } from "./botTask.ts";
import { Bots } from "./Bots.ts";
import { Spaces } from "./Spaces.ts";

/**
 * A thread given to a bot goes on with the bot's model, effort and permissions, as a launch with
 * it does. Without a bot the thread keeps its own; the client's values are never used.
 */
export const withThreadBotSelection = Effect.fn("withThreadBotSelection")(function* (
  command: OrchestrationV2Command,
) {
  if (command.type !== "thread.bot.set") return command;
  const {
    modelSelection: _modelSelection,
    runtimeMode: _runtimeMode,
    spaceId: _spaceId,
    ...rest
  } = command;
  const shell = yield* (yield* ThreadManagementService).getThreadShell(command.threadId);
  // The orchestrator refuses a missing thread.
  if (shell === null) return rest;
  if (command.botId === null) {
    // Without a bot to follow, the thread stays where that one was.
    return shell.botId === undefined
      ? rest
      : { ...rest, spaceId: yield* (yield* Spaces).ofBot(shell.botId) };
  }
  const bot = yield* (yield* Bots).get(command.botId);
  const modelSelection = yield* botModelSelection(
    bot,
    shell.modelSelection,
    yield* (yield* ProviderRegistry).getProviders,
  );
  const resolved: OrchestrationV2Command = {
    ...rest,
    modelSelection,
    runtimeMode: bot.permissions,
  };
  return resolved;
});
