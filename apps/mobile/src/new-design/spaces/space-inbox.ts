import { useAtomValue } from "@effect/atom-react";
import { isInOpenSpace, spaceKey, type SpaceView } from "@yunoo/client-runtime/state/open-space";
import { inboxBadgeCount } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { type InboxPageEntry, inboxPage } from "../../features/inbox/inbox-page";
import { useAutomationInbox } from "../../state/automation-inbox";
import { automationsAtom, type EnvironmentAutomations } from "../../state/automations";
import { useWorkflowQuestions } from "../../state/code-workflows";
import { useInbox, useInboxBadgeCount } from "../../state/inbox";
import { useSpaceView } from "../../state/spaces";
import { spacesOfInboxEntry, waitingElsewhere } from "./space-content.logic";

const noAutomationsAtom = Atom.make<ReadonlyArray<EnvironmentAutomations>>([]);

/** Tells the spaces of an entry of the inbox; the automations are read once there are several. */
function useInboxSpaces(view: SpaceView) {
  const machines = useAtomValue(view.spaces.length > 1 ? automationsAtom : noAutomationsAtom);
  return (entry: InboxPageEntry) => spacesOfInboxEntry(view, entry, machines);
}

/** Tells what the inbox shows: what is in the open space, or everything under "All". */
export function useIsInboxEntryHere() {
  const view = useSpaceView();
  const spacesOf = useInboxSpaces(view);
  return (entry: InboxPageEntry) => isInOpenSpace(view, spacesOf(entry));
}

/** The decisions that wait for the person, whatever the open space. */
function useWaitingEntries(): ReadonlyArray<InboxPageEntry> {
  const { pending } = useInbox();
  const { waiting } = useAutomationInbox();
  const { entries } = useWorkflowQuestions();
  const decisions = pending.filter(({ item }) => inboxBadgeCount([item]) > 0);
  return inboxPage(decisions, waiting, entries, "createdAt");
}

/** How many decisions wait in the open space, and in all of them under "All". */
export function useOpenSpaceWaiting(): number {
  const { open } = useSpaceView();
  const everywhere = useInboxBadgeCount();
  const entries = useWaitingEntries();
  const isHere = useIsInboxEntryHere();
  return open === null ? everywhere : entries.filter(isHere).length;
}

/** How many decisions wait in other spaces than the open one; none under "All". */
export function useWaitingElsewhere(): number {
  const view = useSpaceView();
  const entries = useWaitingEntries();
  return waitingElsewhere(view, entries.map(useInboxSpaces(view)));
}

/** The spaces where a decision waits for the person, by `spaceKey`. */
export function useWaitingSpaces(view: SpaceView): ReadonlySet<string> {
  const entries = useWaitingEntries();
  const spacesOf = useInboxSpaces(view);
  return new Set(entries.flatMap((entry) => spacesOf(entry).map(spaceKey)));
}
