import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type {
  Bot,
  BotId,
  BotLayout,
  EnvironmentId,
  ProjectId,
  ScopedProjectRef,
} from "@yunoo/contracts";

/** A bot as the sidebar lists it, with the environment it lives on. */
export interface SidebarBot {
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot;
}

/** The project the sidebar is scoped to: one name, and its project in each environment that has one. */
export interface BotProjectScope {
  readonly name: string;
  readonly refs: ReadonlyArray<ScopedProjectRef>;
}

/**
 * The scope's projects in `environmentId`: a project id never means anything in another one.
 * A project listed under several folders of one environment has several; a bot joins the first.
 */
export function scopeProjectIds(
  scope: BotProjectScope,
  environmentId: EnvironmentId,
): ReadonlyArray<ProjectId> {
  return scope.refs
    .filter((ref) => ref.environmentId === environmentId)
    .map((ref) => ref.projectId);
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

/** The threads of the scope's projects: a bot linked to P and Q shows only its P tasks when P is chosen. */
export function threadsInScope<T extends { environmentId: EnvironmentId; projectId: ProjectId }>(
  threads: ReadonlyArray<T>,
  scope: BotProjectScope | null,
): ReadonlyArray<T> {
  return scope === null
    ? threads
    : threads.filter((thread) =>
        scope.refs.some(
          (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
        ),
      );
}

/** The ids of the bots the section shows (null: all of them, no project is chosen). */
export function visibleBotIds(
  entries: ReadonlyArray<SidebarBot>,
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

/**
 * The bots the sidebar shows, top to bottom: per environment, the ungrouped ones, then each open
 * group, as far as the project scope lets them. What Cmd 1 to 9 open in the bots mode.
 */
export function shownSidebarBots(input: {
  readonly layouts: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly layout: BotLayout;
  }>;
  readonly bots: ReadonlyArray<SidebarBot>;
  readonly scope: BotProjectScope | null;
  readonly isGroupCollapsed: (
    environmentId: EnvironmentId,
    groupId: BotLayout["groups"][number]["id"],
  ) => boolean;
}): ReadonlyArray<SidebarBot> {
  return input.layouts.flatMap(({ environmentId, layout }) => {
    const own = input.bots.filter((entry) => entry.environmentId === environmentId);
    const byId = new Map(own.map((entry) => [entry.bot.id, entry]));
    const visible = visibleBotIds(own, input.scope);
    const pick = (ids: ReadonlyArray<BotId>) =>
      ids.flatMap((id) => {
        const entry = byId.get(id);
        return entry === undefined || (visible !== null && !visible.has(id)) ? [] : [entry];
      });
    return [
      ...pick(layout.ungrouped),
      ...visibleGroups(layout, visible).flatMap((group) =>
        input.isGroupCollapsed(environmentId, group.id) ? [] : pick(group.botIds),
      ),
    ];
  });
}

/** The key of a bot's row in the sidebar, beside the thread and draft rows' own. */
export const sidebarBotRowKey = (environmentId: string, botId: string) =>
  `bot:${environmentId}:${botId}`;
