import type { OrchestrationV2Command } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { botModelSelection } from "./botTask.ts";
import { Bots } from "./Bots.ts";

/**
 * A thread given to a bot goes on with the bot's model, effort and permissions, as a launch with
 * it does. Without a bot the thread keeps its own; the client's values are never used.
 */
export const withThreadBotSelection = Effect.fn("withThreadBotSelection")(function* (
  command: OrchestrationV2Command,
) {
  if (command.type !== "thread.bot.set") return command;
  const { modelSelection: _modelSelection, runtimeMode: _runtimeMode, ...rest } = command;
  if (command.botId === null) return rest;
  const shell = yield* (yield* ThreadManagementService).getThreadShell(command.threadId);
  // The orchestrator refuses a missing thread.
  if (shell === null) return rest;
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
