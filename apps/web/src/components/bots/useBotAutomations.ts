import { useAtomValue } from "@effect/atom-react";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { useMessages } from "gt-react";

import { useAutomations } from "~/state/automations";
import { useProjects } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { firstBotProjectId } from "../settings/scheduledTasksSettings.logic";

/**
 * What a bot does by itself: the automations that wake it, and its scheduled tasks that none of
 * them holds. `allTasks` also has the held ones, whose schedule an automation does not say.
 */
export function useBotAutomations(environmentId: EnvironmentId, bot: Bot) {
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const query = useEnvironmentQuery(
    connected ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
    useMessages(),
  );
  const { entries, loading, unread, waiting } = useAutomations();
  if (!connected) {
    return { state: "disconnected", label: environment?.label ?? environmentId } as const;
  }
  if (query.error) return { state: "failed", error: query.error } as const;
  if (!query.data || loading.includes(environmentId)) return { state: "loading" } as const;
  // Those it is a step of, too. None from a server that does not say which bots they wake: its
  // tasks are listed as they are with automations off.
  const automations = entries.filter(
    (entry) =>
      entry.environmentId === environmentId && entry.automation.bots?.includes(bot.id) === true,
  );
  const held = new Set(automations.map(({ automation }) => automation.task));
  return {
    state: "ready",
    automations,
    allTasks: query.data.tasks,
    tasks: query.data.tasks.filter((task) => task.botId === bot.id && !held.has(task.id)),
    /** Set when the automations themselves could not be read. */
    failed: unread.find((each) => each.environmentId === environmentId),
    waiting,
    timeZone: query.data.timeZone,
  } as const;
}

/** An automation runs in a project of the bot, on a server that lets this device add one. */
export function useCanAddBotAutomation(environmentId: EnvironmentId, bot: Bot) {
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const canCreate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  return { canCreate, hasProject: firstBotProjectId(bot, projects) !== undefined };
}
