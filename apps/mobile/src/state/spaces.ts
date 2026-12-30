import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  sameSpace,
  type SpaceRef,
  spaceRefOfThread,
  type SpaceView,
  spaceView,
} from "@yunoo/client-runtime/state/open-space";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import {
  createSpaceEnvironmentAtoms,
  shownSpaces,
  spacesStatus,
} from "@yunoo/client-runtime/state/spaces";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import type { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { useNewFrame } from "../new-design/frame/new-frame-context";
import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { environmentPresentations } from "./presentation";
import { type MachineSpaceList, spacesToKeep } from "./spaces.logic";
import { environmentThreadShells } from "./threads";
import { useAtomCommand } from "./use-atom-command";

export const spaceEnvironment = createSpaceEnvironmentAtoms(connectionAtomRuntime);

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
 * The spaces of every enabled machine, in the order of the catalog. Reading it asks each of them:
 * only the new navigation does, through the hooks below. The current one, which a tablet and an
 * unfolded phone keep, has no way to choose a space.
 */
const machineSpaceListsAtom = Atom.make((get): ReadonlyArray<MachineSpaceList> => {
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

export const spaceViewAtom = Atom.make((get): SpaceView => {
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

const noSpacesAtom = Atom.make<SpaceView>({ spaces: [], servers: new Map(), open: null });

/**
 * Every space, and the open one. What a page shows goes through `isInOpenSpace`. The current
 * navigation has nowhere to choose a space: it shows everything.
 */
export const useSpaceView = (): SpaceView =>
  useAtomValue(useNewFrame() ? spaceViewAtom : noSpacesAtom);

/** The spaces now, for a handler. */
export const readSpaceView = (): SpaceView => appAtomRegistry.get(spaceViewAtom);

/**
 * Whether the spaces of a machine are known, sent now or kept from before, and so is the open one:
 * until then, nothing says where a thread is.
 */
export const areSpacesKnownAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    if (!AsyncResult.isSuccess(get(mobilePreferencesAtom))) return false;
    const machine = get(machineSpaceListsAtom).find(
      (entry) => entry.environmentId === environmentId,
    );
    return (
      machine !== undefined &&
      (machine.list !== null ||
        machine.unsupported ||
        get(knownSpacesAtom)?.[environmentId] !== undefined)
    );
  }).pipe(Atom.withLabel(`mobile-spaces-known:${environmentId}`)),
);

type ReadAtom = <A>(atom: Atom.Atom<A>) => A;

/** The thread that started this one, which says where a subagent's is. */
export const parentShell = ({ environmentId, lineage }: EnvironmentThreadShell, read: ReadAtom) =>
  lineage.parentThreadId === null
    ? null
    : read(
        environmentThreadShells.quietThreadShellAtom({
          environmentId,
          threadId: lineage.parentThreadId,
        }),
      );

/** The space of a thread; null on a machine that is not listed. */
export const spaceRefOfShell = (view: SpaceView, thread: EnvironmentThreadShell, read: ReadAtom) =>
  spaceRefOfThread(view, thread, (child) => parentShell(child, read));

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

const keepNothingAtom = Atom.make(null);

export const useKeepSpaces = () => useAtomMount(useNewFrame() ? keepSpacesAtom : keepNothingAtom);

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

const noMachinesAtom = Atom.make<ReadonlyArray<EnvironmentId>>([]);

/** The connected machines that have spaces and let this phone change them. */
export const useEditableSpaceMachines = () =>
  useAtomValue(useNewFrame() ? editableAtom : noMachinesAtom);
