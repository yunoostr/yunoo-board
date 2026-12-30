import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";

import { isElectron } from "~/env";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { useAppFrame } from "../new-design/appFrameSlots";
import { InboxView } from "../new-design/inbox/InboxView";
import { InboxActionsHeld } from "./InboxActions";
import { InboxDetail } from "./InboxDetail";
import { InboxList } from "./InboxList";
import { AppTroubleDetail } from "./AppTroubleInbox";
import { AutomationInboxDetail } from "./AutomationInbox";
import { environmentKey, pageEntryRef } from "./inbox.logic";
import { type InboxTab, useInboxPage } from "./useInboxPage";
import { WorkflowInboxDetail } from "./WorkflowInboxQuestion";

function InboxTabEmpty({ tab }: { readonly tab: InboxTab }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          {tab === "needs-you" ? <T>You're all caught up</T> : <T>No decisions yet</T>}
        </EmptyTitle>
        <EmptyDescription>
          {tab === "needs-you" ? (
            <T>Nothing is waiting for your decision.</T>
          ) : (
            <T>Decisions you take appear here with what you decided.</T>
          )}
        </EmptyDescription>
      </EmptyHeader>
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

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true });

export function InboxPage() {
  return useAppFrame() === null ? <CurrentInboxPage /> : <InboxView />;
}

function CurrentInboxPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const wide = useMediaQuery("lg");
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
  } = useInboxPage(wide);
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
                othersCount={othersCount}
                onOpen={open}
              />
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
