import { useAtomValue } from "@effect/atom-react";
import {
  type BotsOfSpace,
  botListsOfSpaces,
  defaultSpaceRef,
  isInOpenSpace,
  projectsInOpenSpace,
  sameSpace,
  spaceKey,
  spaceRefOf,
  spaceRefOfBot,
  type ListedSpace,
  spaceRefOfInboxItem,
  spaceRefOfThread,
  spaceRefsOfAppTrouble,
  spaceRefsOfAutomation,
  spaceRefsOfAutomationItem,
  spaceToMakeIn,
  spaceView,
  type SpaceRef,
  type SpaceView,
} from "@yunoo/client-runtime/state/open-space";
import {
  createSpaceEnvironmentAtoms,
  shownSpaces,
  spacesStatus,
} from "@yunoo/client-runtime/state/spaces";
import { createSpaceRepairer } from "@yunoo/client-runtime/state/shared-spaces";
import { resolveAssetUrl } from "@yunoo/client-runtime/state/assets";
import { executeAtomQuery, runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import {
  type EnvironmentId,
  inboxBadgeCount,
  type SpaceId,
  type SpaceImage,
  type SpaceList,
  type SpaceUpdateInput,
} from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { type InboxPageEntry, inboxPage } from "../components/inbox/inbox.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { isNewDesign, useNewDesign } from "../hooks/useNewDesign";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useSpaceStore } from "../spaceStore";
import { useAppTroubles } from "./appTroubles";
import { needsOwner, useAutomationProposals, useAutomations } from "./automations";
import { useWorkflowQuestions } from "./codeWorkflows";
import { readThreadShell, readThreadShells, useQuietThreadShellsWhile } from "./entities";
import { useAutomationInbox, useEnvironmentInbox, useInboxBadgeCount } from "./inbox";
import { readFileAsDataUrl } from "../lib/imageCompression";
import { assetEnvironment } from "./assets";
import { AWAY_PHASES, readSidebarBots, type SidebarBots, useEnvironmentBots } from "./bots";
import { environmentSummaries } from "./presentation";
import { readPreparedConnection } from "./session";

export const spaceEnvironment = createSpaceEnvironmentAtoms(connectionAtomRuntime);

interface ServerSpaceList {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Null until the server sends its spaces. */
  readonly list: SpaceList | null;
  /** The server is disconnected: its spaces are only a memory. */
  readonly away: boolean;
  /** The server predates spaces: what this device kept of them no longer holds. */
  readonly unsupported: boolean;
}

const sameIds = (a: ReadonlyArray<EnvironmentId>, b: ReadonlyArray<EnvironmentId>) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** The spaces of every enabled server. */
const serverSpaceListsAtom = Atom.make((get): ReadonlyArray<ServerSpaceList> =>
  get(environmentSummaries.environmentsAtom).flatMap((environment) => {
    if (!environment.isEnabled) return [];
    const { environmentId, environmentLabel: label } = environment;
    const result = get(spaceEnvironment.list({ environmentId, input: {} }));
    return [
      {
        environmentId,
        label,
        list: AsyncResult.getOrElse(result, () => null),
        away: AWAY_PHASES.has(environment.connectionState),
        unsupported: spacesStatus(result) === "unsupported",
      },
    ];
  }),
).pipe(
  Atom.withEquality<ReadonlyArray<ServerSpaceList>>(
    (a, b) =>
      a.length === b.length &&
      a.every((entry, index) => {
        const other = b[index];
        return (
          entry.environmentId === other?.environmentId &&
          entry.label === other.label &&
          entry.list === other.list &&
          entry.away === other.away &&
          entry.unsupported === other.unsupported
        );
      }),
  ),
  Atom.withLabel("web-server-space-lists"),
);

function viewOf(
  lists: ReadonlyArray<ServerSpaceList>,
  { known, open }: Pick<ReturnType<typeof useSpaceStore.getState>, "known" | "open">,
): SpaceView {
  return spaceView(
    new Map(
      lists.map(({ environmentId, label, list, unsupported }) => [
        environmentId,
        shownSpaces(list ?? (unsupported ? null : (known[environmentId] ?? null)), label),
      ]),
    ),
    open,
  );
}

/** The current design has no way to choose a space: it asks no server and shows them all. */
const noSpaceListsAtom = Atom.make<ReadonlyArray<ServerSpaceList>>([]);

/** Every space, and the open one. What a page shows goes through `isInOpenSpace`. */
export function useSpaceView(): SpaceView {
  const newDesign = useNewDesign();
  const lists = useAtomValue(newDesign ? serverSpaceListsAtom : noSpaceListsAtom);
  const known = useSpaceStore((state) => state.known);
  const open = useSpaceStore((state) => state.open);
  return viewOf(lists, { known, open });
}

/** The spaces now, for a handler of the new design. */
export const readSpaceView = (): SpaceView =>
  viewOf(appAtomRegistry.get(serverSpaceListsAtom), useSpaceStore.getState());

/** Keeps the spaces the servers send on this device, and drops those of a removed server. */
export function keepSpaceLists(): () => void {
  return appAtomRegistry.subscribe(
    serverSpaceListsAtom,
    (lists) => {
      const { known, keep } = useSpaceStore.getState();
      const next = Object.fromEntries(
        lists.flatMap(({ environmentId, list, unsupported }) => {
          const kept = list ?? (unsupported ? undefined : known[environmentId]);
          return kept === undefined ? [] : [[environmentId, kept]];
        }),
      );
      // Before the catalog is read, no server is listed: that says nothing of what was kept.
      if (lists.length > 0) keep(next);
    },
    { immediate: true },
  );
}

/** Resolves once the server's own list has the space, so that opening it finds it. */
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
    const stop = appAtomRegistry.subscribe(serverSpaceListsAtom, () => {
      if (listed()) done();
    });
  });
}

const noneAwayAtom = Atom.make<ReadonlyArray<EnvironmentId>>([]);
const awayAtom = Atom.make((get): ReadonlyArray<EnvironmentId> =>
  get(serverSpaceListsAtom).flatMap(({ environmentId, away }) => (away ? [environmentId] : [])),
).pipe(Atom.withEquality<ReadonlyArray<EnvironmentId>>(sameIds), Atom.withLabel("web-away-spaces"));

/** Whether every server that holds a space is disconnected: it is drawn in gray. */
export function useIsSpaceAway(): (space: Pick<ListedSpace, "parts">) => boolean {
  const away = useAtomValue(useNewDesign() ? awayAtom : noneAwayAtom);
  return (space) => space.parts.every((part) => away.includes(part));
}

/** The picture of a space as its server holds it, to send to another one; null when out of reach. */
async function readSpaceImage(environmentId: EnvironmentId, image: SpaceImage) {
  const signed = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: { resource: { _tag: "space-image", image } },
    }),
    { reportFailure: false, refresh: true },
  );
  const connection = readPreparedConnection(environmentId);
  if (signed._tag !== "Success" || connection === null) return null;
  const url = resolveAssetUrl(connection.httpBaseUrl, signed.value.relativeUrl);
  const response = url === null ? null : await fetch(url, { signal: AbortSignal.timeout(60_000) });
  return response?.ok === true ? readFileAsDataUrl(await response.blob()) : null;
}

/** Makes the servers agree on the spaces they share, as long as this app is connected to them. */
export function startSpaceRepairs(): () => void {
  const update = async (environmentId: EnvironmentId, input: SpaceUpdateInput) => {
    const target = { environmentId, input };
    const quiet = { reportFailure: false };
    const result = await runAtomCommand(appAtomRegistry, spaceEnvironment.update, target, quiet);
    return result._tag === "Success";
  };
  const repair = createSpaceRepairer(async (change) => {
    const { environmentId } = change;
    if (change.kind === "delete") {
      const result = await runAtomCommand(
        appAtomRegistry,
        spaceEnvironment.remove,
        { environmentId, input: change.input },
        { reportFailure: false },
      );
      return result._tag === "Success";
    }
    if (change.image === undefined) return update(environmentId, change.input);
    const image = await readSpaceImage(change.image.from, change.image.name).catch(() => null);
    return image !== null && update(environmentId, { ...change.input, image });
  });
  const connectedListsAtom = Atom.make((get) => {
    const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
    return {
      editable: get(editableAtom),
      servers: get(serverSpaceListsAtom).flatMap(({ environmentId, label, list }) =>
        list !== null && connected.includes(environmentId)
          ? [{ environmentId, serverName: label, list }]
          : [],
      ),
    };
  });
  return appAtomRegistry.subscribe(
    connectedListsAtom,
    ({ editable, servers }) => repair(servers, (id) => editable.includes(id)),
    { immediate: true },
  );
}

const parentShell = (thread: EnvironmentThreadShell) =>
  thread.lineage.parentThreadId === null
    ? null
    : readThreadShell({
        environmentId: thread.environmentId,
        threadId: thread.lineage.parentThreadId,
      });

/** The space a thread is in; null on a server that is not listed. */
export const spaceRefOfShell = (view: SpaceView, thread: EnvironmentThreadShell) =>
  spaceRefOfThread(view, thread, parentShell);

const editableAtom = Atom.make((get): ReadonlyArray<EnvironmentId> => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  return get(serverSpaceListsAtom).flatMap(({ environmentId, list }) =>
    list !== null &&
    connected.includes(environmentId) &&
    get(spaceEnvironment.update.permissionAtom(environmentId))
      ? [environmentId]
      : [],
  );
}).pipe(
  Atom.withEquality<ReadonlyArray<EnvironmentId>>(sameIds),
  Atom.withLabel("web-editable-spaces"),
);

const noneEditableAtom = Atom.make<ReadonlyArray<EnvironmentId>>([]);

/** The connected servers that have spaces and let this device change them. */
export function useEditableSpaceServers(): ReadonlyArray<EnvironmentId> {
  const newDesign = useNewDesign();
  return useAtomValue(newDesign ? editableAtom : noneEditableAtom);
}

/** The space that is open now, for what takes a while to be made: another may be open by then. */
export function openSpaceNow(): (environmentId: EnvironmentId) => SpaceId | undefined {
  if (!isNewDesign()) return () => undefined;
  const view = readSpaceView();
  return (environmentId) => spaceToMakeIn(view, environmentId);
}

/** The space to note on what is made now on this server without a bot; none for the default one. */
export const readSpaceToMakeIn = (environmentId: EnvironmentId) => openSpaceNow()(environmentId);

/** The bots the open space shows, in the owner's order. */
export function useOpenSpaceBots() {
  const view = useSpaceView();
  const { entries, loaded } = useEnvironmentBots();
  return {
    entries: entries.filter(({ environmentId, bot }) =>
      isInOpenSpace(view, spaceRefOfBot(view, environmentId, bot.id)),
    ),
    loaded,
  };
}

/** The name of a thread's space, to tell it from the others; null while there is only one. */
export function useSpaceNameOfThread() {
  const view = useSpaceView();
  return (thread: EnvironmentThreadShell): string | null => {
    if (view.spaces.length < 2) return null;
    const of = spaceRefOfShell(view, thread);
    return (
      view.spaces.find((space) => of !== null && sameSpace(of, spaceRefOf(space)))?.name ?? null
    );
  };
}

/** Tells whether the open space uses a project, for the pages that list by project. */
export function useIsProjectInSpace() {
  const view = useSpaceView();
  const { entries } = useEnvironmentBots();
  const threads = useQuietThreadShellsWhile(view.open !== null);
  return projectsInOpenSpace(view, entries, threads, parentShell);
}

/** The same for an action outside React, as things are when it runs. */
export const readIsProjectInSpace = () =>
  projectsInOpenSpace(readSpaceView(), readSidebarBots().entries, readThreadShells(), parentShell);

/** Every space an entry of the inbox shows in. */
export function useInboxSpaces(view: SpaceView) {
  const { entries: automations, loaded } = useAutomations();
  return (entry: InboxPageEntry): ReadonlyArray<SpaceRef> => {
    const { environmentId } = entry;
    if (entry.source === "automation") {
      // Until the automations are read, nothing says whose item it is.
      return loaded ? spaceRefsOfAutomationItem(view, environmentId, entry.item, automations) : [];
    }
    if (entry.source === "app") return spaceRefsOfAppTrouble(view, entry);
    const space =
      entry.source === "thread"
        ? spaceRefOfInboxItem(view, environmentId, entry.item)
        : // A workflow written in code says of no space that it is its own.
          defaultSpaceRef(view, environmentId);
    return space === null ? [] : [space];
  };
}

/** What waits for the person, whatever the open space. */
export function useWaitingEntries(): ReadonlyArray<InboxPageEntry> {
  const { items } = useEnvironmentInbox();
  const { waiting } = useAutomationInbox();
  const { entries: questions } = useWorkflowQuestions();
  const { entries: troubles } = useAppTroubles();
  const decisions = items.filter(({ item }) => inboxBadgeCount([item]) > 0);
  return inboxPage(decisions, waiting, questions, troubles, "createdAt");
}

/** How many decisions wait for the person in each space, by `spaceKey`. */
export function useWaitingBySpace(view: SpaceView): ReadonlyMap<string, number> {
  const entries = useWaitingEntries();
  const spacesOf = useInboxSpaces(view);
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const key of new Set(spacesOf(entry).map(spaceKey))) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/** How many decisions wait in the open space, and in all of them under "All". */
export function useOpenSpaceWaiting(view: SpaceView): number {
  const everywhere = useInboxBadgeCount();
  const entries = useWaitingEntries();
  const spacesOf = useInboxSpaces(view);
  return view.open === null
    ? everywhere
    : entries.filter((entry) => isInOpenSpace(view, spacesOf(entry))).length;
}

/** How many decisions wait in the other spaces only: one that two of them show counts once. */
export function useWaitingElsewhere(view: SpaceView): number {
  const entries = useWaitingEntries();
  const spacesOf = useInboxSpaces(view);
  return entries.filter((entry) => !isInOpenSpace(view, spacesOf(entry))).length;
}

/** How many automations of the open space need their owner on the page. */
export function useOpenSpaceAutomationsNeedingOwner(view: SpaceView): number {
  const { entries } = useAutomations();
  return entries.filter(
    (entry) =>
      needsOwner(entry) &&
      isInOpenSpace(view, spaceRefsOfAutomation(view, entry.environmentId, entry.automation)),
  ).length;
}

/** The spaces of an automation, or of the one a bot proposes; none while it is not known. */
export function useAutomationSpaces(view: SpaceView) {
  const { entries } = useAutomations();
  const proposals = useAutomationProposals();
  return (environmentId: EnvironmentId, automationId: string): ReadonlyArray<SpaceRef> => {
    const found = entries.find(
      (entry) => entry.environmentId === environmentId && entry.automation.id === automationId,
    );
    if (found !== undefined) return spaceRefsOfAutomation(view, environmentId, found.automation);
    const proposed = proposals.find(
      (entry) => entry.environmentId === environmentId && entry.proposal.id === automationId,
    );
    const space =
      proposed === undefined ? null : spaceRefOfBot(view, environmentId, proposed.proposal.botId);
    return space === null ? [] : [space];
  };
}

export interface SpaceBots extends Omit<SidebarBots, "lists"> {
  /** One list per space shown, and per server that holds a part of it. */
  readonly lists: ReadonlyArray<BotsOfSpace<SidebarBots["lists"][number]>>;
}

/** The bots of the open space, in the order it shows them; of every space under "All". */
export function botsOfOpenSpace(view: SpaceView, bots: SidebarBots): SpaceBots {
  const lists = botListsOfSpaces(view, bots.lists);
  const { open } = view;
  const entries = lists.flatMap(({ environmentId, layout }) =>
    [...layout.ungrouped, ...layout.groups.flatMap((group) => group.botIds)].flatMap((id) => {
      const entry = bots.entries.find(
        (candidate) => candidate.environmentId === environmentId && candidate.bot.id === id,
      );
      return entry === undefined ? [] : [entry];
    }),
  );
  // The app's own server has no id before it answers: it may be the open space's.
  const here = ({ key }: { readonly key: string }) =>
    open === null || key === "primary" || open.parts.some((part) => part === key);
  const waiting = bots.waiting.filter(here);
  const notes = bots.notes.filter(here);
  return {
    entries,
    lists,
    waiting,
    unanswered: bots.unanswered.filter(here),
    notes,
    nobody:
      open === null
        ? bots.nobody
        : entries.length === 0 && waiting.length === 0 && notes.length === 0,
  };
}
