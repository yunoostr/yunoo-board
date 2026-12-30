// A space that several servers hold. They never talk to each other: each has the space under the same
// id, with its own copy of the name and look, and only its own bots. An app that is connected to
// them copies the latest version to the others.
import type {
  BotId,
  EnvironmentId,
  Space,
  SpaceCreateInput,
  SpaceDeleteInput,
  SpaceId,
  SpaceImage,
  SpaceList,
  SpaceUpdateInput,
} from "@yunoo/contracts";

/** The longest name a space can be given; a server's own can be longer. */
const NAME_MAX = 64;

/** Whether `space` is right where the two differ. A server's own space wins a tie. */
export const isLaterSpace = (
  space: Pick<Space, "updatedAt" | "isDefault">,
  than: Pick<Space, "updatedAt" | "isDefault">,
) =>
  space.updatedAt === than.updatedAt
    ? space.isDefault && !than.isDefault
    : space.updatedAt > than.updatedAt;

/**
 * The part whose picture is right: one of the latest version that has one. A server that only just
 * started holding the space has that version before the picture, so having none says nothing beside
 * one that does. A picture taken away is a later version, which none has.
 */
export const partWithImage = <Part extends { readonly space: Pick<Space, "updatedAt" | "image"> }>(
  parts: ReadonlyArray<Part>,
  latest: Pick<Space, "updatedAt">,
): Part | undefined =>
  parts.find(({ space }) => space.updatedAt === latest.updatedAt && space.image !== undefined);

/** What one connected server sent, now. */
export interface LiveSpaces {
  readonly environmentId: EnvironmentId;
  readonly serverName: string;
  readonly list: SpaceList;
}

/** A change to make on one server so that it agrees with the others. */
export type SpaceRepair =
  | {
      readonly kind: "update";
      readonly environmentId: EnvironmentId;
      readonly input: SpaceUpdateInput;
      /**
       * To read there and send with the rest. If it can't be read, send nothing: the server would
       * hold this version with the picture of another.
       */
      readonly image?: { readonly from: EnvironmentId; readonly name: SpaceImage };
    }
  | {
      readonly kind: "delete";
      readonly environmentId: EnvironmentId;
      readonly input: SpaceDeleteInput;
    };

/**
 * What to change for the servers to agree on the spaces they share. Only from what they sent
 * themselves, never from a copy kept on the device. Several devices may do it at once: each server
 * refuses a version older than its own. No bot is ever moved but those of a deleted space.
 */
export function spaceRepairs(servers: ReadonlyArray<LiveSpaces>): ReadonlyArray<SpaceRepair> {
  const parts = new Map<
    SpaceId,
    Array<{ environmentId: EnvironmentId; space: Space; isServerName: boolean }>
  >();
  const deleted = new Map<SpaceId, string>();
  // The same order on every device, for them to agree on a tie.
  for (const { environmentId, serverName, list } of [...servers].sort((a, b) =>
    a.environmentId < b.environmentId ? -1 : 1,
  )) {
    for (const space of list.spaces) {
      const name = (space.name ?? serverName).slice(0, NAME_MAX).trim();
      const part = { environmentId, space: { ...space, name }, isServerName: space.name === null };
      parts.set(space.id, [...(parts.get(space.id) ?? []), part]);
    }
    for (const { id, deletedAt } of list.deleted ?? []) {
      if (deletedAt > (deleted.get(id) ?? "")) deleted.set(id, deletedAt);
    }
  }
  return [...parts].flatMap(([id, held]): ReadonlyArray<SpaceRepair> => {
    const { space: latest, isServerName } = held.reduce((a, b) =>
      isLaterSpace(b.space, a.space) ? b : a,
    );
    const deletedAt = deleted.get(id);
    // Changed since on another server, it stays there. A server's own space is never deleted.
    if (
      deletedAt !== undefined &&
      deletedAt >= latest.updatedAt &&
      !held.some(({ space }) => space.isDefault)
    ) {
      return held.map(({ environmentId }) => ({
        kind: "delete",
        environmentId,
        input: { id, deletedAt },
      }));
    }
    const { name, color, icon, updatedAt } = latest;
    if (name === null || name === "") return [];
    const shown = partWithImage(held, latest);
    const image = shown?.space.image;
    return held.flatMap(({ environmentId, space }) =>
      space.updatedAt === updatedAt &&
      // Two devices can know a server under two names: they would correct each other forever.
      (space.name === name || isServerName) &&
      space.color === color &&
      space.icon === icon &&
      space.image === image
        ? []
        : [
            {
              kind: "update",
              environmentId,
              input: {
                id,
                name,
                color,
                icon,
                ...(image === undefined && space.image !== undefined ? { image: null } : {}),
                copyOf: updatedAt,
              },
              ...(shown === undefined || image === undefined || space.image === image
                ? {}
                : { image: { from: shown.environmentId, name: image } }),
            },
          ],
    );
  });
}

/**
 * Makes the repairs as the servers send their spaces. One that fails is not asked again until
 * something changes: it would fail in a loop.
 */
export function createSpaceRepairer(run: (repair: SpaceRepair) => void) {
  let asked = new Set<string>();
  return (
    servers: ReadonlyArray<LiveSpaces>,
    canChange: (environmentId: EnvironmentId) => boolean,
  ) => {
    const repairs = spaceRepairs(servers).filter(({ environmentId }) => canChange(environmentId));
    const next = new Set<string>();
    for (const repair of repairs) {
      const key = JSON.stringify(repair);
      next.add(key);
      if (!asked.has(key)) run(repair);
    }
    asked = next;
  };
}

/**
 * Gives a server that holds none of the space a part of it, with these bots of its own. Its picture
 * comes with the repairs.
 */
export const newPartOfSpace = (
  space: Pick<Space, "id" | "color" | "icon" | "updatedAt"> & { readonly name: string },
  addBots: ReadonlyArray<BotId>,
): SpaceCreateInput => ({
  name: space.name.slice(0, NAME_MAX).trim(),
  color: space.color,
  icon: space.icon,
  addBots,
  shared: { id: space.id, updatedAt: space.updatedAt },
});
