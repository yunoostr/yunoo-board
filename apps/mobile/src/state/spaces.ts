import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  sameSpace,
  spaceKey,
  type SpaceRef,
  spaceRefOfInboxItem,
  type SpaceView,
  spaceView,
} from "@yunoo/client-runtime/state/open-space";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import {
  createSpaceEnvironmentAtoms,
  shownSpaces,
  spacesStatus,
} from "@yunoo/client-runtime/state/spaces";
import { type EnvironmentId, inboxBadgeCount, type SpaceList } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { newDesignEnabledAtom } from "../new-design/useNewDesignEnabled";
import { appAtomRegistry } from "./atom-registry";
import { useInbox } from "./inbox";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { environmentPresentations } from "./presentation";
import { useAtomCommand } from "./use-atom-command";

export const spaceEnvironment = createSpaceEnvironmentAtoms(connectionAtomRuntime);

interface MachineSpaceList {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Null until the machine sends its spaces. */
  readonly list: SpaceList | null;
  /** The machine predates spaces: what this phone kept of them no longer holds. */
  readonly unsupported: boolean;
}

const sameLists = (
  a: ReadonlyArray<MachineSpaceList>,
  b: ReadonlyArray<MachineSpaceList>,
): boolean =>
  a.length === b.length &&
  a.every((entry, index) => {
    const other = b[index];
    return (
      entry.environmentId === other?.environmentId &&
      entry.label === other.label &&
      entry.list === other.list &&
      entry.unsupported === other.unsupported
    );
  });

/**
 * The spaces of every enabled machine, in the order of the catalog. The current design has no way
 * to choose a space: it asks no machine and shows them all.
 */
const machineSpaceListsAtom = Atom.make((get): ReadonlyArray<MachineSpaceList> => {
  if (!get(newDesignEnabledAtom)) return [];
  return [...get(environmentPresentations.presentationsAtom)].flatMap(
    ([environmentId, presentation]) => {
      if (!presentation.entry.enabled) return [];
      const result = get(spaceEnvironment.list({ environmentId, input: {} }));
      return [
        {
          environmentId,
          label: presentation.entry.target.label,
          list: AsyncResult.getOrElse(result, () => null),
          unsupported: spacesStatus(result) === "unsupported",
        },
      ];
    },
  );
}).pipe(
  Atom.withEquality<ReadonlyArray<MachineSpaceList>>(sameLists),
  Atom.withLabel("mobile-machine-space-lists"),
);

const openSpaceAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences) ? (preferences.value.openSpace ?? null) : null;
}).pipe(Atom.withEquality<SpaceRef | null>(sameSpace), Atom.withLabel("mobile-open-space"));

const knownSpacesAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences) ? preferences.value.knownSpaces : undefined;
}).pipe(Atom.withLabel("mobile-known-spaces"));

const spaceViewAtom = Atom.make((get): SpaceView => {
  const known = get(knownSpacesAtom) ?? {};
  return spaceView(
    new Map(
      get(machineSpaceListsAtom).map(({ environmentId, label, list, unsupported }) => [
        environmentId,
        shownSpaces(list ?? (unsupported ? null : (known[environmentId] ?? null)), label),
      ]),
    ),
    get(openSpaceAtom),
  );
}).pipe(Atom.withLabel("mobile-space-view"));

/** Every space, and the open one. What a page shows goes through `isInOpenSpace`. */
export const useSpaceView = (): SpaceView => useAtomValue(spaceViewAtom);

/** The spaces now, for a handler. */
export const readSpaceView = (): SpaceView => appAtomRegistry.get(spaceViewAtom);

/** Opens a space, or all of them for null, and keeps the choice on this phone. */
export function useOpenSpace(): (space: SpaceRef | null) => void {
  const save = useAtomCommand(saveMobilePreferences);
  return (space) => void save({ openSpace: space });
}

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

/** Keeps the spaces the machines send on this phone, and drops those of a removed machine. */
const keepSpacesAtom = Atom.make((get) => {
  get.subscribe(
    machineSpaceListsAtom,
    (lists) => {
      // Before the catalog is read, no machine is listed: that says nothing of what was kept.
      if (lists.length === 0) return;
      const next = spacesToKeep(lists, get.once(knownSpacesAtom) ?? {});
      if (next !== null) {
        void runAtomCommand(get.registry, saveMobilePreferences, { knownSpaces: next });
      }
    },
    { immediate: true },
  );
  return null;
}).pipe(Atom.withLabel("mobile-keep-spaces"));

export const useKeepSpaces = () => useAtomMount(keepSpacesAtom);

/** Resolves once the machine's own list has the space, so that opening it finds it. */
export function whenSpaceListed(ref: SpaceRef, timeoutMs = 5_000): Promise<void> {
  const listed = () =>
    readSpaceView().spaces.some(
      (space) => space.environmentId === ref.environmentId && space.id === ref.spaceId,
    );
  return new Promise((resolve) => {
    if (listed()) return resolve();
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    const stop = appAtomRegistry.subscribe(spaceViewAtom, () => {
      if (listed()) done();
    });
  });
}

const editableAtom = Atom.make((get): ReadonlyArray<EnvironmentId> => {
  const presentations = get(environmentPresentations.presentationsAtom);
  return get(machineSpaceListsAtom).flatMap(({ environmentId, list }) =>
    list !== null &&
    presentations.get(environmentId)?.connection.phase === "connected" &&
    get(spaceEnvironment.update.permissionAtom(environmentId))
      ? [environmentId]
      : [],
  );
}).pipe(
  Atom.withEquality<ReadonlyArray<EnvironmentId>>(
    (a, b) => a.length === b.length && a.every((id, index) => id === b[index]),
  ),
  Atom.withLabel("mobile-editable-spaces"),
);

/** The connected machines that have spaces and let this phone change them. */
export const useEditableSpaceMachines = () => useAtomValue(editableAtom);

/** The spaces where a decision waits for the person, by `spaceKey`. */
export function useWaitingSpaces(view: SpaceView): ReadonlySet<string> {
  const { pending } = useInbox();
  return new Set(
    pending.flatMap(({ environmentId, item }) => {
      const space = spaceRefOfInboxItem(view, environmentId, item);
      return space === null || inboxBadgeCount([item]) === 0 ? [] : [spaceKey(space)];
    }),
  );
}
