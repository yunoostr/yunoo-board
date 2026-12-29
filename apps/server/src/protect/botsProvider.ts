/**
 * What a protected bot's agent takes from its provider in Settings: the models named there, and
 * when Yunoo compacts an idle conversation, which Yunoo also reads as it does so. Every other
 * setting, now or later, is the owner's and stays out unless it is added here.
 */
import type { ClaudeSettings, CodexSettings } from "@yunoo/contracts";
import type { ProviderAdapterV2 } from "@yunoo/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";

import { YUNOO_CODEX_LAUNCH_ARGS_ENV } from "../provider/codexLaunchArgs.ts";
import { botsProgram } from "./BotAccount.ts";

/** The settings of a provider's instance as a protected bot's agent gets them. */
export const botsSettings = <Settings extends ClaudeSettings | CodexSettings>(
  driver: string,
  defaults: Settings,
  {
    enabled,
    customModels,
    idleCompaction,
  }: Pick<Settings, "enabled" | "customModels"> & Partial<Pick<ClaudeSettings, "idleCompaction">>,
): Settings => ({
  ...defaults,
  enabled,
  customModels,
  ...(idleCompaction === undefined ? {} : { idleCompaction }),
  binaryPath: botsProgram(driver),
});

/**
 * The environment to start from for a protected bot's agent: the server's, without the instance's
 * variables. The launch then drops what is the server's own (see BotAccount.launch).
 */
export const botsEnvironment = (server: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const { [YUNOO_CODEX_LAUNCH_ARGS_ENV]: _launchArguments, ...environment } = server;
  return environment;
};

/** An instance's adapter that opens protected bots' sessions with `bots`, made from the above. */
export const withBotsSessions = (
  owners: ProviderAdapterV2["Service"],
  bots: ProviderAdapterV2["Service"],
): ProviderAdapterV2["Service"] => ({
  ...owners,
  openBotsSession: bots.openSession,
  // Each knows the turns of its own sessions only.
  needsOwnTurn: (input) =>
    Effect.forEach(
      [owners, bots],
      (adapter) => adapter.needsOwnTurn?.(input) ?? Effect.succeed(false),
    ).pipe(Effect.map((answers) => answers.includes(true))),
});
