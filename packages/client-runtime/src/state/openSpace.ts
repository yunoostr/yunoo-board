import type {
  AutomationInboxItem,
  AutomationSummary,
  BotLayout,
  EnvironmentId,
  InboxItem,
  OrchestrationV2ThreadShell,
  ProjectId,
  SpaceId,
} from "@yunoo/contracts";

import type { EnvironmentAppTrouble } from "./appTroubles.ts";
import {
  botLayoutOfSpace,
  type ShownSpace,
  type ShownSpaces,
  spaceOfBot,
  spaceOfInboxItem,
  spaceOfThread,
  spacesOfAutomation,
  UNSENT_SPACE_ID,
  withBotLayoutOfSpace,
} from "./spaces.ts";
import { isLaterSpace, partOfImage } from "./sharedSpaces.ts";

/**
 * Names a space, and one server that holds it. Several can hold a part of the same one, under the
 * same id: compare with `sameSpace`, never by the server.
 */
export interface SpaceRef {
  readonly environmentId: EnvironmentId;
  readonly spaceId: SpaceId;
}

export interface ListedSpace extends ShownSpace {
  /** The first of `parts`. */
  readonly environmentId: EnvironmentId;
  /** Every server that holds a part of it, with its own bots. */
  readonly parts: ReadonlyArray<EnvironmentId>;
  /** The server to load `image` from. */
  readonly imageAt?: EnvironmentId;
  /** Deleted on another server: it goes once those that still hold it are back. */
  readonly isLeaving?: true;
}

/** The spaces of every server this app knows, and the one the person is in. */
export interface SpaceView {
  /**
   * By server, the oldest first, then in the owner's order: the same on every device. One that
   * several servers hold is where the first of them has it.
   */
  readonly spaces: ReadonlyArray<ListedSpace>;
  readonly servers: ReadonlyMap<EnvironmentId, ShownSpaces>;
  /** Null: everything shows, as "All" is chosen or there is only one space. */
  readonly open: ListedSpace | null;
}

export const spaceKey = (ref: SpaceRef): string =>
  ref.spaceId === UNSENT_SPACE_ID ? `${ref.environmentId}\u0000${ref.spaceId}` : ref.spaceId;

export const spaceRefOf = (space: ListedSpace): SpaceRef => ({
  environmentId: space.environmentId,
  spaceId: space.id,
});

export const sameSpace = (left: SpaceRef | null, right: SpaceRef | null) =>
  left === null || right === null ? left === right : spaceKey(left) === spaceKey(right);

/** A server added later comes last, and one that has not sent its spaces yet after it. */
function byAge(
  [leftId, left]: readonly [EnvironmentId, ShownSpaces],
  [rightId, right]: readonly [EnvironmentId, ShownSpaces],
) {
  const since = (server: ShownSpaces) =>
    server.spaces.find((space) => space.isDefault)?.createdAt || "\uffff";
  const [a, b] = [`${since(left)}\u0000${leftId}`, `${since(right)}\u0000${rightId}`];
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The parts of each space, joined under the name and look of the latest version. */
function joinedSpaces(
  servers: ReadonlyArray<readonly [EnvironmentId, ShownSpaces]>,
): ReadonlyArray<ListedSpace> {
  const joined = new Map<string, Array<{ environmentId: EnvironmentId; space: ShownSpace }>>();
  for (const [environmentId, server] of servers) {
    for (const space of server.spaces) {
      const key = spaceKey({ environmentId, spaceId: space.id });
      joined.set(key, [...(joined.get(key) ?? []), { environmentId, space }]);
    }
  }
  return [...joined.values()].map((held): ListedSpace => {
    const {
      image: _image,
      imageUpdatedAt: _imageUpdatedAt,
      ...latest
    } = held.map(({ space }) => space).reduce((a, b) => (isLaterSpace(b, a) ? b : a));
    const shown = partOfImage(held);
    const isDefault = held.some(({ space }) => space.isDefault);
    const isLeaving =
      !isDefault &&
      servers.some(([, { deleted }]) => (deleted.get(latest.id) ?? "") >= latest.updatedAt);
    return {
      ...latest,
      ...(shown?.space.image === undefined
        ? {}
        : { image: shown.space.image, imageAt: shown.environmentId }),
      environmentId: held[0]!.environmentId,
      parts: held.map(({ environmentId }) => environmentId),
      isDefault,
      ...(isLeaving && { isLeaving }),
    };
  });
}

/**
 * What a choice kept on the device opens. A space deleted since gives way to the default one of its
 * server, where its bots went; a server that is gone gives way to everything.
 */
export function spaceView(
  servers: ReadonlyMap<EnvironmentId, ShownSpaces>,
  chosen: SpaceRef | null,
): SpaceView {
  const spaces = joinedSpaces([...servers].sort(byAge));
  const find = (ref: SpaceRef) => spaces.find((space) => sameSpace(spaceRefOf(space), ref));
  const back = chosen === null ? undefined : servers.get(chosen.environmentId)?.defaultId;
  return {
    spaces,
    servers,
    open:
      chosen === null || spaces.length < 2
        ? null
        : (find(chosen) ??
          (back === undefined
            ? undefined
            : find({ environmentId: chosen.environmentId, spaceId: back })) ??
          null),
  };
}

const only = (
  view: SpaceView,
  environmentId: EnvironmentId,
  of: (server: ShownSpaces) => SpaceId,
): SpaceRef | null => {
  const server = view.servers.get(environmentId);
  return server === undefined ? null : { environmentId, spaceId: of(server) };
};

/** The space of a bot, or null on a server that is not listed. */
export const spaceRefOfBot = (view: SpaceView, environmentId: EnvironmentId, botId: string) =>
  only(view, environmentId, (server) => spaceOfBot(server, botId));

interface SpacedThread {
  readonly environmentId: EnvironmentId;
  readonly source: Pick<OrchestrationV2ThreadShell, "botId" | "originBot" | "spaceId">;
}

const saysNothing = ({ source }: SpacedThread) =>
  source.botId === undefined && source.originBot === undefined && source.spaceId === undefined;

/** A subagent's thread names no bot and no space: it is where the thread that started it is. */
export function spaceRefOfThread<Thread extends SpacedThread>(
  view: SpaceView,
  thread: Thread,
  parentOf: (thread: Thread) => Thread | null | undefined,
): SpaceRef | null {
  const seen = new Set<Thread>();
  let at = thread;
  while (saysNothing(at) && !seen.has(at)) {
    seen.add(at);
    at = parentOf(at) ?? at;
  }
  return only(view, at.environmentId, (server) => spaceOfThread(server, at.source));
}

export const spaceRefOfInboxItem = (
  view: SpaceView,
  environmentId: EnvironmentId,
  item: Pick<InboxItem, "botId" | "originBotId" | "spaceId">,
) => only(view, environmentId, (server) => spaceOfInboxItem(server, item));

/** Every space an automation shows in: one per bot it wakes that is in another. */
export const spaceRefsOfAutomation = (
  view: SpaceView,
  environmentId: EnvironmentId,
  automation: Pick<AutomationSummary, "bots" | "spaceId">,
): ReadonlyArray<SpaceRef> => {
  const server = view.servers.get(environmentId);
  return server === undefined
    ? []
    : spacesOfAutomation(server, automation).map((spaceId) => ({ environmentId, spaceId }));
};

/**
 * Whether the open space shows what is in these spaces. The one filter of every page: `null`, for
 * what no space could be told of, only shows under "All".
 */
export const isInOpenSpace = (
  view: SpaceView,
  of: SpaceRef | null | ReadonlyArray<SpaceRef>,
): boolean => {
  if (view.open === null) return true;
  const open = spaceRefOf(view.open);
  const refs = of === null ? [] : "spaceId" in of ? [of] : of;
  return refs.some((ref) => sameSpace(ref, open));
};

const everySpaceOf = (view: SpaceView, environmentId: EnvironmentId): ReadonlyArray<SpaceRef> =>
  view.spaces.filter((space) => space.parts.includes(environmentId)).map(spaceRefOf);

/** Whether the open space is on this server: what a server says of itself shows there. */
export const isServerInOpenSpace = (view: SpaceView, environmentId: EnvironmentId) =>
  isInOpenSpace(view, everySpaceOf(view, environmentId));

/** Where something with no bot and no space of its own shows. */
export const defaultSpaceRef = (view: SpaceView, environmentId: EnvironmentId) =>
  only(view, environmentId, (server) => server.defaultId);

/** The space to note on what is made on this server without a bot; none for the default one. */
export const spaceToMakeIn = (view: SpaceView, environmentId: EnvironmentId): SpaceId | undefined =>
  view.open === null ||
  !view.open.parts.includes(environmentId) ||
  view.servers.get(environmentId)?.defaultId === view.open.id
    ? undefined
    : view.open.id;

/** What an automation asks shows where the automation does; the default space has the others. */
export function spaceRefsOfAutomationItem(
  view: SpaceView,
  environmentId: EnvironmentId,
  item: Pick<AutomationInboxItem, "automationId"> & {
    /** The names of all those stopped by one same trouble. */
    readonly automations?: ReadonlyArray<string>;
  },
  automations: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly automation: Pick<AutomationSummary, "id" | "name" | "bots" | "spaceId">;
  }>,
): ReadonlyArray<SpaceRef> {
  const refs = automations.flatMap((entry) =>
    entry.environmentId === environmentId &&
    (entry.automation.id === item.automationId ||
      item.automations?.includes(entry.automation.name) === true)
      ? spaceRefsOfAutomation(view, environmentId, entry.automation)
      : [],
  );
  if (refs.length > 0) return refs;
  const home = defaultSpaceRef(view, environmentId);
  return home === null ? [] : [home];
}

interface ProjectRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

const projectKey = (ref: ProjectRef) => `${ref.environmentId}\u0000${ref.projectId}`;

/**
 * Tells the projects the open space uses: those of its bots and of its threads. A project two
 * spaces use is in both, and one that nobody uses is in the default space.
 */
export function projectsInOpenSpace<
  Thread extends SpacedThread & { readonly projectId: ProjectId },
>(
  view: SpaceView,
  bots: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bot: { readonly id: string; readonly projects: ReadonlyArray<ProjectId> };
  }>,
  threads: ReadonlyArray<Thread>,
  parentOf: (thread: Thread) => Thread | null | undefined,
): (ref: ProjectRef) => boolean {
  if (view.open === null) return () => true;
  const used = new Set<string>();
  const here = new Set<string>();
  const note = (ref: ProjectRef, space: SpaceRef | null) => {
    used.add(projectKey(ref));
    if (isInOpenSpace(view, space)) here.add(projectKey(ref));
  };
  for (const { environmentId, bot } of bots) {
    const space = spaceRefOfBot(view, environmentId, bot.id);
    for (const projectId of bot.projects) note({ environmentId, projectId }, space);
  }
  for (const thread of threads) note(thread, spaceRefOfThread(view, thread, parentOf));
  return (ref) =>
    here.has(projectKey(ref)) ||
    (!used.has(projectKey(ref)) && isInOpenSpace(view, defaultSpaceRef(view, ref.environmentId)));
}

/**
 * Where a bot made on this server is born, among the spaces it holds a part of: where the person
 * says, else the open space, else the server's default one. Null while it holds only one: there is
 * nothing to say or to choose.
 */
export function spaceOfNewBot(
  view: SpaceView,
  environmentId: EnvironmentId | null,
  chosen: SpaceId | null,
): { readonly space: ListedSpace; readonly spaces: ReadonlyArray<ListedSpace> } | null {
  if (environmentId === null) return null;
  const spaces = view.spaces.filter(
    ({ parts, isLeaving }) => parts.includes(environmentId) && isLeaving === undefined,
  );
  if (spaces.length < 2) return null;
  const space = [chosen, view.open?.id, view.servers.get(environmentId)?.defaultId]
    .map((id) => spaces.find((entry) => entry.id === id))
    .find((entry) => entry !== undefined);
  return space === undefined ? null : { space, spaces };
}

/** What an automation asks shows where the automation does; the default space has the others. */
export function spaceRefsOfAutomationItem(
  view: SpaceView,
  environmentId: EnvironmentId,
  item: Pick<AutomationInboxItem, "automationId"> & {
    /** The names of all those stopped by one same trouble. */
    readonly automations?: ReadonlyArray<string>;
  },
  automations: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly automation: Pick<AutomationSummary, "id" | "name" | "bots" | "spaceId">;
  }>,
): ReadonlyArray<SpaceRef> {
  const refs = automations.flatMap((entry) =>
    entry.environmentId === environmentId &&
    (entry.automation.id === item.automationId ||
      item.automations?.includes(entry.automation.name) === true)
      ? spaceRefsOfAutomation(view, environmentId, entry.automation)
      : [],
  );
  if (refs.length > 0) return refs;
  const home = defaultSpaceRef(view, environmentId);
  return home === null ? [] : [home];
}

/** An app that stops working shows where the bots that use it are; a plan used up, everywhere. */
export function spaceRefsOfAppTrouble(
  view: SpaceView,
  { environmentId, item }: EnvironmentAppTrouble,
): ReadonlyArray<SpaceRef> {
  const refs =
    item.kind === "lost"
      ? item.lost.bots.flatMap((bot) => spaceRefOfBot(view, environmentId, bot) ?? [])
      : [];
  return refs.length > 0 ? refs : everySpaceOf(view, environmentId);
}

interface ProjectRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

const projectKey = (ref: ProjectRef) => `${ref.environmentId}\u0000${ref.projectId}`;

/**
 * Tells the projects the open space uses: those of its bots and of its threads. A project two
 * spaces use is in both, and one that nobody uses is in the default space.
 */
export function projectsInOpenSpace<
  Thread extends SpacedThread & { readonly projectId: ProjectId },
>(
  view: SpaceView,
  bots: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bot: { readonly id: string; readonly projects: ReadonlyArray<ProjectId> };
  }>,
  threads: ReadonlyArray<Thread>,
  parentOf: (thread: Thread) => Thread | null | undefined,
): (ref: ProjectRef) => boolean {
  if (view.open === null) return () => true;
  const used = new Set<string>();
  const here = new Set<string>();
  const note = (ref: ProjectRef, space: SpaceRef | null) => {
    used.add(projectKey(ref));
    if (isInOpenSpace(view, space)) here.add(projectKey(ref));
  };
  for (const { environmentId, bot } of bots) {
    const space = spaceRefOfBot(view, environmentId, bot.id);
    for (const projectId of bot.projects) note({ environmentId, projectId }, space);
  }
  for (const thread of threads) note(thread, spaceRefOfThread(view, thread, parentOf));
  return (ref) =>
    here.has(projectKey(ref)) ||
    (!used.has(projectKey(ref)) && isInOpenSpace(view, defaultSpaceRef(view, ref.environmentId)));
}

/** One server's bots, as a list of bots shows them. */
interface BotsOfServer {
  readonly environmentId: EnvironmentId;
  readonly layout: BotLayout;
}

export type BotsOfSpace<List extends BotsOfServer> = List & {
  readonly space: ListedSpace;
  readonly server: ShownSpaces;
  /** The order of the whole server, which a change to `layout` is put back into. */
  readonly whole: BotLayout;
};

/** The order to save for the whole server once the one its space shows became `layout`. */
export const wholeBotLayout = (
  list: Pick<BotsOfSpace<BotsOfServer>, "space" | "server" | "whole">,
  layout: BotLayout,
): BotLayout =>
  list.server.spaces.length < 2
    ? layout
    : withBotLayoutOfSpace(list.whole, list.server, list.space.id, layout);

/**
 * The lists of bots to show: those of the open space, or of every one under "All". A space has one
 * per server that holds a part of it, one after the other.
 */
export function botListsOfSpaces<List extends BotsOfServer>(
  view: SpaceView,
  lists: ReadonlyArray<List>,
): ReadonlyArray<BotsOfSpace<List>> {
  return view.spaces
    .filter((space) => isInOpenSpace(view, spaceRefOf(space)))
    .flatMap((space) =>
      space.parts.flatMap((environmentId) => {
        const list = lists.find((candidate) => candidate.environmentId === environmentId);
        const server = view.servers.get(environmentId);
        if (list === undefined || server === undefined) return [];
        const { layout } = list;
        const bots = [...layout.ungrouped, ...layout.groups.flatMap((group) => group.botIds)].map(
          (id) => ({ id }),
        );
        return [
          {
            ...list,
            space,
            server,
            whole: layout,
            layout:
              server.spaces.length < 2 ? layout : botLayoutOfSpace(bots, layout, server, space.id),
          },
        ];
      }),
    );
}
