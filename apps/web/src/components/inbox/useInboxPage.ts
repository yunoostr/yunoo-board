import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { type EnvironmentInboxItem, inboxItemRef } from "@yunoo/client-runtime/state/inbox";
import { isInOpenSpace, spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import { EnvironmentId } from "@yunoo/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { removeLocalStorageItem } from "~/hooks/useLocalStorage";
import { useAppTroubles } from "~/state/appTroubles";
import { useEnvironmentBots } from "~/state/bots";
import { useWorkflowQuestions } from "~/state/codeWorkflows";
import { useEnvironments } from "~/state/environments";
import {
  automationInbox,
  inboxEnvironment,
  useAutomationInbox,
  useEnvironmentInbox,
} from "~/state/inbox";
import { useInboxSpaces, useOpenSpaceWaiting, useSpaceView } from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import {
  adjacentInboxItem,
  environmentKey,
  type InboxPageEntry,
  inboxPage,
  isInboxItemWaiting,
  isPageEntry,
  type PageRef,
  pageEntryRef,
  placeInPage,
  selectedInboxItem,
} from "./inbox.logic";
import { useInboxShortcut } from "./useInboxShortcut";

export type InboxTab = "needs-you" | "done";

/** The filters and grouping of the old list: nothing reads this key any more. */
const RETIRED_PREFERENCES_KEY = "yunoo:inbox-preferences";

/**
 * What the inbox lists, which request is open, and what happens as it is answered, here or
 * elsewhere. Both designs of the page draw it.
 * `wide`: the list and the request are side by side; otherwise they take turns, the list first.
 */
export function useInboxPage(wide: boolean) {
  const navigate = useNavigate();
  const { items, done, loaded, multipleEnvironments, othersCount, hidden } = useEnvironmentInbox();
  const automations = useAutomationInbox();
  const workflows = useWorkflowQuestions();
  const apps = useAppTroubles();
  const allLoaded =
    loaded && automations.loaded && workflows.loading.length === 0 && apps.loading.length === 0;
  const { entries: botEntries } = useEnvironmentBots();
  const { environments } = useEnvironments();
  const connectedIds = new Set<EnvironmentId>();
  const disconnectedLabels: Array<string> = [];
  for (const environment of environments) {
    if (environment.connection.phase === "connected") connectedIds.add(environment.environmentId);
    else if (environment.entry.enabled && environment.connection.phase !== "connecting") {
      disconnectedLabels.push(environment.label);
    }
  }
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- one-time cleanup of a retired key on mount
  useEffect(() => {
    removeLocalStorageItem(RETIRED_PREFERENCES_KEY);
  }, []);
  const markRead = useAtomCommand(inboxEnvironment.markRead);
  const [tab, setTab] = useState<InboxTab>("needs-you");
  // A link opens one request, on its machine: it is the one shown first. The address also keeps
  // the one being read, for the way back to it from its run.
  const opened = useSearch({ strict: false });
  const [linked] = useState<PageRef | null>(() =>
    opened.env === undefined || opened.item === undefined
      ? null
      : { environmentId: EnvironmentId.make(opened.env), id: opened.item },
  );
  const [selectedRef, setSelectedRef] = useState<PageRef | null>(linked);
  const [reading, setReading] = useState(linked !== null);
  const inView = wide || reading;
  const tabs = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const botFor = ({ environmentId, item }: EnvironmentInboxItem) =>
    item.botId === null
      ? undefined
      : findEnvironmentBot(botEntries, environmentId, item.botId)?.bot;
  const at = tab === "needs-you" ? "createdAt" : "doneAt";
  const view = useSpaceView();
  const spacesOf = useInboxSpaces(view);
  /** What every space holds: what is read stays there when another space opens. */
  const everything =
    tab === "needs-you"
      ? inboxPage(items, automations.waiting, workflows.entries, apps.entries, at)
      : // A workflow's run keeps what it was answered: its question is not listed again. An app that
        // works again leaves nothing to read.
        inboxPage(done, automations.done, [], [], at);
  const isHere = (entry: InboxPageEntry) => isInOpenSpace(view, spacesOf(entry));
  const openSpace = view.open === null ? null : spaceKey(spaceRefOf(view.open));
  const [seenSpace, setSeenSpace] = useState(openSpace);
  const linkedEntry = everything.find((entry) => isPageEntry(entry, linked));
  // A link can lead to another space: it stays open while the app goes there.
  const isLinkedOpen = selectedRef !== null && selectedRef === linked && seenSpace === openSpace;
  const tabItems = everything.filter(
    (entry) => isHere(entry) || (isLinkedOpen && entry === linkedEntry),
  );
  // The request a link names, gone from what waits: shown as it ended, or said to be handled,
  // never another one in its place, with buttons that would answer it.
  const linkedMissing =
    linked !== null &&
    selectedRef === linked &&
    tab === "needs-you" &&
    linkedEntry === undefined &&
    // Behind a more urgent request of its ticket, it still waits.
    !hidden.some((entry) => isPageEntry(entry, linked));
  // Its machine away, the request cannot be read: it is not said to be handled.
  const linkedMachine = environments.find(
    ({ environmentId }) => environmentId === linked?.environmentId,
  );
  const linkedConnected = linked !== null && connectedIds.has(linked.environmentId);
  const linkedAway =
    linkedMissing &&
    linked !== null &&
    !linkedConnected &&
    // As the app opens, it is on its way.
    (linkedMachine === undefined ? allLoaded : linkedMachine.connection.phase !== "connecting")
      ? (linkedMachine?.label ?? linked.environmentId)
      : null;
  const linkedGone = linkedMissing && linkedConnected && allLoaded;
  const [lastShown, setLastShown] = useState<InboxPageEntry | null>(null);
  const lastRef = lastShown === null ? null : pageEntryRef(lastShown);
  // What is on screen stays the one picked while it is listed, opened by hand or not: a newer
  // request would take its place under the pointer, and the answer meant for the one read.
  const isLastListed = tabItems.some((entry) => isPageEntry(entry, lastRef));
  const selected = linkedGone
    ? (inboxPage(done, automations.done, [], [], "doneAt").find((entry) =>
        isPageEntry(entry, linked),
      ) ?? null)
    : linkedMissing
      ? null
      : selectedInboxItem(tabItems, isLastListed ? lastRef : selectedRef);
  const showEnvironment =
    multipleEnvironments || new Set(tabItems.map((entry) => entry.environmentId)).size > 1;

  const [sentRef, setSentRef] = useState<PageRef | null>(null);
  const [answeredElsewhere, setAnsweredElsewhere] = useState<InboxPageEntry | null>(null);
  /** An automation's request just answered: what its run writes next opens, not an older item. */
  const [following, setFollowing] = useState<{
    readonly environmentId: string;
    readonly runId: string;
    /** When the answered request was made: only what the run writes after it counts. */
    readonly after: string;
  } | null>(null);
  // Another space shows its own list, unless what is read is in it too.
  if (seenSpace !== openSpace) {
    setSeenSpace(openSpace);
    const read = lastShown ?? linkedEntry;
    if (read !== undefined && !isHere(read)) {
      setSelectedRef(null);
      setLastShown(null);
      setAnsweredElsewhere(null);
      setFollowing(null);
      setReading(false);
    }
  }
  const isLastSelected = selected !== null && isPageEntry(selected, lastRef);
  // Its server has yet to say what still waits, or cannot: it may wait, or not.
  const isUnsure =
    lastShown?.source === "workflow" &&
    (workflows.loading.includes(lastShown.environmentId) ||
      workflows.unread.includes(lastShown.environmentId));
  // What the owner reads stays on screen when it leaves the list, answered elsewhere, expired or
  // cancelled, without its buttons: nothing else takes its place but a choice of theirs.
  const hasLeft =
    inView &&
    tab === "needs-you" &&
    lastShown !== null &&
    !isLastSelected &&
    !isPageEntry(lastShown, sentRef) &&
    answeredElsewhere === null &&
    // An environment that dropped off hides its items: they are not answered.
    connectedIds.has(lastShown.environmentId) &&
    (lastShown.source === "thread"
      ? !isInboxItemWaiting({ items, hidden }, inboxItemRef(lastShown))
      : lastShown.source === "automation"
        ? !automations.waiting.some((entry) => isPageEntry(entry, pageEntryRef(lastShown)))
        : lastShown.source === "app"
          ? !apps.loading.includes(lastShown.environmentId) &&
            !apps.entries.some((entry) => isPageEntry(entry, pageEntryRef(lastShown)))
          : // Its files stopped, it waits with them.
            !isUnsure &&
            !workflows.stopped.includes(lastShown.environmentId) &&
            !workflows.entries.some((entry) => isPageEntry(entry, pageEntryRef(lastShown))));
  if (hasLeft) setAnsweredElsewhere(lastShown);
  // Listed again, it waits after all.
  if (
    answeredElsewhere !== null &&
    tab === "needs-you" &&
    tabItems.some((entry) => isPageEntry(entry, pageEntryRef(answeredElsewhere)))
  ) {
    setAnsweredElsewhere(null);
  }
  // Its server dropped off while it was read, runs no workflow file any more, or does not say yet
  // whether it waits: it stays, its buttons held, until that is known.
  const areFilesStopped =
    lastShown?.source === "workflow" && workflows.stopped.includes(lastShown.environmentId);
  const offlineLabel =
    lastShown === null || (connectedIds.has(lastShown.environmentId) && !areFilesStopped)
      ? undefined
      : environments.find((environment) => environment.environmentId === lastShown.environmentId)
          ?.label;
  const offline =
    lastShown !== null &&
    answeredElsewhere === null &&
    !isLastSelected &&
    (offlineLabel !== undefined || (isUnsure && !isPageEntry(lastShown, sentRef)));
  // Entries are made afresh each render: the item, not the entry, says what is shown.
  if (
    inView &&
    !offline &&
    !hasLeft &&
    answeredElsewhere === null &&
    selected !== null &&
    (lastShown === null ||
      selected.item !== lastShown.item ||
      selected.environmentId !== lastShown.environmentId)
  ) {
    setLastShown(selected);
  }
  // An automation's request that left the list is shown as it is now, with what happened to it.
  const shown = offline
    ? lastShown
    : answeredElsewhere?.source === "automation"
      ? {
          ...answeredElsewhere,
          ...automations.done.find((entry) => isPageEntry(entry, pageEntryRef(answeredElsewhere))),
        }
      : (answeredElsewhere ?? selected);
  const onScreen = shown !== null && inView && tab === "needs-you" ? pageEntryRef(shown) : null;
  const kept = onScreen ?? (linkedMissing ? linked : null);

  const router = useRouter();
  const [pathname] = useState(() => router.latestLocation.pathname);
  const keepInAddress = useEffectEvent((env: EnvironmentId | undefined, item?: string) => {
    // On the way to another page, the address is that page's.
    if (router.latestLocation.pathname !== pathname) return;
    if (env === opened.env && item === opened.item) return;
    void navigate({ to: ".", search: { env, item }, replace: true, resetScroll: false });
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the address follows what is read, so leaving for its run and coming back opens it again
  useEffect(() => {
    keepInAddress(kept?.environmentId, kept?.id);
  }, [kept?.environmentId, kept?.id]);

  const open = (entry: InboxPageEntry) => {
    setReading(true);
    setFollowing(null);
    setAnsweredElsewhere(null);
    setLastShown(entry);
    setSelectedRef(pageEntryRef(entry));
    if (entry.source === "thread" && entry.item.readAt === null && entry.item.doneAt === null) {
      void markRead({
        environmentId: entry.environmentId,
        input: { ids: [entry.item.id], read: true },
      });
    }
  };

  const step = (by: 1 | -1) => {
    const next = inView ? adjacentInboxItem(tabItems, shown, by, at) : shown;
    if (next !== null) open(next);
  };
  useInboxShortcut("j", () => step(1));
  useInboxShortcut("k", () => step(-1));

  const putAway = useAtomCommand(automationInbox.done, { reportFailure: false });
  const message =
    inView &&
    shown?.source === "automation" &&
    shown.item.kind !== "approval" &&
    shown.item.kind !== "runFailed" &&
    shown.item.kind !== "failure" &&
    shown.item.pausedWorkflow === undefined &&
    shown.item.waitsFor === undefined &&
    shown.item.mayStillWork === undefined &&
    shown.item.doneAt === null
      ? shown
      : null;
  const messageEnvironment = message?.environmentId ?? null;
  const messageId = message?.item.id ?? null;
  const readMessage = useRef<string | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- puts a message away once the owner leaves it, the page included
  useEffect(() => {
    if (messageEnvironment === null || messageId === null) return;
    // A message read is put away on leaving it, so it stops counting; an approval waits for its
    // answer, and a run that stopped, a service that is down, a workflow that is paused, a
    // machine that is off or a bot that may still be at work for what the owner does about it.
    const key = environmentKey(messageEnvironment, messageId);
    readMessage.current = key;
    return () => {
      readMessage.current = null;
      // Strict mode runs this on mount and the effect again at once: that is not leaving it.
      queueMicrotask(() => {
        if (readMessage.current === key) return;
        void putAway({ environmentId: messageEnvironment, input: { ids: [messageId] } });
      });
    };
  }, [messageEnvironment, messageId, putAway]);

  const pending = useOpenSpaceWaiting(view);
  const openTab = () =>
    tabs.current?.querySelector<HTMLElement>("[aria-pressed=true], [aria-selected=true]");
  const sentAndNext = (entry: InboxPageEntry) => {
    setSentRef(pageEntryRef(entry));
    // The answered item leaves the list: the one that takes its place opens, or the last one when
    // it was the last.
    const sent = pageEntryRef(entry);
    const { index, listed } = placeInPage(tabItems, entry, at);
    const rest = listed ? tabItems.filter((other) => !isPageEntry(other, sent)) : tabItems;
    const next = rest[Math.min(index, rest.length - 1)];
    if (next === undefined) {
      setSelectedRef(null);
      setReading(false);
      openTab()?.focus();
    } else open(next);
    setAnsweredElsewhere(null);
    if (entry.source === "automation") {
      setFollowing({
        environmentId: entry.environmentId,
        runId: entry.item.runId,
        after: entry.item.createdAt,
      });
    }
  };
  // The run went on after the answer and wrote to the inbox: that opens.
  const followed =
    following === null
      ? undefined
      : tabItems.find(
          (entry) =>
            entry.source === "automation" &&
            entry.environmentId === following.environmentId &&
            entry.item.runId === following.runId &&
            entry.item.createdAt > following.after,
        );
  if (followed !== undefined) open(followed);

  const backToList = () => {
    setReading(false);
    setFollowing(null);
    setSelectedRef(null);
    setLastShown(null);
    setAnsweredElsewhere(null);
  };
  /**
   * Focus goes to the row of the request that was open, or to the first one once it has left. A
   * message leaves the list as soon as it is read.
   */
  const leaveRequest = () => {
    const current = list.current?.querySelector<HTMLElement>("[aria-current]");
    const leaves = message !== null;
    flushSync(backToList);
    const rows = [...(list.current?.querySelectorAll("button") ?? [])];
    const target = (leaves ? null : current) ?? rows.find((row) => row !== current) ?? openTab();
    target?.focus();
  };
  const changeTab = (next: InboxTab) => {
    setTab(next);
    backToList();
  };
  return {
    allLoaded,
    answeredElsewhere,
    areFilesStopped,
    botEntries,
    botFor,
    changeTab,
    disconnectedLabels,
    environments,
    inView,
    lastShown,
    leaveRequest,
    linkedAway,
    linkedGone,
    list,
    offline,
    offlineLabel,
    open,
    othersCount,
    pending,
    reading,
    sentAndNext,
    showEnvironment,
    shown,
    tab,
    tabItems,
    tabs,
    workflows,
  };
}
