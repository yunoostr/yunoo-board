import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { type EnvironmentInboxItem, inboxItemRef } from "@yunoo/client-runtime/state/inbox";
import { isInOpenSpace, spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import { EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { isElectron } from "~/env";
import { removeLocalStorageItem } from "~/hooks/useLocalStorage";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironmentBots } from "~/state/bots";
import { useEnvironments } from "~/state/environments";
import {
  inboxEnvironment,
  useAutomationInbox,
  automationInbox,
  useEnvironmentInbox,
} from "~/state/inbox";
import { useAppTroubles } from "~/state/appTroubles";
import { useWorkflowQuestions } from "~/state/codeWorkflows";
import { useInboxSpaces, useOpenSpaceWaiting, useSpaceView } from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOnlyHereText, WaitingElsewhere } from "../new-design/spaces/EmptySpace";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { InboxActionsHeld } from "./InboxActions";
import { InboxDetail } from "./InboxDetail";
import { InboxList } from "./InboxList";
import { AppTroubleDetail } from "./AppTroubleInbox";
import { AutomationInboxDetail } from "./AutomationInbox";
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
import { WorkflowInboxDetail } from "./WorkflowInboxQuestion";

type InboxTab = "needs-you" | "done";

function InboxTabEmpty({ tab }: { readonly tab: InboxTab }) {
  const gt = useGT();
  const { open } = useSpaceView();
  const onlyHere = useOnlyHereText();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          {tab === "done" ? (
            <T>No decisions yet</T>
          ) : open === null ? (
            <T>You're all caught up</T>
          ) : (
            gt`Nothing is waiting in ${{ space: open.name }}.`
          )}
        </EmptyTitle>
        <EmptyDescription>
          {tab === "needs-you" ? (
            open === null ? (
              <T>Nothing is waiting for your decision.</T>
            ) : (
              onlyHere
            )
          ) : (
            (onlyHere ?? <T>Decisions you take appear here with what you decided.</T>)
          )}
        </EmptyDescription>
      </EmptyHeader>
      {tab === "needs-you" ? <WaitingElsewhere /> : null}
    </Empty>
  );
}

/** One line per environment that is turned on but not connected: its items are not listed. */
function DisconnectedEnvironments(props: { readonly labels: ReadonlyArray<string> }) {
  const gt = useGT();
  return props.labels.length === 0 ? null : (
    <div role="status" className="flex flex-col gap-1 border-b bg-muted/40 px-4 py-2 text-sm">
      {props.labels.map((label) => (
        <p
          key={label}
        >{gt`${{ label }} is disconnected. Its items are hidden until it reconnects.`}</p>
      ))}
    </div>
  );
}

/** The filters and grouping of the old list: nothing reads this key any more. */
const RETIRED_PREFERENCES_KEY = "yunoo:inbox-preferences";

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true });

export function InboxPage() {
  const gt = useGT();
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
  // In a narrow window the list and the request take turns: the list, until one is opened.
  const wide = useMediaQuery("lg");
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
  const openTab = () => tabs.current?.querySelector<HTMLElement>("[aria-pressed=true]");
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
  const awayLine =
    linkedAway === null ? null : (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        {gt`${{ label: linkedAway }} is disconnected. This request opens once it reconnects.`}
      </p>
    );
  return (
    <SidebarInset
      {...workspaceAreaProps("inbox", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Inbox breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <T>Inbox</T>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div ref={tabs} className="border-b px-4 py-2">
          <ToggleGroup
            aria-label={gt`Inbox tabs`}
            value={[tab]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "needs-you" || value === "done") changeTab(value);
            }}
          >
            <Toggle value="needs-you">
              <T>For you</T>
              {pending > 0 ? <span className="tabular-nums">{pending}</span> : null}
            </Toggle>
            <Toggle value="done">
              <T>Done</T>
            </Toggle>
          </ToggleGroup>
        </div>
        <DisconnectedEnvironments labels={disconnectedLabels} />
        {environments
          .filter(({ environmentId }) => workflows.unread.includes(environmentId))
          .map(({ environmentId, label }) => (
            <p
              key={environmentId}
              role="status"
              className="border-b bg-muted/40 px-4 py-2 text-sm text-warning-foreground"
            >
              {gt`The workflows written in code on ${{ machine: label }} could not be read.`}
            </p>
          ))}
        {environments
          .filter(({ environmentId }) => workflows.cut.includes(environmentId))
          .map(({ environmentId, label }) => (
            <p
              key={environmentId}
              role="status"
              className="border-b bg-muted/40 px-4 py-2 text-sm text-muted-foreground"
            >
              {gt`Too many runs wait on ${{ machine: label }} to list them all: the oldest questions of the workflows written in code may be missing here. They show as you answer the others.`}
            </p>
          ))}
        {shown === null && !linkedGone && tabItems.length === 0 ? (
          linkedAway !== null ? (
            awayLine
          ) : !allLoaded ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner size="lg" tone="muted" />
            </div>
          ) : (
            <InboxTabEmpty tab={tab} />
          )
        ) : (
          <div className="flex min-h-0 flex-1">
            <div
              ref={list}
              hidden={!wide && reading}
              className="flex w-full shrink-0 flex-col overflow-y-auto lg:w-80 lg:border-r xl:w-96"
            >
              <InboxList
                entries={tabItems}
                done={tab === "done"}
                showEnvironment={showEnvironment}
                selected={
                  inView && answeredElsewhere === null && shown !== null
                    ? pageEntryRef(shown)
                    : null
                }
                botFor={botFor}
                botName={(environmentId, botId) =>
                  botId === null
                    ? null
                    : (findEnvironmentBot(botEntries, environmentId, botId)?.bot.name ?? null)
                }
                // Counted by server: nothing says in which space they are.
                othersCount={view.open === null ? othersCount : 0}
                onOpen={open}
              />
              {view.open === null || othersCount === 0 || tab === "done" ? null : (
                <p className="px-4 pt-2 pb-3 text-xs text-muted-foreground">
                  {gt`The other topics show under “All”.`}
                </p>
              )}
            </div>
            {inView ? (
              <InboxActionsHeld value={offline}>
                <div className="flex min-w-0 flex-1 flex-col">
                  {wide ? null : (
                    <div className="border-b px-4 py-1.5">
                      <Button
                        // A new one for each request: focus does not stay on the one answered.
                        key={
                          shown === null
                            ? "none"
                            : environmentKey(shown.environmentId, shown.item.id)
                        }
                        ref={focusOnMount}
                        size="compact"
                        variant="ghost"
                        className="-ms-2.5"
                        onClick={leaveRequest}
                      >
                        <ArrowLeftIcon aria-hidden />
                        <T>Back to the list</T>
                      </Button>
                    </div>
                  )}
                  <fieldset
                    disabled={offline}
                    className="m-0 flex min-h-0 min-w-0 flex-1 flex-col border-0 p-0"
                  >
                    {offline ? (
                      <p role="status" className="border-b bg-muted/40 px-6 py-2 text-sm">
                        {offlineLabel === undefined
                          ? lastShown !== null && workflows.unread.includes(lastShown.environmentId)
                            ? gt`What the workflows ask could not be read. You can answer once it is.`
                            : gt`Checking that this still waits for you…`
                          : areFilesStopped
                            ? gt`The workflow files are stopped on ${{ label: offlineLabel }}. You can answer once they are allowed again.`
                            : gt`${{ label: offlineLabel }} is disconnected. You can act on this once it reconnects.`}
                      </p>
                    ) : null}
                    {shown === null ? (
                      linkedAway !== null ? (
                        awayLine
                      ) : linkedGone ? (
                        <p role="status" className="p-6 text-sm text-muted-foreground">
                          <T>This request has already been handled.</T>
                        </p>
                      ) : (
                        <div className="flex flex-1 items-center justify-center">
                          <Spinner size="lg" tone="muted" />
                        </div>
                      )
                    ) : shown.source === "automation" ? (
                      <AutomationInboxDetail
                        key={environmentKey(shown.environmentId, shown.item.id)}
                        entry={shown}
                        closed={answeredElsewhere !== null || linkedGone}
                        showEnvironment={showEnvironment}
                        onSent={() => sentAndNext(shown)}
                      />
                    ) : shown.source === "workflow" ? (
                      <WorkflowInboxDetail
                        key={environmentKey(shown.environmentId, shown.item.id)}
                        entry={shown}
                        showEnvironment={showEnvironment}
                        closed={answeredElsewhere !== null || linkedGone}
                        onSent={() => sentAndNext(shown)}
                      />
                    ) : shown.source === "app" ? (
                      <AppTroubleDetail
                        key={environmentKey(shown.environmentId, shown.item.id)}
                        entry={shown}
                        showEnvironment={showEnvironment}
                        closed={answeredElsewhere !== null || linkedGone}
                        onSent={() => sentAndNext(shown)}
                      />
                    ) : (
                      <InboxDetail
                        key={environmentKey(shown.environmentId, shown.item.id)}
                        item={shown.item}
                        environmentId={shown.environmentId}
                        bot={botFor(shown)}
                        showEnvironment={showEnvironment}
                        answered={answeredElsewhere !== null || linkedGone}
                        onSent={() => sentAndNext(shown)}
                        onOpenThread={() =>
                          void navigate({
                            to: "/$environmentId/$threadId",
                            params: {
                              environmentId: shown.environmentId,
                              threadId: shown.item.threadId,
                            },
                          })
                        }
                      />
                    )}
                  </fieldset>
                </div>
              </InboxActionsHeld>
            ) : null}
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
