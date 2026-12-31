import type { LiveSpaces } from "@yunoo/client-runtime/state/shared-spaces";
import type { EnvironmentId, SpaceList } from "@yunoo/contracts";

export interface MachineSpaceList {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Null until the machine sends its spaces. */
  readonly list: SpaceList | null;
  readonly connected: boolean;
  /** The machine is away, not just still being reached: its spaces are only a memory. */
  readonly away: boolean;
  /** The machine predates spaces: what this phone kept of them no longer holds. */
  readonly unsupported: boolean;
}

/** What the connected machines sent, without the list a machine left behind when it went away. */
export const liveSpaces = (machines: ReadonlyArray<MachineSpaceList>): ReadonlyArray<LiveSpaces> =>
  machines.flatMap(({ environmentId, label, list, connected }) =>
    list !== null && connected ? [{ environmentId, serverName: label, list }] : [],
  );

/**
 * The spaces to keep on this phone: those the machines sent, and those kept of a machine that has
 * not sent its own yet. Null when that is what is kept already.
 */
export function spacesToKeep(
  lists: ReadonlyArray<Pick<MachineSpaceList, "environmentId" | "list" | "unsupported">>,
  known: Readonly<Record<EnvironmentId, SpaceList>>,
): Readonly<Record<EnvironmentId, SpaceList>> | null {
  const kept = lists.flatMap(({ environmentId, list, unsupported }) => {
    const spaces = list ?? (unsupported ? undefined : known[environmentId]);
    return spaces === undefined ? [] : [[environmentId, spaces] as const];
  });
  const same =
    kept.length === Object.keys(known).length &&
    kept.every(([environmentId, spaces]) => {
      const before = known[environmentId];
      return before === spaces || JSON.stringify(before) === JSON.stringify(spaces);
    });
  return same ? null : Object.fromEntries(kept);
}
