import { automationBots } from "@yunoo/client-runtime/state/automations-by-bot";
import type { BotId, EnvironmentId } from "@yunoo/contracts";

import { automationOfTask, useAutomations } from "../../state/automations";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

/**
 * The automations of its machine that wake the bot, with its scheduled tasks no automation holds;
 * null until both are known.
 */
export function useBotAutomationCount(environmentId: EnvironmentId, botId: BotId): number | null {
  const machine = useAutomations().find((entry) => entry.environmentId === environmentId) ?? null;
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  ).data?.tasks;
  if (tasks === undefined || machine === null) return null;
  if (machine.kind === "loading" || machine.kind === "unanswered" || machine.kind === "failed") {
    return null;
  }
  const automations = machine.kind === "listed" ? machine.list.automations : [];
  return (
    automations.filter((automation) =>
      automationBots({ environmentId, automation })?.some(
        (bot) => bot.botId === botId && bot.environmentId === environmentId,
      ),
    ).length +
    tasks.filter((task) => task.botId === botId && automationOfTask(machine, task.id) === undefined)
      .length
  );
}
