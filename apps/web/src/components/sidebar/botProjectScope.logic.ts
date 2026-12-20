import type {
  Bot,
  BotId,
  BotLayout,
  EnvironmentId,
  ProjectId,
  ScopedProjectRef,
} from "@yunoo/contracts";

import type { EnvironmentBot } from "../bots/botAddress.logic";

/** The project the sidebar is scoped to: one name, and its project in each environment that has one. */
export interface BotProjectScope {
  readonly name: string;
  readonly refs: ReadonlyArray<ScopedProjectRef>;
}

/**
 * The scope's project id in `environmentId`: a project id never means anything in another one.
 * Null when the environment has none, or several (a multi-project scope cannot be edited).
 */
export function scopeProjectId(
  scope: BotProjectScope,
  environmentId: EnvironmentId,
): ProjectId | null {
  const ids = scope.refs.filter((ref) => ref.environmentId === environmentId);
  return ids.length === 1 ? ids[0]!.projectId : null;
}

export function isBotInScope(
  scope: BotProjectScope,
  environmentId: EnvironmentId,
  bot: Pick<Bot, "projects">,
): boolean {
  return scope.refs.some(
    (ref) => ref.environmentId === environmentId && bot.projects.includes(ref.projectId),
  );
}

/** The ids of the bots the section shows (null: all of them, no project is chosen). */
export function visibleBotIds(
  entries: ReadonlyArray<EnvironmentBot>,
  scope: BotProjectScope | null,
): ReadonlySet<BotId> | null {
  if (scope === null) return null;
  return new Set(
    entries
      .filter((entry) => isBotInScope(scope, entry.environmentId, entry.bot))
      .map((entry) => entry.bot.id),
  );
}

/** The layout's groups that still hold a visible bot. Without a scope, every group stays. */
export function visibleGroups(
  layout: BotLayout,
  visible: ReadonlySet<BotId> | null,
): BotLayout["groups"] {
  return visible === null
    ? layout.groups
    : layout.groups.filter((group) => group.botIds.some((id) => visible.has(id)));
}
