import {
  type AutomationSummary,
  type Bot,
  type BotId,
  type BotLayout,
  type InboxItem,
  type OrchestrationV2ThreadShell,
  type Space,
  SPACE_COLORS,
  SpaceId,
  type SpaceList,
  WS_METHODS,
} from "@yunoo/contracts";
import type { AsyncResult, Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { completeBotLayout } from "./bots.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  serverFeatureStatus,
  type ServerFeatureStatus,
} from "./runtime.ts";

/** A space with the name to show. */
export interface ShownSpace extends Omit<Space, "name"> {
  readonly name: string;
}

/** The one space of a server that has not sent any. It is no other server's, whatever its id. */
export const UNSENT_SPACE_ID = SpaceId.make("default");

/** The spaces of one server, and what tells the space of anything there. Never empty. */
export interface ShownSpaces {
  /** In the owner's order. */
  readonly spaces: ReadonlyArray<ShownSpace>;
  readonly defaultId: SpaceId;
  /** Only the bots outside the default space. */
  readonly ofBot: ReadonlyMap<string, SpaceId>;
  /** When each space it no longer has was deleted. */
  readonly deleted: ReadonlyMap<string, string>;
}

/**
 * The spaces to show of a server. One that predates them, or has not sent them yet, is one space
 * under its own name.
 */
export function shownSpaces(list: SpaceList | null, serverName: string): ShownSpaces {
  const spaces = (list?.spaces ?? []).map((space): ShownSpace => ({
    ...space,
    name: space.name ?? serverName,
  }));
  const first = spaces.find((space) => space.isDefault) ?? {
    id: UNSENT_SPACE_ID,
    name: serverName,
    color: SPACE_COLORS[0],
    icon: null,
    isDefault: true,
    createdAt: "",
    updatedAt: "",
  };
  return {
    spaces: spaces.includes(first) ? spaces : [first, ...spaces],
    defaultId: first.id,
    ofBot: new Map(list?.bots.map(({ botId, spaceId }) => [botId, spaceId])),
    deleted: new Map(list?.deleted?.map(({ id, deletedAt }) => [id, deletedAt])),
  };
}

const known = (spaces: ShownSpaces, id: SpaceId | undefined) =>
  spaces.spaces.find((space) => space.id === id)?.id;

/** The space of a bot of this server. */
export const spaceOfBot = (spaces: ShownSpaces, botId: string): SpaceId =>
  known(spaces, spaces.ofBot.get(botId)) ?? spaces.defaultId;

/** A thread is where its bot is; without one, where it was opened, else where its opener's bot is. */
export function spaceOfThread(
  spaces: ShownSpaces,
  thread: Pick<OrchestrationV2ThreadShell, "botId" | "originBot" | "spaceId">,
): SpaceId {
  if (thread.botId !== undefined) return spaceOfBot(spaces, thread.botId);
  const opened = known(spaces, thread.spaceId);
  if (opened !== undefined) return opened;
  // One with a link session is a bot of another server.
  return thread.originBot === undefined || thread.originBot.linkSessionId !== undefined
    ? spaces.defaultId
    : spaceOfBot(spaces, thread.originBot.botId);
}

/** As its thread, for a list that does not hold the thread. */
export const spaceOfInboxItem = (
  spaces: ShownSpaces,
  item: Pick<InboxItem, "botId" | "originBotId" | "spaceId">,
): SpaceId =>
  spaceOfThread(spaces, {
    botId: item.botId ?? undefined,
    originBot: item.originBotId === undefined ? undefined : { botId: item.originBotId },
    spaceId: item.spaceId,
  });

/**
 * The spaces an automation shows in: those of the bots it wakes on this server, else the one it
 * was made in. What it asks of the owner shows there too.
 */
export function spacesOfAutomation(
  spaces: ShownSpaces,
  automation: Pick<AutomationSummary, "bots" | "spaceId">,
): ReadonlyArray<SpaceId> {
  const ofBots = new Set((automation.bots ?? []).map((bot) => spaceOfBot(spaces, bot)));
  return ofBots.size > 0 ? [...ofBots] : [known(spaces, automation.spaceId) ?? spaces.defaultId];
}

const isGroupOf = (spaces: ShownSpaces, spaceId: SpaceId) => (group: BotLayout["groups"][number]) =>
  (known(spaces, group.spaceId) ?? spaces.defaultId) === spaceId;

/**
 * The part of the owner's order that one space shows. A bot moved from another space still has its
 * place in a group there: it comes last here, outside any group, and finds that place if it goes
 * back.
 */
export function botLayoutOfSpace(
  bots: ReadonlyArray<Pick<Bot, "id">>,
  layout: BotLayout,
  spaces: ShownSpaces,
  spaceId: SpaceId,
): BotLayout {
  const here = (botId: BotId) => spaceOfBot(spaces, botId) === spaceId;
  const all = completeBotLayout(bots, layout);
  const isHere = isGroupOf(spaces, spaceId);
  return {
    ungrouped: [
      ...all.ungrouped.filter(here),
      ...all.groups.filter((group) => !isHere(group)).flatMap((group) => group.botIds.filter(here)),
    ],
    groups: all.groups
      .filter(isHere)
      .map((group) => ({ ...group, spaceId, botIds: group.botIds.filter(here) })),
  };
}

/**
 * `shown` with the bots of `saved` that `isHidden`, each still after the same one, and in the order
 * they have among themselves: another space shows it.
 */
function withHidden(
  shown: ReadonlyArray<BotId>,
  saved: ReadonlyArray<BotId>,
  isHidden: (id: BotId) => boolean,
): ReadonlyArray<BotId> {
  const ids = [...shown];
  let next = 0;
  saved.forEach((id, index) => {
    if (!isHidden(id)) return;
    const previous = saved.slice(0, index).findLast((before) => ids.includes(before));
    const at = Math.max(next, previous === undefined ? 0 : ids.indexOf(previous) + 1);
    ids.splice(at, 0, id);
    next = at + 1;
  });
  return ids;
}

/**
 * The whole order once `part`, what one space shows, was changed: the one `setLayout` takes. A bot
 * moved to another space keeps its place in the group it left, for when it goes back.
 */
export function withBotLayoutOfSpace(
  layout: BotLayout,
  spaces: ShownSpaces,
  spaceId: SpaceId,
  part: BotLayout,
): BotLayout {
  const isHere = isGroupOf(spaces, spaceId);
  // Moved here, they show last: left there, they still have their place in another space's group.
  const visitors = layout.groups
    .filter((group) => !isHere(group))
    .flatMap((group) => group.botIds.filter((id) => spaceOfBot(spaces, id) === spaceId));
  // From the end, while they follow each other as saved: the rest was put where it is by hand.
  const ungrouped = [...part.ungrouped];
  let next = visitors.length;
  while (next > 0 && ungrouped.length > 0) {
    const at = visitors.lastIndexOf(ungrouped[ungrouped.length - 1]!, next - 1);
    if (at === -1) break;
    next = at;
    ungrouped.pop();
  }
  const placed = new Set([...ungrouped, ...part.groups.flatMap((group) => group.botIds)]);
  const isHidden = (id: BotId) => !placed.has(id);
  // Where they were among the others, for the apps that show every space as one.
  const at = layout.groups.findIndex(isHere);
  const before = at === -1 ? layout.groups : layout.groups.slice(0, at);
  const after = at === -1 ? [] : layout.groups.slice(at).filter((group) => !isHere(group));
  const keep = (group: BotLayout["groups"][number]) => ({
    ...group,
    botIds: group.botIds.filter(isHidden),
  });
  const deleted = layout.groups.filter(
    (group) => isHere(group) && !part.groups.some(({ id }) => id === group.id),
  );
  return {
    ungrouped: [
      ...withHidden(ungrouped, layout.ungrouped, isHidden),
      ...deleted.flatMap((group) => group.botIds.filter(isHidden)),
    ],
    groups: [
      ...before.map(keep),
      ...part.groups.map((group) => ({
        ...group,
        spaceId,
        botIds: withHidden(
          group.botIds,
          layout.groups.find(({ id }) => id === group.id)?.botIds ?? [],
          isHidden,
        ),
      })),
      ...after.map(keep),
    ],
  };
}

/** `unsupported`: the server predates spaces, so it is one space under its own name. */
export const spacesStatus: (
  result: AsyncResult.AsyncResult<SpaceList, unknown>,
) => ServerFeatureStatus = serverFeatureStatus;

export function createSpaceEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  // The server writes one change at a time; this keeps those of one device in the order made.
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  return {
    /** Every space and the bots in them, kept current by `spaces.subscribe`. */
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:spaces:list",
      tag: WS_METHODS.spacesSubscribe,
      // A server without spaces ends it with a defect; once updated, it answers.
      retryFailureOnNewSession: true,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:spaces:create",
      tag: WS_METHODS.spacesCreate,
      concurrency,
    }),
    /** Its name, its look and its bots; moving a bot is `addBots` on the space it goes to. */
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:spaces:update",
      tag: WS_METHODS.spacesUpdate,
      concurrency,
    }),
    reorder: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:spaces:reorder",
      tag: WS_METHODS.spacesReorder,
      concurrency,
    }),
    /** Answers with the bots that went to the default space. */
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:spaces:delete",
      tag: WS_METHODS.spacesDelete,
      concurrency,
    }),
  };
}
