import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import {
  type ListedSpace,
  sameSpace,
  spaceKey,
  type SpaceRef,
  spaceRefOf,
  spaceRefOfInboxItem,
  type SpaceView,
  spaceView,
} from "@yunoo/client-runtime/state/open-space";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import { createSpaceRepairer } from "@yunoo/client-runtime/state/shared-spaces";
import {
  createSpaceEnvironmentAtoms,
  shownSpaces,
  spacesStatus,
} from "@yunoo/client-runtime/state/spaces";
import { type EnvironmentId, inboxBadgeCount } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { newDesignEnabledAtom } from "../new-design/useNewDesignEnabled";
import { appAtomRegistry } from "./atom-registry";
import { useInbox } from "./inbox";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { environmentPresentations } from "./presentation";
import { liveSpaces, type MachineSpaceList, spacesToKeep } from "./spaces.logic";
import { useAtomCommand } from "./use-atom-command";

export const spaceEnvironment = createSpaceEnvironmentAtoms(connectionAtomRuntime);

const sameIds = (a: ReadonlyArray<EnvironmentId>, b: ReadonlyArray<EnvironmentId>) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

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
      entry.connected === other.connected &&
      entry.away === other.away &&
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
          connected: presentation.connection.phase === "connected",
          away: isEnvironmentAway(presentation.connection.phase),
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
      (space) => space.parts.includes(ref.environmentId) && sameSpace(spaceRefOf(space), ref),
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

const awayAtom = Atom.make((get): ReadonlyArray<EnvironmentId> =>
  get(machineSpaceListsAtom).flatMap(({ environmentId, away }) => (away ? [environmentId] : [])),
).pipe(
  Atom.withEquality<ReadonlyArray<EnvironmentId>>(sameIds),
  Atom.withLabel("mobile-away-spaces"),
);

/** Whether every machine that holds a space is away: it is drawn in gray. */
export function useIsSpaceAway(): (space: Pick<ListedSpace, "parts">) => boolean {
  const away = useAtomValue(awayAtom);
  return (space) => space.parts.every((part) => away.includes(part));
}

const editableAtom = Atom.make((get): ReadonlyArray<EnvironmentId> =>
  liveSpaces(get(machineSpaceListsAtom)).flatMap(({ environmentId }) =>
    get(spaceEnvironment.update.permissionAtom(environmentId)) ? [environmentId] : [],
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<EnvironmentId>>(sameIds),
  Atom.withLabel("mobile-editable-spaces"),
);

const liveSpacesAtom = Atom.make((get) => ({
  editable: get(editableAtom),
  machines: liveSpaces(get(machineSpaceListsAtom)),
})).pipe(Atom.withLabel("mobile-live-spaces"));

/** The connected machines that have spaces and let this phone change them. */
export const useEditableSpaceMachines = () => useAtomValue(editableAtom);

/** Makes the machines agree on the spaces they share, as long as this phone is connected to them. */
const repairSpacesAtom = Atom.make((get) => {
  const { registry } = get;
  const options = { reportFailure: false };
  // One that fails gets another try at the next change of either machine.
  const repair = createSpaceRepairer((change) => {
    const { environmentId } = change;
    void (change.kind === "update"
      ? runAtomCommand(
          registry,
          spaceEnvironment.update,
          { environmentId, input: change.input },
          options,
        )
      : runAtomCommand(
          registry,
          spaceEnvironment.remove,
          { environmentId, input: change.input },
          options,
        ));
  });
  get.subscribe(
    liveSpacesAtom,
    ({ editable, machines }) => repair(machines, (id) => editable.includes(id)),
    { immediate: true },
  );
  return null;
}).pipe(Atom.withLabel("mobile-repair-spaces"));

export const useRepairSpaces = () => useAtomMount(repairSpacesAtom);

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
