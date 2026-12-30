import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useRef } from "react";

import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useSpaceView } from "~/state/spaces";
import { findEnvironmentBot } from "../../bots/botAddress.logic";
import { InboxActionsHeld } from "../../inbox/InboxActions";
import { environmentKey, isPageEntry, pageEntryRef } from "../../inbox/inbox.logic";
import { useInboxPage } from "../../inbox/useInboxPage";
import { useInboxShortcut } from "../../inbox/useInboxShortcut";
import { SidebarInset, useSidebar } from "../../ui/sidebar";
import { Spinner } from "../../ui/spinner";
import { FRAME_PANEL_CLASS, FrameList, FrameTopRow } from "../appFrameSlots";
import { EmptyState } from "../EmptyState";
import type { AnswerFieldHandle } from "../requests/AnswerField";
import { RequestButton } from "../requests/RequestCard";
import { useOnlyHereText, WaitingElsewhere } from "../spaces/EmptySpace";
import { RowTab, TabRow } from "../TabRow";
import { AppTroubleRequest } from "./AppTroubleRequest";
import { AutomationRequest } from "./AutomationRequest";
import { InboxRows } from "./InboxRows";
import { MovingTopics } from "./MovingTopics";
import { ThreadRequest } from "./ThreadRequest";
import { WorkflowRequest } from "./WorkflowRequest";

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true });

function Notice({ children }: { readonly children: ReactNode }) {
  return (
    <p
      role="status"
      className="shrink-0 border-b border-nd-line px-4 py-2 text-nd-body text-nd-text-muted"
    >
      {children}
    </p>
  );
}

/** The inbox in the new frame: what waits in the bar's panel, and one request at a time beside it. */
export function InboxView() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile } = useSidebar();
  const { open: space } = useSpaceView();
  const onlyHere = useOnlyHereText();
  const {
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
    pending,
    sentAndNext,
    showEnvironment,
    shown,
    tab,
    tabItems,
    tabs,
    workflows,
  } = useInboxPage(!isMobile);
  const field = useRef<AnswerFieldHandle>(null);
  useInboxShortcut("r", () => field.current?.focus());
  const closed = answeredElsewhere !== null || linkedGone;
  const machineOf = (id: string) =>
    environments.find(({ environmentId }) => environmentId === id)?.label ?? id;

  const rows = (
    <div className="flex min-h-full flex-col">
      <div ref={list}>
        <InboxRows
          entries={tabItems}
          done={tab === "done"}
          showEnvironment={showEnvironment}
          isSelected={(entry) =>
            inView && answeredElsewhere === null && shown !== null
              ? isPageEntry(entry, pageEntryRef(shown))
              : false
          }
          botFor={botFor}
          botName={(environmentId, id) =>
            id === null
              ? null
              : (findEnvironmentBot(botEntries, environmentId, id)?.bot.name ?? null)
          }
          onOpen={open}
        />
      </div>
      {tabItems.length > 0 || !allLoaded ? null : (
        <>
          <p className="px-2.5 py-1.75 text-nd-control text-nd-text-muted">
            {tab === "done" ? (
              <T>No decisions yet</T>
            ) : space === null ? (
              <T>Nothing is waiting for you.</T>
            ) : (
              gt`Nothing is waiting in ${{ space: space.name }}.`
            )}
          </p>
          {/* A wide window says it beside the list. */}
          {isMobile && tab === "needs-you" ? <WaitingElsewhere /> : null}
        </>
      )}
      <span className="flex-1" />
      {tab === "needs-you" ? <MovingTopics /> : null}
    </div>
  );

  const request = () => {
    if (shown === null) {
      if (linkedAway !== null) {
        return (
          <EmptyState
            title={gt`${{ label: linkedAway }} is disconnected. This request opens once it reconnects.`}
          />
        );
      }
      if (linkedGone) {
        return <EmptyState title={gt`This request has already been handled.`} />;
      }
      if (!allLoaded) {
        return (
          <div className="flex flex-1 items-center justify-center">
            <Spinner size="lg" tone="muted" />
          </div>
        );
      }
      return tab === "needs-you" ? (
        <EmptyState
          title={
            space === null
              ? gt`Nothing is waiting for you.`
              : gt`Nothing is waiting in ${{ space: space.name }}.`
          }
          description={gt`Your bots are getting on with it. Their questions will arrive here.`}
          action={<WaitingElsewhere />}
        />
      ) : (
        <EmptyState
          title={gt`No decisions yet`}
          description={onlyHere ?? gt`The decisions you take appear here.`}
        />
      );
    }
    const key = environmentKey(shown.environmentId, shown.item.id);
    const common = {
      showEnvironment,
      onSent: () => sentAndNext(shown),
    };
    switch (shown.source) {
      case "automation":
        return <AutomationRequest key={key} {...common} entry={shown} closed={closed} />;
      case "workflow":
        return <WorkflowRequest key={key} {...common} entry={shown} closed={closed} />;
      case "app":
        return <AppTroubleRequest key={key} {...common} entry={shown} closed={closed} />;
      case "thread":
        return (
          <ThreadRequest
            key={key}
            {...common}
            item={shown.item}
            environmentId={shown.environmentId}
            bot={botFor(shown)}
            answered={closed}
            fieldRef={field}
            onOpenThread={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: { environmentId: shown.environmentId, threadId: shown.item.threadId },
              })
            }
          />
        );
    }
  };

  return (
    <SidebarInset {...workspaceAreaProps("inbox", 1)} panels>
      <FrameTopRow>
        <div ref={tabs} className="flex items-center">
          <TabRow label={gt`Inbox tabs`} value={tab} onValueChange={changeTab}>
            <RowTab value="needs-you" {...(pending > 0 ? { count: pending } : {})}>
              <T>For you</T>
            </RowTab>
            <RowTab value="done">
              <T context="requests of the inbox the owner has answered">Decided</T>
            </RowTab>
          </TabRow>
        </div>
      </FrameTopRow>
      {isMobile ? null : <FrameList title={gt`Inbox`}>{rows}</FrameList>}
      <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${FRAME_PANEL_CLASS}`}>
        {disconnectedLabels.map((label) => (
          <Notice key={label}>
            {gt`${{ label }} is disconnected. Its items are hidden until it reconnects.`}
          </Notice>
        ))}
        {workflows.unread.map((id) => (
          <Notice key={id}>
            {gt`The workflows written in code on ${{ machine: machineOf(id) }} could not be read.`}
          </Notice>
        ))}
        {workflows.cut.map((id) => (
          <Notice key={id}>
            {gt`Too many runs wait on ${{ machine: machineOf(id) }} to list them all: the oldest questions of the workflows written in code may be missing here. They show as you answer the others.`}
          </Notice>
        ))}
        {isMobile && !(inView && (shown !== null || linkedAway !== null || linkedGone)) ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">{rows}</div>
        ) : (
          <InboxActionsHeld value={offline}>
            {isMobile ? (
              <div className="border-b border-nd-line px-2 py-1.5">
                <RequestButton
                  // A new one for each request: focus does not stay on the one answered.
                  key={shown === null ? "none" : environmentKey(shown.environmentId, shown.item.id)}
                  ref={focusOnMount}
                  variant="ghost"
                  onClick={leaveRequest}
                >
                  <ArrowLeftIcon aria-hidden />
                  <T>Back to the list</T>
                </RequestButton>
              </div>
            ) : null}
            {offline ? (
              <Notice>
                {offlineLabel === undefined
                  ? lastShown !== null && workflows.unread.includes(lastShown.environmentId)
                    ? gt`What the workflows ask could not be read. You can answer once it is.`
                    : gt`Checking that this still waits for you…`
                  : areFilesStopped
                    ? gt`The workflow files are stopped on ${{ label: offlineLabel }}. You can answer once they are allowed again.`
                    : gt`${{ label: offlineLabel }} is disconnected. You can act on this once it reconnects.`}
              </Notice>
            ) : null}
            <fieldset
              disabled={offline}
              className="m-0 flex min-h-0 min-w-0 flex-1 flex-col border-0 p-0"
            >
              {request()}
            </fieldset>
          </InboxActionsHeld>
        )}
      </div>
    </SidebarInset>
  );
}
