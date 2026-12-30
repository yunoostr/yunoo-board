import { useAtomMount } from "@effect/atom-react";
import {
  defaultSpaceRef,
  isInOpenSpace,
  spaceRefOfBot,
  spaceRefOfInboxItem,
  spaceRefsOfAutomation,
  type SpaceRef,
} from "@yunoo/client-runtime/state/open-space";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";

import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { automationInboxAtom } from "../../state/automation-inbox";
import { automationsAtom } from "../../state/automations";
import { botEnvironmentsAtom } from "../../state/bot-directory";
import { findWorkflowQuestion, workflowQuestionsAtom } from "../../state/code-workflows";
import { inboxAtom } from "../../state/inbox";
import { saveMobilePreferences } from "../../state/preferences";
import { areSpacesKnownAtom, spaceRefOfShell, spaceViewAtom } from "../../state/spaces";
import { environmentThreadShells } from "../../state/threads";
import { openedPlace, type OpenedPlace } from "./opened-place";
import { spacesOfInboxEntry } from "./space-content.logic";

const openedAtom = Atom.make((get) => {
  const read = () =>
    rootNavigationRef.isReady()
      ? openedPlace(rootNavigationRef.getRootState()?.routes ?? [])
      : null;
  const update = () => get.setSelf(read());
  let mounted = true;
  whenRootNavigationReady(() => {
    if (mounted) update();
  });
  const stop = rootNavigationRef.addListener("state", update);
  get.addFinalizer(() => {
    mounted = false;
    stop();
  });
  return read();
}).pipe(
  Atom.withEquality<ReturnType<typeof openedPlace>>((a, b) => a?.key === b?.key),
  Atom.withLabel("mobile-opened-place"),
);

/** The spaces of the open page; none until its machine said enough to tell. */
function spacesOfPlace(get: Atom.AtomContext, place: OpenedPlace): ReadonlyArray<SpaceRef> {
  const { environmentId } = place;
  if (!get(areSpacesKnownAtom(environmentId))) return [];
  const view = get(spaceViewAtom);
  const only = (space: SpaceRef | null) => (space === null ? [] : [space]);
  switch (place.kind) {
    case "thread": {
      const shell = get(
        environmentThreadShells.quietThreadShellAtom({ environmentId, threadId: place.threadId }),
      );
      return shell === null ? [] : only(spaceRefOfShell(view, shell, get));
    }
    case "bot": {
      const machine = get(botEnvironmentsAtom).find((each) => each.environmentId === environmentId);
      return machine?.bots?.some((bot) => bot.id === place.botId)
        ? only(spaceRefOfBot(view, environmentId, place.botId))
        : [];
    }
    case "automation": {
      const machine = get(automationsAtom).find((each) => each.environmentId === environmentId);
      const automation =
        machine?.kind === "listed"
          ? machine.list.automations.find((each) => each.id === place.automationId)
          : undefined;
      return automation === undefined ? [] : spaceRefsOfAutomation(view, environmentId, automation);
    }
    case "inbox": {
      const isIt = (entry: { readonly environmentId: string; readonly item: { id: string } }) =>
        entry.environmentId === environmentId && entry.item.id === place.itemId;
      const { items, done } = get(inboxAtom);
      const decision = items.find(isIt) ?? done.find(isIt);
      if (decision !== undefined) {
        return only(spaceRefOfInboxItem(view, environmentId, decision.item));
      }
      const automations = get(automationInboxAtom);
      const request = automations.waiting.find(isIt) ?? automations.done.find(isIt);
      if (request !== undefined) {
        return spacesOfInboxEntry(view, { ...request, source: "automation" }, get(automationsAtom));
      }
      const question = findWorkflowQuestion(
        get(workflowQuestionsAtom),
        environmentId,
        place.itemId,
      );
      return question === null ? [] : only(defaultSpaceRef(view, environmentId));
    }
  }
}

/**
 * Opens the space of the page a link, a notification or a search led to. Once per page: a bot moved
 * while its thread is open does not take the person with it.
 */
const followAtom = Atom.make((get) => {
  const targetAtom = Atom.make((read) => {
    const opened = read(openedAtom);
    return { key: opened?.key ?? null, spaces: opened ? spacesOfPlace(read, opened.place) : [] };
  });
  let followed: string | null = null;
  get.subscribe(
    targetAtom,
    ({ key, spaces }) => {
      if (key === followed) return;
      if (key === null) {
        followed = null;
        return;
      }
      const [space] = spaces;
      if (space === undefined) return;
      followed = key;
      if (isInOpenSpace(get.once(spaceViewAtom), spaces)) return;
      void runAtomCommand(get.registry, saveMobilePreferences, { openSpace: space });
    },
    { immediate: true },
  );
  return null;
}).pipe(Atom.withLabel("mobile-follow-opened-space"));

const stillAtom = Atom.make(null);

/** Only the new navigation has spaces to go to. */
export const useFollowOpenedSpace = (newFrame: boolean) =>
  useAtomMount(newFrame ? followAtom : stillAtom);
