import type { Bot, EnvironmentId, ScopedProjectRef, ServerProvider } from "@yunoo/contracts";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";

/** A bot with the environment it lives on: bot ids are only unique within one environment. */
export interface EnvironmentBot {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}

/** What starting a thread reads of a bot: a row kept on this device knows no more. */
export interface BotToStart {
  readonly environmentId: EnvironmentId;
  readonly bot: Pick<Bot, "id" | "projects">;
}

/** The bot `botId` of `environmentId`, or undefined when that environment has no such bot. */
export function findEnvironmentBot(
  entries: ReadonlyArray<EnvironmentBot>,
  environmentId: string,
  botId: string,
): EnvironmentBot | undefined {
  return entries.find((entry) => entry.environmentId === environmentId && entry.bot.id === botId);
}

/**
 * Where an address without an environment points: the bot of that id on the primary environment,
 * else the only bot of that id. Null when there are several or none.
 */
export function resolveLegacyBot(
  entries: ReadonlyArray<EnvironmentBot>,
  primaryEnvironmentId: EnvironmentId | null,
  botId: string,
): EnvironmentBot | null {
  const matches = entries.filter((entry) => entry.bot.id === botId);
  return (
    matches.find((entry) => entry.environmentId === primaryEnvironmentId) ??
    (matches.length === 1 ? matches[0] : undefined) ??
    null
  );
}

export type LegacyBotTarget =
  | { readonly kind: "waiting" }
  | { readonly kind: "none" }
  | { readonly kind: "bot"; readonly entry: EnvironmentBot };

/**
 * Where an address without an environment goes, once the bots it could mean are known. It aimed at
 * the primary environment, so it waits for that one to answer (unless its bot is already here)
 * before picking another's. `gaveUp` ends the wait for an environment that never answers.
 */
export function legacyBotTarget(input: {
  readonly entries: ReadonlyArray<EnvironmentBot>;
  readonly loaded: boolean;
  readonly answered: ReadonlyArray<EnvironmentId>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly botId: string;
  readonly gaveUp: boolean;
}): LegacyBotTarget {
  const { entries, primaryEnvironmentId, botId } = input;
  const onPrimary = entries.find(
    (entry) => entry.environmentId === primaryEnvironmentId && entry.bot.id === botId,
  );
  if (onPrimary !== undefined) return { kind: "bot", entry: onPrimary };
  const primaryPending =
    primaryEnvironmentId !== null && !input.answered.includes(primaryEnvironmentId);
  if (!input.gaveUp && (primaryPending || !input.loaded)) return { kind: "waiting" };
  if (!input.loaded && entries.length === 0) return { kind: "waiting" };
  const entry = resolveLegacyBot(entries, primaryEnvironmentId, botId);
  return entry === null ? { kind: "none" } : { kind: "bot", entry };
}

/** True when the bots come from more than one environment: only then do they name theirs. */
export function hasSeveralEnvironments(
  entries: ReadonlyArray<Pick<EnvironmentBot, "environmentId">>,
): boolean {
  return entries.some((entry) => entry.environmentId !== entries[0]?.environmentId);
}

/** A connected environment as New bot offers it. */
export interface BotCreationOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** False when the session may not create bots there: the option is listed but disabled. */
  readonly canCreate: boolean;
}

/**
 * Where New bot creates: the chosen environment while it still allows it, else the primary one,
 * else the first connected environment that allows it. Null when none does.
 */
export function resolveCreationEnvironmentId(
  options: ReadonlyArray<BotCreationOption>,
  primaryEnvironmentId: EnvironmentId | null,
  chosen: EnvironmentId | null,
): EnvironmentId | null {
  const allowed = options.filter((option) => option.canCreate);
  return (
    [chosen, primaryEnvironmentId].find((id) =>
      allowed.some((option) => option.environmentId === id),
    ) ??
    allowed[0]?.environmentId ??
    null
  );
}

/** Bots take tasks on Claude, Codex or OhMyPi only (the server's `BOT_DRIVERS`). */
export function hasBotProviderReady(
  providers: ReadonlyArray<Pick<ServerProvider, "driver" | "enabled" | "status">>,
): boolean {
  return providers.some(
    (provider) =>
      (provider.driver === "claudeAgent" ||
        provider.driver === "codex" ||
        provider.driver === "omp") &&
      provider.enabled &&
      provider.status === "ready",
  );
}

/**
 * The project a task given to `entry` starts in: the first of the bot's projects that is still
 * there, else the default project when it is on the bot's environment. Null means the user picks,
 * among the projects of that environment only.
 */
export function resolveBotLaunchProject(input: {
  readonly entry: BotToStart;
  readonly projects: ReadonlyArray<
    Pick<EnvironmentProject, "environmentId" | "id" | "archivedAt" | "isScratch">
  >;
  readonly defaultProjectRef: ScopedProjectRef | null;
}): ScopedProjectRef | null {
  const { entry, projects, defaultProjectRef } = input;
  for (const projectId of entry.bot.projects) {
    const project = projects.find(
      (candidate) => candidate.environmentId === entry.environmentId && candidate.id === projectId,
    );
    if (project !== undefined && project.archivedAt == null && !project.isScratch) {
      return { environmentId: entry.environmentId, projectId };
    }
  }
  return defaultProjectRef?.environmentId === entry.environmentId ? defaultProjectRef : null;
}
