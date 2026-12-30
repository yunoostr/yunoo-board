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

/** The name of a space as another server can hold it: a server's own can be longer. */
export const nameToCopy = (name: string) => name.slice(0, 64).trim();

/** Whether `space` is right where the two differ. A server's own space wins a tie. */
export const isLaterSpace = (
  space: Pick<Space, "updatedAt" | "isDefault">,
  than: Pick<Space, "updatedAt" | "isDefault">,
) =>
  space.updatedAt === than.updatedAt
    ? space.isDefault && !than.isDefault
    : space.updatedAt > than.updatedAt;

/**
 * The part whose picture is right, or whose lack of one is: the last that was told of either. The
 * version of the name says nothing of it, as a space can be renamed on a server that only just
 * started holding it, before the picture is there.
 */
export function partOfImage<Part extends { readonly space: Pick<Space, "imageUpdatedAt"> }>(
  parts: ReadonlyArray<Part>,
): Part | undefined {
  const version = ({ space }: Part) => space.imageUpdatedAt ?? "";
  return parts
    .filter((part) => version(part) !== "")
    .reduce<Part | undefined>(
      (a, b) => (a === undefined || version(b) > version(a) ? b : a),
      undefined,
    );
}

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
      /** To read there and send as `input.image`. If it can't be read, send nothing. */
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
      const name = nameToCopy(space.name ?? serverName);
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
    const looks = held.flatMap(({ environmentId, space }): ReadonlyArray<SpaceRepair> =>
      name === null ||
      name === "" ||
      (space.updatedAt === updatedAt &&
        // Two devices can know a server under two names: they would correct each other forever.
        (space.name === name || isServerName) &&
        space.color === color &&
        space.icon === icon)
        ? []
        : [
            {
              kind: "update",
              environmentId,
              input: { id, name, color, icon, copyOf: updatedAt },
            },
          ],
    );
    const told = partOfImage(held);
    if (told?.space.imageUpdatedAt === undefined) return looks;
    const { image, imageUpdatedAt: imageCopyOf } = told.space;
    const pictures = held.flatMap(({ environmentId, space }): ReadonlyArray<SpaceRepair> => {
      if (space.imageUpdatedAt === imageCopyOf && space.image === image) return [];
      const kind = "update";
      return image === undefined
        ? [{ kind, environmentId, input: { id, image: null, imageCopyOf } }]
        : [
            {
              kind,
              environmentId,
              input: { id, imageCopyOf },
              image: { from: told.environmentId, name: image },
            },
          ];
    });
    return [...looks, ...pictures];
  });
}

/**
 * Makes the repairs as the servers send their spaces. `run` says whether it was made: one that was
 * not is asked again the next time any server sends its spaces, not before, or it would fail in a
 * loop.
 */
export function createSpaceRepairer(run: (repair: SpaceRepair) => Promise<boolean>) {
  const asked = new Set<string>();
  return (
    servers: ReadonlyArray<LiveSpaces>,
    canChange: (environmentId: EnvironmentId) => boolean,
  ) => {
    const repairs = spaceRepairs(servers).filter(({ environmentId }) => canChange(environmentId));
    const next = new Map(repairs.map((repair) => [JSON.stringify(repair), repair]));
    for (const key of asked) if (!next.has(key)) asked.delete(key);
    for (const [key, repair] of next) {
      if (asked.has(key)) continue;
      asked.add(key);
      void run(repair).then((isMade) => (isMade ? undefined : asked.delete(key)));
    }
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
  name: nameToCopy(space.name),
  color: space.color,
  icon: space.icon,
  addBots,
  shared: { id: space.id, updatedAt: space.updatedAt },
});
